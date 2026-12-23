/**
 * 多轮对话状态：消息列表、流式增量追加、停止生成、清空会话与错误落地。
 * M3 起按设置页选择的手动引擎（端侧/云端）经统一 InferenceEngine 接口调用；
 * 路由决策、引擎徽标 reason 与会话持久化属于后续里程碑，不在此提前实现。
 */

import { create } from 'zustand';

import { getEngineById } from '../engines';
import type { ChatMessage, EngineId, InferenceMetrics, StreamChunk } from '../engines/types';
import { getLoadedModel } from '../model/ModelManager';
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
  /** 本条 assistant 消息使用的引擎，流式阶段先标记，完成后以 metrics.engine 为准。 */
  engine?: EngineId;
}

const SYSTEM_PROMPT = '你是 DuoMind 的助手，请直接、简洁地回答。';
const MAX_TOKENS = 512;
const TEMPERATURE = 0.7;
const LOCAL_NOT_READY_MESSAGE = '端侧模型尚未加载，请先到模型页下载并加载。';
const CLOUD_NOT_READY_MESSAGE =
  '云端配置不完整，请先到设置页填写端点、模型与 API Key。';

interface ChatState {
  messages: ChatMessageRecord[];
  input: string;
  isGenerating: boolean;
  activeEngineId: EngineId | null;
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
): ChatMessage[] {
  const history: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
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

function notReadyMessage(engineId: EngineId): string {
  return engineId === 'cloud' ? CLOUD_NOT_READY_MESSAGE : LOCAL_NOT_READY_MESSAGE;
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  input: '',
  isGenerating: false,
  activeEngineId: null,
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

    const engineId = useSettingsStore.getState().engineMode;
    const engine = getEngineById(engineId);
    if (!(await engine.isReady())) {
      set({ error: notReadyMessage(engineId) });
      return;
    }
    // isReady 为异步，期间可能已有新请求启动。
    if (get().isGenerating || get().controller) {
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
    const assistantMessage: ChatMessageRecord = {
      id: assistantId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      engine: engineId,
    };
    const history = buildHistory(state.messages, content);

    set({
      messages: [...state.messages, userMessage, assistantMessage],
      input: '',
      error: null,
      isGenerating: true,
      activeEngineId: engineId,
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

    try {
      const result = await engine.chat(
        history,
        { signal: controller.signal, maxTokens: MAX_TOKENS, temperature: TEMPERATURE },
        (chunk: StreamChunk) => {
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
        },
      );
      if (get().runId !== runId) {
        return;
      }
      const finalText = result.text.length > 0 ? result.text : accumulated;
      updateAssistant((message) => ({
        ...message,
        content: finalText,
        metrics: result.metrics,
        engine: result.metrics.engine,
        status: 'done',
        error: undefined,
      }));
    } catch (error) {
      if (get().runId !== runId) {
        return;
      }
      const modelWasReleased = engineId === 'local' && !getLoadedModel();
      if (isCanceledError(error) || controller.signal.aborted || modelWasReleased) {
        // 主动停止，或端侧模型被前后台生命周期释放：保留已生成内容并标记为已停止。
        updateAssistant((message) => ({
          ...message,
          content: accumulated,
          status: 'stopped',
          error: undefined,
        }));
      } else {
        const message = getErrorMessage(error);
        updateAssistant((record) => ({
          ...record,
          content: accumulated,
          status: 'error',
          error: message,
        }));
      }
    } finally {
      if (get().runId === runId) {
        set({ controller: null, isGenerating: false, activeEngineId: null });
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
    const activeEngineId = get().activeEngineId;
    if (!activeEngineId) {
      return;
    }
    try {
      await getEngineById(activeEngineId).abort();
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
      activeEngineId: null,
      controller: null,
      runId: nextRunId,
    });
  },

  clearError: () => set({ error: null }),
}));
