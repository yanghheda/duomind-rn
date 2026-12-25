/**
 * 多轮对话状态：消息列表、流式增量追加、停止生成、清空会话与错误落地。
 * M4 起对话层统一经 InferenceRouter 路由执行，由路由层完成就绪判定、决策与一次性降级；
 * M5 起按 UI 请求计划注入系统提示词、结构化 Schema 与解析校验，并保存生成式 UI 展示状态；
 * M6 起发送前统计上下文 token，达到 n_ctx 70% 自动摘要压缩（保留关键实体、隐私不降级云端），
 * 每次真实完成的对话/摘要请求自动落库基准指标。
 */

import { create } from 'zustand';

import { recordBenchmark } from '../benchmark/metrics';
import {
  KEEP_RECENT_MESSAGES,
  SUMMARY_MAX_TOKENS,
  SUMMARY_PRIVATE_USER_TEXT,
  SUMMARY_PROMPT_LABEL,
  SUMMARY_TEMPERATURE,
  SUMMARY_USER_TEXT,
  buildRequestHistory,
  buildSummaryRequestMessages,
  computeCompressionThreshold,
  estimateChatTokens,
  historyContainsPrivateIntent,
  planContextCompression,
  type HistoryMessage,
} from '../context/contextCompressor';
import type {
  ChatMessage,
  EngineId,
  InferenceMetrics,
  IntentFallbackInfo,
  RouteAttemptEvent,
  RouteReason,
  StreamChunk,
} from '../engines/types';
import { planUiRequest } from '../generative-ui/intentPlanner';
import { buildSystemPrompt } from '../generative-ui/prompt';
import {
  buildIntentJsonSchema,
  parseIntentOutput,
  type UIIntent,
} from '../generative-ui/protocol';
import { countTextTokens, getLoadedModel } from '../model/ModelManager';
import { classifyIntent } from '../router/intentClassifier';
import { abortActiveRoute, routeChat } from '../router/InferenceRouter';
import { useSettingsStore } from './useSettingsStore';
import { getErrorMessage, isCanceledError } from '../utils/errors';

export type ChatMessageRole = 'user' | 'assistant' | 'system';
export type ChatMessageStatus = 'done' | 'streaming' | 'stopped' | 'error';

export interface ChatMessageRecord {
  id: string;
  role: ChatMessageRole;
  content: string;
  status: ChatMessageStatus;
  error?: string;
  metrics?: InferenceMetrics;
  /** 本条 assistant 消息最终使用的引擎；流式阶段随路由尝试更新。 */
  engine?: EngineId;
  /** 本条 assistant 消息的路由原因文案来源。 */
  reason?: RouteReason;
  /** 最终解析成功的生成式 UI 意图；解析失败或未完成时为空。 */
  uiIntent?: UIIntent;
  /** 结构化解析失败时是否回退原文展示及失败明细。 */
  intentFallback?: IntentFallbackInfo;
  /** 是否按结构化 UI 请求发送，用于流式占位与停止/错误兜底展示。 */
  expectsStructured?: boolean;
}

export interface ContextUsage {
  tokens: number;
  threshold: number;
  nCtx: number;
  /** true 表示来自端侧本地分词器计数，false 表示启发式估算。 */
  exact: boolean;
}

const MAX_TOKENS = 512;
// 结构化卡片包含嵌套数组与中文字段，768 token 易在列表卡片中被截断成非法 JSON。
const STRUCTURED_MAX_TOKENS = 2048;

interface ChatState {
  messages: ChatMessageRecord[];
  input: string;
  isGenerating: boolean;
  error: string | null;
  controller: AbortController | null;
  runId: number;
  /** 自动压缩生成的早期对话摘要；为空表示尚未压缩。 */
  contextSummary: string | null;
  /** 已由摘要覆盖的历史消息数量（state.messages 前 N 条不再直接发送）。 */
  compressedMessageCount: number;
  compressionNotice: string | null;
  compressing: boolean;
  contextUsage: ContextUsage | null;

  setInput: (text: string) => void;
  sendMessage: (text?: string) => Promise<void>;
  stop: () => Promise<void>;
  clearConversation: () => void;
  clearError: () => void;
}

let nextRunId = 0;
let nextMessageSeq = 0;

function createMessageId(prefix: ChatMessageRole): string {
  nextMessageSeq += 1;
  return `${prefix}-${Date.now()}-${nextMessageSeq}`;
}

function toHistoryMessages(messages: readonly ChatMessageRecord[]): HistoryMessage[] {
  return messages.map((message) => ({
    role: message.role === 'user' ? 'user' : 'assistant',
    content: message.content,
  }));
}

async function measureHistoryTokens(
  history: readonly ChatMessage[],
): Promise<{ tokens: number; exact: boolean }> {
  const joined = history.map((message) => `${message.role}: ${message.content}`).join('\n');
  const exact = await countTextTokens(joined);
  if (exact !== null) {
    return { tokens: exact, exact: true };
  }
  return { tokens: estimateChatTokens(history), exact: false };
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  input: '',
  isGenerating: false,
  error: null,
  controller: null,
  runId: 0,
  contextSummary: null,
  compressedMessageCount: 0,
  compressionNotice: null,
  compressing: false,
  contextUsage: null,

  setInput: (text) => set({ input: text }),

  sendMessage: async (text) => {
    const state = get();
    if (state.isGenerating || state.controller) {
      return;
    }
    const content = (text ?? state.input).trim();
    if (content.length === 0) {
      return;
    }

    const runId = ++nextRunId;
    const controller = new AbortController();
    const previousMessages = state.messages;
    const userMessage: ChatMessageRecord = {
      id: createMessageId('user'),
      role: 'user',
      content,
      status: 'done',
    };
    const assistantId = createMessageId('assistant');
    const plan = planUiRequest(content);
    const assistantMessage: ChatMessageRecord = {
      id: assistantId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      expectsStructured: plan.expectsStructured,
    };
    const baseSystemPrompt = buildSystemPrompt(plan);
    const userOverride = useSettingsStore.getState().engineMode;
    const temperature = useSettingsStore.getState().inference.temperature;
    const maxTokens = plan.expectsStructured ? STRUCTURED_MAX_TOKENS : MAX_TOKENS;
    let summary = state.contextSummary;
    let compressedCount = state.compressedMessageCount;

    set({
      messages: [...previousMessages, userMessage, assistantMessage],
      input: '',
      error: null,
      isGenerating: true,
      controller,
      runId,
    });

    let accumulated = '';
    const updateAssistant = (
      update: (message: ChatMessageRecord) => ChatMessageRecord,
    ) => {
      if (get().runId !== runId) {
        return;
      }
      set((current) => ({
        messages: current.messages.map((message) =>
          message.id === assistantId ? update(message) : message,
        ),
      }));
    };

    const recordRequest = (input: {
      kind: 'chat' | 'summarize';
      metrics: InferenceMetrics;
      reason: RouteReason;
      promptText: string;
      requestTemperature: number;
      requestMaxTokens: number;
    }) => {
      try {
        const loaded = input.metrics.engine === 'local' ? getLoadedModel() : null;
        recordBenchmark({
          kind: input.kind,
          metrics: input.metrics,
          reason: input.reason,
          promptText: input.promptText,
          temperature: input.requestTemperature,
          maxTokens: input.requestMaxTokens,
          ...(input.metrics.memoryMb !== undefined
            ? { memoryMb: input.metrics.memoryMb }
            : {}),
          ...(loaded
            ? {
                local: {
                  nCtx: loaded.nCtx,
                  kvCacheQuantized: loaded.kvCacheQuantized,
                  modelLoadMs: loaded.loadDurationMs,
                  ...(loaded.modelFileSizeBytes !== undefined
                    ? { modelFileSizeBytes: loaded.modelFileSizeBytes }
                    : {}),
                },
              }
            : {}),
        });
      } catch {
        // 基准落库失败不影响对话展示。
      }
    };

    const handleAttemptStart = (event: RouteAttemptEvent) => {
      if (get().runId !== runId) {
        return;
      }
      if (event.reset) {
        // 降级切换引擎：丢弃上一次尝试的半成品，避免最终消息重复或拼接错乱。
        accumulated = '';
      }
      updateAssistant((message) => ({
        ...message,
        engine: event.engine,
        reason: event.reason,
        content: accumulated,
        status: 'streaming',
        error: undefined,
        uiIntent: undefined,
        intentFallback: undefined,
      }));
    };

    const handleChunk = (chunk: StreamChunk) => {
      if (controller.signal.aborted || get().runId !== runId || chunk.done) {
        return;
      }
      if (chunk.delta.length === 0) {
        return;
      }
      accumulated += chunk.delta;
      updateAssistant((message) => ({
        ...message,
        content: accumulated,
        status: 'streaming',
      }));
    };

    try {
      const previousHistory = toHistoryMessages(previousMessages);
      // 隐私会话粘性：当前输入或历史中出现过隐私记录后，后续追问（如「总花销多少」）仍强制端侧，避免把隐私历史发往云端。
      const conversationIsPrivate =
        classifyIntent(content) === 'private_record' ||
        historyContainsPrivateIntent(previousHistory);
      const settingsState = useSettingsStore.getState();
      const effectiveNctx = getLoadedModel()?.nCtx ?? settingsState.inference.nCtx;
      const threshold = computeCompressionThreshold(effectiveNctx);

      const historyBeforeCompression = buildRequestHistory({
        messages: previousHistory,
        pendingUserContent: content,
        baseSystemPrompt,
        summary,
        skipCount: compressedCount,
      });
      const beforeMeasurement = await measureHistoryTokens(historyBeforeCompression);
      if (controller.signal.aborted || get().runId !== runId) {
        return;
      }

      if (beforeMeasurement.tokens >= threshold) {
        const compressionPlan = planContextCompression({
          messages: previousHistory,
          compressedCount,
          keepRecent: KEEP_RECENT_MESSAGES,
        });
        if (compressionPlan) {
          set({ compressing: true });
          try {
            const privateSummary = conversationIsPrivate;
            const summaryResult = await routeChat({
              messages: buildSummaryRequestMessages({
                existingSummary: summary,
                messages: compressionPlan.toSummarize,
              }),
              userText: privateSummary ? SUMMARY_PRIVATE_USER_TEXT : SUMMARY_USER_TEXT,
              intentOverride: privateSummary ? 'private_record' : undefined,
              // 隐私摘要强制端侧：即使全局为手动云端模式，也不得把隐私历史发往云端。
              userOverride: privateSummary ? 'local' : userOverride,
              options: {
                signal: controller.signal,
                maxTokens: SUMMARY_MAX_TOKENS,
                temperature: SUMMARY_TEMPERATURE,
              },
              onAttemptStart: () => undefined,
              onChunk: () => undefined,
            });
            if (controller.signal.aborted || get().runId !== runId) {
              return;
            }
            const summaryText = summaryResult.text.trim();
            if (summaryText.length > 0) {
              summary = summaryText;
              compressedCount = compressionPlan.cutoff;
              set({
                contextSummary: summary,
                compressedMessageCount: compressedCount,
                compressionNotice: `已自动压缩早前 ${compressionPlan.cutoff} 条消息为摘要（保留金额、日期等关键实体）。`,
              });
              recordRequest({
                kind: 'summarize',
                metrics: summaryResult.metrics,
                reason: summaryResult.reason,
                promptText: SUMMARY_PROMPT_LABEL,
                requestTemperature: SUMMARY_TEMPERATURE,
                requestMaxTokens: SUMMARY_MAX_TOKENS,
              });
            } else {
              compressedCount = compressionPlan.cutoff;
              set({
                compressedMessageCount: compressedCount,
                compressionNotice: '上下文压缩返回空摘要，本次仅携带最近消息继续回答。',
              });
            }
          } catch (error) {
            if (controller.signal.aborted || isCanceledError(error)) {
              throw error;
            }
            compressedCount = compressionPlan.cutoff;
            set({
              compressedMessageCount: compressedCount,
              compressionNotice: `上下文压缩失败（${getErrorMessage(error)}），本次仅携带最近消息继续回答。`,
            });
          } finally {
            if (get().runId === runId) {
              set({ compressing: false });
            }
          }
        }
      }

      if (controller.signal.aborted || get().runId !== runId) {
        return;
      }

      const finalHistory = buildRequestHistory({
        messages: previousHistory,
        pendingUserContent: content,
        baseSystemPrompt,
        summary,
        skipCount: compressedCount,
      });
      const finalMeasurement = await measureHistoryTokens(finalHistory);
      if (controller.signal.aborted || get().runId !== runId) {
        return;
      }
      set({
        contextUsage: {
          tokens: finalMeasurement.tokens,
          threshold,
          nCtx: effectiveNctx,
          exact: finalMeasurement.exact,
        },
      });

      const result = await routeChat({
        messages: finalHistory,
        userText: content,
        intentOverride: conversationIsPrivate ? 'private_record' : undefined,
        userOverride,
        options: {
          signal: controller.signal,
          maxTokens,
          temperature,
          ...(plan.expectsStructured
            ? { responseSchema: buildIntentJsonSchema(plan.expectedTypes) }
            : {}),
        },
        validateResult: plan.expectsStructured
          ? (output) => {
              const parsed = parseIntentOutput(output, true);
              return parsed.ok ? { ok: true } : { ok: false, error: parsed.error };
            }
          : undefined,
        onAttemptStart: handleAttemptStart,
        onChunk: handleChunk,
      });
      if (get().runId !== runId) {
        return;
      }
      const finalText = result.text.length > 0 ? result.text : accumulated;
      const parsedFinal = parseIntentOutput(finalText, plan.expectsStructured);
      updateAssistant((message) => ({
        ...message,
        content: finalText,
        uiIntent: !result.intentFallback && parsedFinal.ok ? parsedFinal.intent : undefined,
        intentFallback: result.intentFallback,
        metrics: result.metrics,
        engine: result.engine,
        reason: result.reason,
        status: 'done',
        error: undefined,
      }));
      recordRequest({
        kind: 'chat',
        metrics: result.metrics,
        reason: result.reason,
        promptText: content,
        requestTemperature: temperature,
        requestMaxTokens: maxTokens,
      });
    } catch (error) {
      if (get().runId !== runId) {
        return;
      }
      if (isCanceledError(error) || controller.signal.aborted) {
        // 主动停止或前后台生命周期停止：保留已生成内容并标记为已停止。
        updateAssistant((message) => ({
          ...message,
          content: accumulated,
          status: 'stopped',
          error: undefined,
          uiIntent: undefined,
          intentFallback: undefined,
        }));
      } else {
        const message = getErrorMessage(error);
        updateAssistant((record) => ({
          ...record,
          content: accumulated,
          status: 'error',
          error: message,
          uiIntent: undefined,
          intentFallback: undefined,
        }));
      }
    } finally {
      if (get().runId === runId) {
        set({ controller: null, isGenerating: false, compressing: false });
      }
    }
  },

  stop: async () => {
    const controller = get().controller;
    if (!controller) {
      // 幂等：切后台生命周期可能在没有进行中生成时调用。
      return;
    }
    controller.abort();
    try {
      await abortActiveRoute();
    } catch (error) {
      set({ error: getErrorMessage(error) });
    }
  },

  clearConversation: () => {
    if (get().controller) {
      return;
    }
    nextRunId += 1;
    set({
      messages: [],
      error: null,
      isGenerating: false,
      controller: null,
      runId: nextRunId,
      contextSummary: null,
      compressedMessageCount: 0,
      compressionNotice: null,
      compressing: false,
      contextUsage: null,
    });
  },

  clearError: () => set({ error: null }),
}));
