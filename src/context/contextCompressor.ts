/**
 * 上下文压缩纯函数模块：token 启发式估算、70% 阈值、压缩切分、摘要提示词与压缩后请求历史构建。
 * 不依赖 React、store、llama.rn；摘要请求的真实分词计数由对话层通过 ModelManager 提供。
 */

import type { ChatMessage } from '../engines/types';
import { classifyIntent } from '../router/intentClassifier';

export const CONTEXT_COMPRESSION_RATIO = 0.7;
export const KEEP_RECENT_MESSAGES = 4;
export const SUMMARY_MAX_TOKENS = 512;
export const SUMMARY_TEMPERATURE = 0.2;
/** 摘要请求用于路由分类的输入，不命中隐私/复杂规划关键词。 */
export const SUMMARY_USER_TEXT = '压缩对话历史摘要';
/** 历史含隐私意图时使用，命中 private_record 关键词以强制端侧、禁止降级云端。 */
export const SUMMARY_PRIVATE_USER_TEXT = '压缩隐私记录对话历史';
export const SUMMARY_PROMPT_LABEL = '（上下文压缩摘要）';

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ContextCompressionPlan {
  /** 被摘要覆盖的消息总数（原消息数组下标）。 */
  cutoff: number;
  toSummarize: ChatMessage[];
}

function isCjkCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x3000 && codePoint <= 0x303f) ||
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0xff00 && codePoint <= 0xffef)
  );
}

/** 保守 token 估算：中日韩字符约 1 字 1 token，其他字符约 4 字符 1 token。 */
export function estimateTextTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  let cjkCount = 0;
  let otherCount = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (isCjkCodePoint(codePoint)) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return cjkCount + Math.ceil(otherCount / 4);
}

export function estimateChatTokens(messages: readonly ChatMessage[]): number {
  return messages.reduce(
    (sum, message) => sum + estimateTextTokens(message.content) + 4,
    0,
  );
}

export function computeCompressionThreshold(nCtx: number): number {
  return Math.max(1, Math.floor(nCtx * CONTEXT_COMPRESSION_RATIO));
}

export function planContextCompression(input: {
  messages: readonly HistoryMessage[];
  compressedCount: number;
  keepRecent?: number;
}): ContextCompressionPlan | null {
  const { messages, compressedCount } = input;
  const keepRecent = input.keepRecent ?? KEEP_RECENT_MESSAGES;
  if (compressedCount < 0 || compressedCount >= messages.length) {
    return null;
  }
  const cutoff = messages.length - keepRecent;
  if (cutoff <= compressedCount) {
    return null;
  }
  const toSummarize = messages
    .slice(compressedCount, cutoff)
    .filter((message) => message.content.trim().length > 0)
    .map<ChatMessage>((message) => ({ role: message.role, content: message.content }));
  if (toSummarize.length === 0) {
    return null;
  }
  return { cutoff, toSummarize };
}

export function buildSummarySystemPrompt(): string {
  return [
    '你是对话压缩助手。请把给定对话压缩成简洁、准确的中文摘要。',
    '必须完整保留所有关键实体与数字：金额、数量、日期、时间、地点、人名、待办、物品名、偏好与已确认结论。',
    '不得编造、不得推测、不得丢弃金额或日期等关键信息；只输出摘要正文，不要输出解释、标题或代码块。',
  ].join('\n');
}

export function buildSummaryUserPrompt(input: {
  existingSummary: string | null;
  messages: readonly ChatMessage[];
}): string {
  const parts: string[] = [];
  if (input.existingSummary && input.existingSummary.trim().length > 0) {
    parts.push(`【已有摘要】\n${input.existingSummary.trim()}`);
  }
  parts.push('【需要压缩的对话】');
  for (const message of input.messages) {
    parts.push(`${message.role === 'user' ? '用户' : '助手'}：${message.content}`);
  }
  parts.push('请输出合并后的更新摘要（只输出摘要正文）。');
  return parts.join('\n');
}

export function buildSummaryRequestMessages(input: {
  existingSummary: string | null;
  messages: readonly ChatMessage[];
}): ChatMessage[] {
  return [
    { role: 'system', content: buildSummarySystemPrompt() },
    { role: 'user', content: buildSummaryUserPrompt(input) },
  ];
}

export function buildCompressedSystemPrompt(baseSystemPrompt: string, summary: string | null): string {
  if (!summary || summary.trim().length === 0) {
    return baseSystemPrompt;
  }
  return `${baseSystemPrompt}\n\n【早前对话摘要（已压缩，必须保留其中的金额、日期、时间、地点与待办等关键实体）】\n${summary.trim()}`;
}

export function buildRequestHistory(input: {
  messages: readonly HistoryMessage[];
  pendingUserContent: string;
  baseSystemPrompt: string;
  summary: string | null;
  skipCount: number;
}): ChatMessage[] {
  const history: ChatMessage[] = [
    {
      role: 'system',
      content: buildCompressedSystemPrompt(input.baseSystemPrompt, input.summary),
    },
  ];
  for (let index = Math.max(0, input.skipCount); index < input.messages.length; index += 1) {
    const message = input.messages[index];
    if (message.content.trim().length === 0) {
      continue;
    }
    history.push({ role: message.role, content: message.content });
  }
  history.push({ role: 'user', content: input.pendingUserContent });
  return history;
}

/** 历史中任一用户消息属于隐私记录意图时，摘要请求不得发往云端。 */
export function historyContainsPrivateIntent(messages: readonly HistoryMessage[]): boolean {
  return messages.some(
    (message) => message.role === 'user' && classifyIntent(message.content) === 'private_record',
  );
}
