/**
 * 云端引擎：实现统一 InferenceEngine 接口，对接 OpenAI 兼容协议的流式对话端点。
 * 使用 expo/fetch 的流式响应解析 SSE，只负责一次请求的参数、增量回调、取消与指标归一化；
 * 不直接依赖 React 或配置存储，配置由设置层通过 setCloudConfig 注入。
 */

import { fetch as expoFetch } from 'expo/fetch';

import { AppError, toAppError } from '../utils/errors';
import type {
  ChatMessage,
  ChatOptions,
  CloudConfig,
  InferenceEngine,
  InferenceMetrics,
  StreamChunk,
} from './types';

const DEFAULT_MAX_TOKENS = 512;
const DEFAULT_TEMPERATURE = 0.7;
const ERROR_DETAIL_MAX_LENGTH = 200;

const EMPTY_CONFIG: CloudConfig = { endpoint: '', apiKey: '', model: '' };

let currentConfig: CloudConfig = EMPTY_CONFIG;
let activeAbort: AbortController | null = null;

export function setCloudConfig(config: CloudConfig): void {
  currentConfig = { ...config };
}

export function getCloudConfig(): CloudConfig {
  return currentConfig;
}

export function isCloudConfigured(): boolean {
  return (
    currentConfig.endpoint.trim().length > 0 &&
    currentConfig.apiKey.trim().length > 0 &&
    currentConfig.model.trim().length > 0
  );
}

interface UsageRecord {
  promptTokens: number;
  completionTokens: number;
}

interface ParsedEvent {
  content: string;
  usage: UsageRecord | null;
  done: boolean;
  errorMessage: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function truncate(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= ERROR_DETAIL_MAX_LENGTH) {
    return singleLine;
  }
  return `${singleLine.slice(0, ERROR_DETAIL_MAX_LENGTH)}…`;
}

/** 从事件块中提取所有 `data:` 行，并按 SSE 规范用换行拼接。 */
function extractEventData(eventBlock: string): string | null {
  const dataLines: string[] = [];
  for (const line of eventBlock.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  return dataLines.join('\n');
}

/** 解析单个 SSE 事件的 data 负载，返回正文增量与可选 usage。 */
function parseStreamEvent(data: string): ParsedEvent {
  if (data.trim() === '[DONE]') {
    return { content: '', usage: null, done: true, errorMessage: null };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    // 非 JSON 的 keep-alive 或空事件直接忽略，不中断流。
    return { content: '', usage: null, done: false, errorMessage: null };
  }
  if (!isRecord(payload)) {
    return { content: '', usage: null, done: false, errorMessage: null };
  }
  if (isRecord(payload.error)) {
    const message =
      typeof payload.error.message === 'string' ? payload.error.message : JSON.stringify(payload.error);
    return { content: '', usage: null, done: false, errorMessage: truncate(message) };
  }

  let content = '';
  if (Array.isArray(payload.choices)) {
    for (const choice of payload.choices) {
      if (!isRecord(choice) || !isRecord(choice.delta)) {
        continue;
      }
      // 仅取正文 content，忽略 reasoning_content 等推理字段，避免污染对话正文。
      if (typeof choice.delta.content === 'string') {
        content += choice.delta.content;
      }
    }
  }

  let usage: UsageRecord | null = null;
  if (isRecord(payload.usage)) {
    const promptTokens =
      typeof payload.usage.prompt_tokens === 'number' ? payload.usage.prompt_tokens : 0;
    const completionTokens =
      typeof payload.usage.completion_tokens === 'number' ? payload.usage.completion_tokens : 0;
    usage = { promptTokens, completionTokens };
  }

  return { content, usage, done: false, errorMessage: null };
}

/** 按空行切分 SSE 事件，返回完整事件与尚未闭合的缓冲区尾部。 */
function takeCompleteEvents(buffer: string): { events: string[]; rest: string } {
  const events: string[] = [];
  let rest = buffer;
  for (;;) {
    const match = /\r?\n\r?\n/.exec(rest);
    if (!match || match.index === undefined) {
      break;
    }
    events.push(rest.slice(0, match.index));
    rest = rest.slice(match.index + match[0].length);
  }
  return { events, rest };
}

async function buildHttpError(response: Response): Promise<AppError> {
  let detail = '';
  try {
    const raw = await response.text();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) {
        const errorField = parsed.error;
        if (isRecord(errorField) && typeof errorField.message === 'string') {
          detail = truncate(errorField.message);
        } else if (typeof parsed.message === 'string') {
          detail = truncate(parsed.message);
        }
      }
    } catch {
      detail = truncate(raw);
    }
  } catch {
    detail = '';
  }
  const suffix = detail.length > 0 ? `：${detail}` : '';
  if (response.status === 401 || response.status === 403) {
    return new AppError(
      'cloud_unauthorized',
      `云端鉴权失败（HTTP ${response.status}），请检查 API Key 是否正确或已授权${suffix}`,
    );
  }
  return new AppError(
    'cloud_request_failed',
    `云端请求失败（HTTP ${response.status}），请检查端点、模型名或稍后重试${suffix}`,
  );
}

export const cloudEngine: InferenceEngine = {
  id: 'cloud',

  async isReady(): Promise<boolean> {
    return isCloudConfigured();
  },

  async chat(
    messages: ChatMessage[],
    options: ChatOptions,
    onChunk: (chunk: StreamChunk) => void,
  ): Promise<{ text: string; metrics: InferenceMetrics }> {
    if (activeAbort) {
      throw new AppError('busy', '当前已有一段云端回复正在生成，请先停止。');
    }
    const config: CloudConfig = {
      endpoint: currentConfig.endpoint.trim(),
      apiKey: currentConfig.apiKey.trim(),
      model: currentConfig.model.trim(),
    };
    if (config.endpoint.length === 0 || config.apiKey.length === 0 || config.model.length === 0) {
      throw new AppError('cloud_not_configured', '云端配置不完整，请先到设置页填写端点、模型与 API Key。');
    }
    if (options.signal?.aborted) {
      throw new AppError('canceled', '生成已取消。');
    }

    const controller = new AbortController();
    activeAbort = controller;
    const handleAbort = () => controller.abort();
    options.signal?.addEventListener('abort', handleAbort, { once: true });

    const startedAt = Date.now();
    let firstTokenAt: number | null = null;
    let accumulated = '';
    let usage: UsageRecord | null = null;

    try {
      const payload = {
        model: config.model,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        stream: true,
        temperature: options.temperature ?? DEFAULT_TEMPERATURE,
        max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
        stream_options: { include_usage: true },
        // 结构化请求启用 OpenAI 兼容 JSON mode；字段约束由系统提示词中的 JSON Schema 承载。
        ...(options.responseSchema ? { response_format: { type: 'json_object' as const } } : {}),
      };

      const response = await expoFetch(config.endpoint, {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw await buildHttpError(response);
      }

      const handleParsedEvent = (parsed: ParsedEvent) => {
        if (parsed.errorMessage) {
          throw new AppError('cloud_request_failed', `云端返回错误：${parsed.errorMessage}`);
        }
        if (parsed.usage) {
          usage = parsed.usage;
        }
        if (parsed.content.length > 0) {
          if (firstTokenAt === null) {
            firstTokenAt = Date.now();
          }
          accumulated += parsed.content;
          onChunk({ delta: parsed.content, done: false });
        }
      };

      let streamDone = false;
      const reader = response.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let buffer = '';
        try {
          while (!streamDone) {
            if (controller.signal.aborted) {
              throw new AppError('canceled', '生成已停止。');
            }
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            if (value) {
              buffer += decoder.decode(value, { stream: true });
            }
            const { events, rest } = takeCompleteEvents(buffer);
            buffer = rest;
            for (const eventBlock of events) {
              const data = extractEventData(eventBlock);
              if (data === null) {
                continue;
              }
              const parsed = parseStreamEvent(data);
              if (parsed.done) {
                streamDone = true;
                break;
              }
              handleParsedEvent(parsed);
            }
          }
          buffer += decoder.decode();
          if (!streamDone && buffer.trim().length > 0) {
            const data = extractEventData(buffer);
            if (data !== null) {
              const parsed = parseStreamEvent(data);
              if (!parsed.done) {
                handleParsedEvent(parsed);
              }
            }
          }
        } finally {
          try {
            await reader.cancel();
          } catch {
            // 流已结束时 cancel 可能失败，忽略即可。
          }
          reader.releaseLock();
        }
      } else {
        // 极少数兼容端点未提供可读流时，退化为整体文本解析。
        const text = await response.text();
        for (const eventBlock of text.split(/\r?\n\r?\n/)) {
          const data = extractEventData(eventBlock);
          if (data === null) {
            continue;
          }
          const parsed = parseStreamEvent(data);
          if (parsed.done) {
            break;
          }
          handleParsedEvent(parsed);
        }
      }

      if (controller.signal.aborted) {
        throw new AppError('canceled', '生成已停止。');
      }

      const finishedAt = Date.now();
      const resolvedUsage = usage as UsageRecord | null;
      const promptTokens = resolvedUsage?.promptTokens ?? 0;
      const completionTokens = resolvedUsage?.completionTokens ?? 0;
      const generationMs = firstTokenAt === null ? 0 : finishedAt - firstTokenAt;
      // 仅当服务端返回 usage 时才有真实 token 数；否则速度与 token 数置 0，不做估算。
      const tokensPerSec =
        completionTokens > 0 && generationMs > 0
          ? completionTokens / (generationMs / 1000)
          : 0;

      const metrics: InferenceMetrics = {
        engine: 'cloud',
        model: config.model,
        ttftMs: firstTokenAt === null ? 0 : firstTokenAt - startedAt,
        totalMs: finishedAt - startedAt,
        tokensPerSec,
        promptTokens,
        completionTokens,
      };
      onChunk({ delta: '', done: true });
      return { text: accumulated, metrics };
    } catch (error) {
      if (
        controller.signal.aborted ||
        options.signal?.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw new AppError('canceled', '生成已停止。');
      }
      throw toAppError(error, 'cloud_request_failed', '云端请求失败，请检查网络与端点配置。');
    } finally {
      options.signal?.removeEventListener('abort', handleAbort);
      if (activeAbort === controller) {
        activeAbort = null;
      }
    }
  },

  async abort(): Promise<void> {
    activeAbort?.abort();
  },
};
