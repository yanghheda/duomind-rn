/**
 * 推理路由器：编排「意图分类 → 上下文收集 → 决策矩阵 → 执行 → 异常/超时/Schema 校验失败降级一次」。
 * 不依赖 React 与 store；对话层只需传入消息、用户输入、手动模式与流式回调。
 * 取消（用户停止/前后台释放）不触发降级；隐私意图绝不降级到云端。
 * 结构化输出最终仍校验失败时不抛致命错误，返回原文并附带 intentFallback 供兜底展示。
 */

import { getEngineById, isCloudConfigured, localEngine } from '../engines';
import type {
  ChatMessage,
  ChatOptions,
  EngineId,
  InferenceMetrics,
  RouteAttemptEvent,
  RouteChatRequest,
  RouteChatResult,
  RouteContext,
  RouteDecision,
  RouteReason,
} from '../engines/types';
import { recordIntentParseFail } from '../benchmark/metrics';
import { getMemoryLevel } from '../services/deviceCapability';
import { resolveNetworkStatus } from '../services/network';
import { AppError, getErrorMessage, isAppError, isCanceledError } from '../utils/errors';
import { classifyIntent } from './intentClassifier';
import { decideRoute, resolveFallback } from './routingRules';

const LOCAL_FIRST_TOKEN_TIMEOUT_MS = 15_000;
// 结构化请求的 system prompt 含 UI 协议与 Schema，端侧 prefill 明显更慢，需要更宽的首 token 等待。
const LOCAL_STRUCTURED_FIRST_TOKEN_TIMEOUT_MS = 60_000;
const CLOUD_FIRST_TOKEN_TIMEOUT_MS = 30_000;

interface ActiveAttempt {
  engine: EngineId;
  controller: AbortController;
}

let activeAttempt: ActiveAttempt | null = null;

function firstTokenTimeoutMs(engine: EngineId, options: ChatOptions): number {
  if (engine === 'local') {
    return options.responseSchema
      ? LOCAL_STRUCTURED_FIRST_TOKEN_TIMEOUT_MS
      : LOCAL_FIRST_TOKEN_TIMEOUT_MS;
  }
  return CLOUD_FIRST_TOKEN_TIMEOUT_MS;
}

function buildUnavailableMessage(context: RouteContext, cloudReady: boolean): string {
  if (context.intent === 'private_record') {
    return '该指令属于隐私记录，强制使用端侧模型；请先到模型页下载并加载端侧模型。';
  }
  if (context.network === 'none') {
    return '当前处于离线状态且端侧模型未加载，无法生成回复。请到模型页加载端侧模型后重试。';
  }
  if (!context.localReady && !cloudReady) {
    return '当前没有可用引擎：端侧模型未加载，云端配置也未完成。请加载端侧模型或到设置页完成云端配置。';
  }
  return '当前没有可用引擎，请检查端侧模型与云端配置后重试。';
}

function composeFallbackFailure(primaryError: unknown, fallbackError: unknown): AppError {
  const primaryMessage = getErrorMessage(primaryError);
  const fallbackMessage = getErrorMessage(fallbackError);
  const fallbackCode = isAppError(fallbackError) ? fallbackError.code : 'inference_failed';
  const code = fallbackCode === 'canceled' ? 'inference_failed' : fallbackCode;
  return new AppError(
    code,
    `自动降级重试仍失败：${fallbackMessage}（原失败原因：${primaryMessage}）`,
  );
}

async function runAttempt(
  engineId: EngineId,
  messages: ChatMessage[],
  options: ChatOptions,
  onChunk: RouteChatRequest['onChunk'],
): Promise<{ text: string; metrics: InferenceMetrics }> {
  if (options.signal?.aborted) {
    throw new AppError('canceled', '生成已取消。');
  }
  const engine = getEngineById(engineId);
  const controller = new AbortController();
  const attempt: ActiveAttempt = { engine: engineId, controller };
  activeAttempt = attempt;

  const timeoutMs = firstTokenTimeoutMs(engineId, options);
  let firstTokenReceived = false;
  let timedOut = false;
  const timer = setTimeout(() => {
    if (firstTokenReceived) {
      return;
    }
    timedOut = true;
    controller.abort();
    void engine.abort().catch(() => undefined);
  }, timeoutMs);

  const handleExternalAbort = () => {
    controller.abort();
  };
  options.signal?.addEventListener('abort', handleExternalAbort, { once: true });

  try {
    const result = await engine.chat(
      messages,
      { ...options, signal: controller.signal },
      (chunk) => {
        if (controller.signal.aborted) {
          return;
        }
        if (!firstTokenReceived && chunk.delta.length > 0) {
          firstTokenReceived = true;
          clearTimeout(timer);
        }
        onChunk(chunk);
      },
    );
    return result;
  } catch (error) {
    if (options.signal?.aborted) {
      throw new AppError('canceled', '生成已停止。');
    }
    if (timedOut) {
      const label = engineId === 'local' ? '端侧' : '云端';
      throw new AppError(
        'inference_failed',
        `${label}推理超时（${Math.round(timeoutMs / 1000)} 秒内未收到首个 token）。`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', handleExternalAbort);
    if (activeAttempt === attempt) {
      activeAttempt = null;
    }
  }
}

/** 中止当前活跃尝试；对话层停止生成时调用，无进行中请求时幂等。 */
export async function abortActiveRoute(): Promise<void> {
  const attempt = activeAttempt;
  if (!attempt) {
    return;
  }
  attempt.controller.abort();
  await getEngineById(attempt.engine).abort();
}

interface RawAttemptResult {
  text: string;
  metrics: InferenceMetrics;
  engine: EngineId;
  reason: RouteReason;
  fallbackFrom?: RouteDecision;
}

export async function routeChat(request: RouteChatRequest): Promise<RouteChatResult> {
  const {
    messages,
    userText,
    intentOverride,
    userOverride,
    options,
    onAttemptStart,
    onChunk,
    validateResult,
  } = request;
  if (options.signal?.aborted) {
    throw new AppError('canceled', '生成已取消。');
  }

  const intent = intentOverride ?? classifyIntent(userText);
  const network = await resolveNetworkStatus();
  const localReady = await localEngine.isReady();
  const cloudReady = isCloudConfigured();
  // 隐私记录强制端侧：即使用户手动选择云端，也不得把隐私请求与历史发往云端。
  const effectiveUserOverride =
    intent === 'private_record' && userOverride === 'cloud' ? 'auto' : userOverride;
  const context: RouteContext = {
    network,
    localReady,
    memoryLevel: getMemoryLevel(),
    userOverride: effectiveUserOverride,
    intent,
  };

  if (options.signal?.aborted) {
    throw new AppError('canceled', '生成已取消。');
  }

  const initialDecision = decideRoute(context, cloudReady);
  if (!initialDecision) {
    throw new AppError('route_unavailable', buildUnavailableMessage(context, cloudReady));
  }

  let decision: RouteDecision = initialDecision;
  let fallbackFrom: RouteDecision | undefined;
  let primaryError: unknown = null;
  let primaryErrorWasValidation = false;
  let lastRawResult: RawAttemptResult | null = null;
  const validationErrors: { engine: EngineId; error: string }[] = [];

  for (let attemptIndex = 0; ; attemptIndex += 1) {
    if (options.signal?.aborted) {
      throw new AppError('canceled', '生成已取消。');
    }
    const isFallbackAttempt = attemptIndex > 0;
    const attemptEvent: RouteAttemptEvent = {
      engine: decision.engine,
      reason: decision.reason,
      fallbackFrom,
      reset: isFallbackAttempt,
    };
    onAttemptStart(attemptEvent);

    try {
      const result = await runAttempt(decision.engine, messages, options, onChunk);
      const rawResult: RawAttemptResult = {
        text: result.text,
        metrics: result.metrics,
        engine: decision.engine,
        reason: decision.reason,
        fallbackFrom: isFallbackAttempt ? fallbackFrom : undefined,
      };

      if (validateResult) {
        const validation = validateResult(result.text);
        if (!validation.ok) {
          recordIntentParseFail({
            engine: decision.engine,
            model: result.metrics.model,
            reason: validation.error,
          });
          validationErrors.push({ engine: decision.engine, error: validation.error });
          lastRawResult = rawResult;

          if (isFallbackAttempt) {
            return { ...rawResult, intentFallback: { errors: validationErrors } };
          }
          const validationFallback = resolveFallback(decision.engine, context, cloudReady);
          if (!validationFallback) {
            return { ...rawResult, intentFallback: { errors: validationErrors } };
          }
          primaryError = new AppError('intent_parse_fail', validation.error);
          primaryErrorWasValidation = true;
          fallbackFrom = decision;
          decision = {
            engine: validationFallback.engine,
            reason: validationFallback.reason,
          };
          continue;
        }
      }

      return rawResult;
    } catch (error) {
      if (options.signal?.aborted || isCanceledError(error)) {
        throw isCanceledError(error) ? error : new AppError('canceled', '生成已停止。');
      }
      if (isFallbackAttempt) {
        // 首次尝试为结构化校验失败且已有原文时，降级尝试异常不丢失原文，改为兜底展示。
        if (primaryErrorWasValidation && lastRawResult) {
          return {
            ...lastRawResult,
            intentFallback: {
              errors: validationErrors,
              fallbackError: getErrorMessage(error),
            },
          };
        }
        throw composeFallbackFailure(primaryError, error);
      }
      const fallback = resolveFallback(decision.engine, context, cloudReady);
      if (!fallback) {
        throw error;
      }
      primaryError = error;
      primaryErrorWasValidation = false;
      fallbackFrom = decision;
      decision = { engine: fallback.engine, reason: fallback.reason };
    }
  }
}
