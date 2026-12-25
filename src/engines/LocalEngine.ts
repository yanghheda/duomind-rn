/**
 * 端侧引擎：实现统一 InferenceEngine 接口。
 * 只负责一次 completion 的参数、流式回调、取消与指标归一化；
 * 模型初始化和 release 由 ModelManager 负责，表现层不得直接调用本文件之外的 llama.rn。
 */

import {
  getContext,
  getLoadedModel,
  trackGeneration,
} from '../model/ModelManager';
import { getProcessMemoryMb } from '../services/processMemory';
import { AppError, toAppError } from '../utils/errors';
import type {
  ChatMessage,
  ChatOptions,
  InferenceEngine,
  InferenceMetrics,
  StreamChunk,
} from './types';

const DEFAULT_MAX_TOKENS = 160;

function normalizeParsedContent(text: string): string {
  return text.replace(/^\s+/, '');
}

function stripThinkingBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '');
}

let activeCompletion: Promise<unknown> | null = null;
let stopActiveCompletion: (() => Promise<void>) | null = null;
let cancelActiveOperation: (() => void) | null = null;

export const localEngine: InferenceEngine = {
  id: 'local',

  async isReady(): Promise<boolean> {
    return getContext() !== null;
  },

  async chat(
    messages: ChatMessage[],
    options: ChatOptions,
    onChunk: (chunk: StreamChunk) => void,
  ): Promise<{ text: string; metrics: InferenceMetrics }> {
    if (activeCompletion) {
      throw new AppError('busy', '当前已有一段回复正在生成，请先停止。');
    }
    const context = getContext();
    const loaded = getLoadedModel();
    if (!context || !loaded) {
      throw new AppError('not_ready', '端侧模型尚未加载，请先到模型页下载并加载。');
    }
    if (options.signal?.aborted) {
      throw new AppError('canceled', '生成已取消。');
    }

    const startedAt = Date.now();
    let firstTokenAt: number | null = null;
    let emittedContent = '';
    const signal = options.signal;
    const internalController = new AbortController();
    const handleOperationCancel = () => internalController.abort();
    cancelActiveOperation = handleOperationCancel;

    const handleAbort = () => {
      void localEngine.abort().catch(() => undefined);
    };
    signal?.addEventListener('abort', handleAbort, { once: true });
    stopActiveCompletion = () => context.stopCompletion();

    try {
      const nativeCompletion = context.completion(
        {
          messages: messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          n_predict: options.maxTokens ?? DEFAULT_MAX_TOKENS,
          temperature: options.temperature ?? 0.7,
          enable_thinking: false,
          reasoning_format: 'auto',
          ...(options.responseSchema
            ? {
                response_format: {
                  type: 'json_schema' as const,
                  json_schema: { schema: options.responseSchema },
                },
              }
            : {}),
        },
        (data) => {
          if (signal?.aborted || internalController.signal.aborted) {
            return;
          }
          if (firstTokenAt === null && data.token.length > 0) {
            firstTokenAt = Date.now();
          }
          if (typeof data.content !== 'string') {
            return;
          }
          const parsedContent = normalizeParsedContent(data.content);
          if (
            parsedContent.length > emittedContent.length &&
            parsedContent.startsWith(emittedContent)
          ) {
            const delta = parsedContent.slice(emittedContent.length);
            emittedContent = parsedContent;
            onChunk({ delta, done: false });
          }
        },
      );

      // 让 ModelManager 在 release 前等待原生 completion 结算，避免推理中释放。
      trackGeneration(nativeCompletion.then(
        () => undefined,
        () => undefined,
      ));

      const operation = (async () => {
        const result = await nativeCompletion;
        if (signal?.aborted) {
          throw new AppError('canceled', '生成已停止。');
        }

        if (result.interrupted) {
          internalController.abort();
        }
        if (internalController.signal.aborted) {
          throw new AppError('canceled', '生成已停止。');
        }

        const finishedAt = Date.now();
        const completionTokens =
          result.tokens_predicted ?? result.timings.predicted_n ?? 0;
        const promptTokens =
          result.tokens_evaluated ?? result.timings.prompt_n ?? 0;
        const memoryMb = await getProcessMemoryMb();
        const metrics: InferenceMetrics = {
          engine: 'local',
          model: loaded.definition.id,
          ttftMs: firstTokenAt === null ? 0 : firstTokenAt - startedAt,
          totalMs: finishedAt - startedAt,
          tokensPerSec: result.timings.predicted_per_second ?? 0,
          promptTokens,
          completionTokens,
          ...(memoryMb !== null ? { memoryMb } : {}),
        };
        onChunk({ delta: '', done: true });
        // 完整解析失败或解析结果仍包含思考块时，统一在最终文本中剥离 think 标签。
        const finalText = stripThinkingBlocks(
          result.content || emittedContent || result.text,
        );
        return {
          text: normalizeParsedContent(finalText),
          metrics,
        };
      })();

      activeCompletion = operation;
      return await operation;
    } catch (error) {
      if (signal?.aborted || internalController.signal.aborted) {
        throw new AppError('canceled', '生成已停止。');
      }
      throw toAppError(error, 'inference_failed', '端侧推理失败，请查看原生日志或重新加载模型。');
    } finally {
      signal?.removeEventListener('abort', handleAbort);
      stopActiveCompletion = null;
      cancelActiveOperation = null;
      activeCompletion = null;
    }
  },

  async abort(): Promise<void> {
    cancelActiveOperation?.();
    if (stopActiveCompletion) {
      await stopActiveCompletion();
    }
  },
};
