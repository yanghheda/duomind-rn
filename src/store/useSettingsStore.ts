/**
 * 跨页云端设置状态：云端端点、模型、API Key 与引擎模式（自动/端侧/云端）。
 * 持久化交给 settingsStorage（Key 走安全存储），并把配置同步给 CloudEngine；
 * 输入校验失败不会写入存储。
 */

import { create } from 'zustand';

import { setCloudConfig } from '../engines/CloudEngine';
import type { CloudConfig } from '../engines/types';
import {
  DEFAULT_CLOUD_SETTINGS,
  deleteStoredApiKey,
  loadStoredCloudSettings,
  persistCloudSettings,
  saveStoredApiKey,
  type EngineMode,
} from '../services/settingsStorage';
import { getErrorMessage } from '../utils/errors';

export type { EngineMode };

interface CloudConfigDraft {
  endpoint: string;
  apiKey: string;
  model: string;
}

interface SettingsState {
  cloudConfig: CloudConfig;
  engineMode: EngineMode;
  hydrated: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  notice: string | null;

  loadSettings: () => Promise<void>;
  saveCloudConfig: (draft: CloudConfigDraft) => Promise<boolean>;
  clearApiKey: () => Promise<void>;
  setEngineMode: (mode: EngineMode) => Promise<void>;
  clearFeedback: () => void;
}

const INITIAL_CLOUD_CONFIG: CloudConfig = {
  endpoint: DEFAULT_CLOUD_SETTINGS.endpoint,
  model: DEFAULT_CLOUD_SETTINGS.model,
  apiKey: '',
};

function validateCloudConfig(draft: CloudConfigDraft): string | null {
  const endpoint = draft.endpoint.trim();
  const model = draft.model.trim();
  const apiKey = draft.apiKey.trim();
  if (endpoint.length === 0) {
    return '请填写云端端点 URL。';
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return '云端端点不是合法 URL，请填写完整的 http(s) 地址。';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '云端端点仅支持 http:// 或 https:// 地址。';
  }
  if (model.length === 0) {
    return '请填写云端模型名。';
  }
  if (apiKey.length === 0) {
    return '请填写 API Key。';
  }
  return null;
}

let loadPromise: Promise<void> | null = null;

export const useSettingsStore = create<SettingsState>((set, get) => ({
  cloudConfig: { ...INITIAL_CLOUD_CONFIG },
  engineMode: DEFAULT_CLOUD_SETTINGS.engineMode,
  hydrated: false,
  loading: false,
  saving: false,
  error: null,
  notice: null,

  loadSettings: async () => {
    if (get().hydrated || loadPromise) {
      return loadPromise ?? undefined;
    }
    set({ loading: true });
    const task = (async () => {
      try {
        const loaded = await loadStoredCloudSettings();
        setCloudConfig(loaded.cloudConfig);
        set({
          cloudConfig: loaded.cloudConfig,
          engineMode: loaded.engineMode,
          hydrated: true,
          error: null,
        });
      } catch (error) {
        // 读取失败时回落到默认配置（无 Key），保证页面可用且给出可读提示。
        const fallback: CloudConfig = { ...INITIAL_CLOUD_CONFIG };
        setCloudConfig(fallback);
        set({
          cloudConfig: fallback,
          hydrated: true,
          error: getErrorMessage(error),
        });
      } finally {
        loadPromise = null;
        set({ loading: false });
      }
    })();
    loadPromise = task;
    await task;
  },

  saveCloudConfig: async (draft) => {
    if (get().saving) {
      return false;
    }
    const validationError = validateCloudConfig(draft);
    if (validationError) {
      set({ error: validationError, notice: null });
      return false;
    }
    const nextConfig: CloudConfig = {
      endpoint: draft.endpoint.trim(),
      model: draft.model.trim(),
      apiKey: draft.apiKey.trim(),
    };
    set({ saving: true, error: null, notice: null });
    try {
      await saveStoredApiKey(nextConfig.apiKey);
      await persistCloudSettings({
        endpoint: nextConfig.endpoint,
        model: nextConfig.model,
        engineMode: get().engineMode,
      });
      setCloudConfig(nextConfig);
      set({
        cloudConfig: nextConfig,
        hydrated: true,
        notice: '云端配置已保存，API Key 已写入系统安全存储。',
      });
      return true;
    } catch (error) {
      set({ error: getErrorMessage(error) });
      return false;
    } finally {
      set({ saving: false });
    }
  },

  clearApiKey: async () => {
    if (get().saving) {
      return;
    }
    set({ saving: true, error: null, notice: null });
    try {
      await deleteStoredApiKey();
      const nextConfig: CloudConfig = { ...get().cloudConfig, apiKey: '' };
      setCloudConfig(nextConfig);
      set({
        cloudConfig: nextConfig,
        notice: 'API Key 已从系统安全存储中清除，云端引擎当前不可用。',
      });
    } catch (error) {
      set({ error: getErrorMessage(error) });
    } finally {
      set({ saving: false });
    }
  },

  setEngineMode: async (mode) => {
    if (get().engineMode === mode) {
      return;
    }
    const previous = get().engineMode;
    set({ engineMode: mode });
    try {
      await persistCloudSettings({
        endpoint: get().cloudConfig.endpoint,
        model: get().cloudConfig.model,
        engineMode: mode,
      });
    } catch (error) {
      set({ engineMode: previous, error: getErrorMessage(error) });
    }
  },

  clearFeedback: () => set({ error: null, notice: null }),
}));
