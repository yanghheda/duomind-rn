/**
 * 多轮对话状态：消息列表、流式增量追加、停止生成、清空会话与错误落地。
 * M4 起对话层统一经 InferenceRouter 路由执行，由路由层完成就绪判定、决策与一次性降级；
 * M5 起按 UI 请求计划注入系统提示词、结构化 Schema 与解析校验，并保存生成式 UI 展示状态。
 */

import { create } from 'zustand';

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

const MAX_TOKENS = 512;
// 结构化卡片包含嵌套数组与中文字段，768 token 易在列表卡片中被截断成非法 JSON。
const STRUCTURED_MAX_TOKENS = 2048;
const TEMPERATURE = 0.7;

interface ChatState {
  messages: ChatMessageRecord[];
  input: string;
  isGenerating: boolean;
  error: string | null;
  controller: AbortController | null;
  runId: number;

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

/** 请求历史只携带正文非空的历史消息，避免空内容或异常占位污染上下文。 */
function buildHistory(
  messages: ChatMessageRecord[],
  pendingUserContent: string,
  systemPrompt: string,
): ChatMessage[] {
  const history: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      continue;
    }
    if (message.content.trim().length === 0) {
      continue;
    }
    history.push({ role: message.role, content: message.content });
  }
  history.push({ role: 'user', content: pendingUserContent });
  return history;
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  input: '',
  isGenerating: false,
  error: null,
  controller: null,
  runId: 0,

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
    const history = buildHistory(state.messages, content, buildSystemPrompt(plan));
    const userOverride = useSettingsStore.getState().engineMode;

    set({
      messages: [...state.messages, userMessage, assistantMessage],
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
      const result = await routeChat({
        messages: history,
        userText: content,
        userOverride,
        options: {
          signal: controller.signal,
          maxTokens: plan.expectsStructured ? STRUCTURED_MAX_TOKENS : MAX_TOKENS,
          temperature: TEMPERATURE,
          ...(plan.expectsStructured
            ? { responseSchema: buildIntentJsonSchema(plan.expectedTypes) }
            : {}),
        },
        validateResult: plan.expectsStructured
          ? (text) => {
              const parsed = parseIntentOutput(text, true);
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
        set({ controller: null, isGenerating: false });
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
    });
  },

  clearError: () => set({ error: null }),
}));
