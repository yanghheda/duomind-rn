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
