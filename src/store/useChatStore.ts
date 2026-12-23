/**
 * 多轮端侧对话状态：消息列表、流式增量追加、停止生成、清空会话与错误落地。
 * 会话持久化、路由徽标与双引擎编排属于后续里程碑，不在此提前实现。
 */

import { create } from 'zustand';

import { localEngine } from '../engines/LocalEngine';
import type { ChatMessage, InferenceMetrics, StreamChunk } from '../engines/types';
import { getLoadedModel } from '../model/ModelManager';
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
}

const SYSTEM_PROMPT = '你是 DuoMind 的端侧助手，请直接、简洁地回答。';
const MAX_TOKENS = 512;
const TEMPERATURE = 0.7;
const MODEL_NOT_READY_MESSAGE = '端侧模型尚未加载，请先到模型页下载并加载。';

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
    if (!getLoadedModel()) {
      set({ error: MODEL_NOT_READY_MESSAGE });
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
    };
    const history = buildHistory(state.messages, content);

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

    try {
      const result = await localEngine.chat(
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
        status: 'done',
        error: undefined,
      }));
    } catch (error) {
      if (get().runId !== runId) {
        return;
      }
      if (isCanceledError(error) || controller.signal.aborted || !getLoadedModel()) {
        // 主动停止，或模型被前后台生命周期释放：保留已生成内容并标记为已停止。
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
      await localEngine.abort();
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
