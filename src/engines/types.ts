/**
 * 引擎、路由与生成式 UI 的跨层公共契约。
 * 本文件只放类型，不依赖 React、llama.rn 或任何具体实现。
 */

export type EngineId = 'local' | 'cloud';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface StreamChunk {
  delta: string;
  done: boolean;
}

export interface InferenceMetrics {
  engine: EngineId;
  model: string;
  ttftMs: number;
  totalMs: number;
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  memoryMb?: number;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  responseSchema?: object;
}

export interface InferenceEngine {
  readonly id: EngineId;
  isReady(): Promise<boolean>;
  chat(
    messages: ChatMessage[],
    options: ChatOptions,
    onChunk: (chunk: StreamChunk) => void,
  ): Promise<{ text: string; metrics: InferenceMetrics }>;
  abort(): Promise<void>;
}

export type RouteReason =
  | 'offline_local'
  | 'privacy_local'
  | 'complexity_cloud'
  | 'manual_override'
  | 'fallback_cloud'
  | 'fallback_local';

/** 云端 OpenAI 兼容协议配置：端点在设置页配置，API Key 仅存系统安全存储。 */
export interface CloudConfig {
  endpoint: string;
  apiKey: string;
  model: string;
}

/** 推理参数实验配置：KV Cache 量化与 n_ctx 在加载端侧模型时生效，temperature 对下一次请求生效。 */
export interface InferenceSettings {
  kvCacheQuantized: boolean;
  nCtx: number;
  temperature: number;
}

export interface RouteContext {
  network: 'wifi' | 'cellular' | 'none';
  localReady: boolean;
  memoryLevel: 'low' | 'ok';
  userOverride: 'auto' | 'local' | 'cloud';
  intent: 'private_record' | 'daily_qa' | 'complex_plan';
}

export interface RouteDecision {
  engine: EngineId;
  reason: RouteReason;
}

/** 单次路由尝试开始事件：reset 为 true 表示切换引擎降级重试，客户端需清空上一次半成品输出。 */
export interface RouteAttemptEvent {
  engine: EngineId;
  reason: RouteReason;
  fallbackFrom?: RouteDecision;
  reset: boolean;
}

/** 单次尝试结果校验：生成式 UI 结构化输出解析失败时返回 ok=false 与可读原因。 */
export type RouteResultValidation = { ok: true } | { ok: false; error: string };

/** 结构化输出最终兜底信息：全部尝试都未通过校验时随原文返回，供 UI 提示。 */
export interface IntentFallbackInfo {
  /** 每次校验失败的引擎与原因（按发生顺序）。 */
  errors: { engine: EngineId; error: string }[];
  /** 降级尝试发生运行时异常时的可读摘要，不影响原文展示。 */
  fallbackError?: string;
}

/** 对话层发起一次路由请求所需的参数与回调。 */
export interface RouteChatRequest {
  messages: ChatMessage[];
  /** 用户最新一条输入，用于规则意图分类。 */
  userText: string;
  /** 可选：覆盖意图分级（如多轮隐私会话延续、隐私摘要请求），优先级高于 userText 规则分类。 */
  intentOverride?: RouteContext['intent'];
  userOverride: RouteContext['userOverride'];
  options: ChatOptions;
  onAttemptStart: (event: RouteAttemptEvent) => void;
  onChunk: (chunk: StreamChunk) => void;
  /** 可选：每次尝试成功后校验输出（如 UI Intent 解析），失败按路由矩阵降级。 */
  validateResult?: (text: string) => RouteResultValidation;
}

/** 一次路由请求的最终结果：engine/reason 为最终成功尝试的值。 */
export interface RouteChatResult {
  text: string;
  metrics: InferenceMetrics;
  engine: EngineId;
  reason: RouteReason;
  fallbackFrom?: RouteDecision;
  /** 仅结构化输出校验最终仍失败时存在，表示原文兜底展示。 */
  intentFallback?: IntentFallbackInfo;
}

export type UIIntent =
  | { type: 'markdown'; content: string }
  | {
      type: 'confirm_card';
      action: string;
      title: string;
      payload: Record<string, unknown>;
    }
  | {
      type: 'expense_chart';
      title: string;
      items: { category: string; amount: number }[];
    }
  | {
      type: 'itinerary_card';
      destination: string;
      days: { day: number; title: string; items: string[] }[];
    }
  | {
      type: 'list_card';
      title: string;
      items: { title: string; desc?: string }[];
    }
  | {
      type: 'weather_card';
      city: string;
      temp: number;
      condition: string;
      tips: string;
    };
