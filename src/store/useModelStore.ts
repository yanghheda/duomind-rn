/**
 * 跨页模型状态与操作。所有异步动作都有任务序号或 AbortSignal，
 * 已取消/过期的任务不会再写 store；页面只订阅状态，不持有原生实例。
 */

import { create } from 'zustand';

import {
  cancelActiveDownload,
  downloadModel,
  getDownloadedModelUri,
  getLoadedModel,
  getPausedDownloadProgress,
  loadModel,
  pauseActiveDownload,
  releaseModel,
  type DownloadProgress,
  type DownloadStage,
} from '../model/ModelManager';
import {
  DEFAULT_MODEL,
  MODEL_CATALOG,
  findModelById,
  type ModelDefinition,
} from '../model/modelCatalog';
import { useSettingsStore } from './useSettingsStore';
import { getErrorMessage, isCanceledError } from '../utils/errors';

export type ModelPhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'paused'
  | 'downloaded'
  | 'loading'
  | 'loaded'
  | 'releasing';

/** 当前驻留端侧上下文的真实生效参数与加载指标。 */
export interface LoadedModelMeta {
  nCtx: number;
  kvCacheQuantized: boolean;
  loadDurationMs: number;
  modelFileSizeBytes?: number;
}

interface ModelState {
  selectedModelId: string;
  downloadUrl: string;
  phase: ModelPhase;
  progress: DownloadProgress;
  downloadedModelIds: string[];
  loadedModelId: string | null;
  loadedMeta: LoadedModelMeta | null;
  /** 因切后台被自动释放、回前台需要自动恢复的模型 id；手动释放后清空。 */
  autoRestoreModelId: string | null;
  error: string | null;
  notice: string | null;
  downloadController: AbortController | null;
  loadController: AbortController | null;

  selectModel: (modelId: string) => void;
  updateDownloadUrl: (url: string) => void;
  refreshDownloadedModels: () => Promise<void>;
  downloadSelectedModel: () => Promise<void>;
  pauseDownload: () => Promise<void>;
  resumeDownload: () => Promise<void>;
  cancelDownload: () => Promise<void>;
  loadSelectedModel: () => Promise<void>;
  cancelLoad: () => Promise<void>;
  unloadModel: () => Promise<void>;
  reloadLoadedModel: () => Promise<void>;
  releaseForBackground: () => Promise<void>;
  restoreAfterForeground: () => Promise<void>;
  clearError: () => void;
}

const EMPTY_PROGRESS: DownloadProgress = {
  writtenBytes: 0,
  totalBytes: 0,
  fraction: 0,
};

function getSelectedModel(modelId: string): ModelDefinition {
  return findModelById(modelId) ?? DEFAULT_MODEL;
}

function isDownloadingPhase(phase: ModelPhase): boolean {
  return phase === 'downloading' || phase === 'verifying';
}

function isDownloadBusyPhase(phase: ModelPhase): boolean {
  return isDownloadingPhase(phase) || phase === 'paused';
}

type ModelStoreSet = (
  partial: Partial<ModelState> | ((state: ModelState) => Partial<ModelState>),
) => void;

type ModelStoreGet = () => ModelState;

/**
 * 手动加载与回前台自动恢复共用的加载路径。
 * 通过 loadController 校验防止过期的异步结果写入 store。
 */
async function loadModelById(
  set: ModelStoreSet,
  get: ModelStoreGet,
  model: ModelDefinition,
  source: 'manual' | 'restore',
): Promise<void> {
  const controller = new AbortController();
  const inference = useSettingsStore.getState().inference;
  set({
    phase: 'loading',
    error: null,
    notice: source === 'restore' ? '回到前台，正在自动重新加载端侧模型…' : null,
    loadController: controller,
  });
  try {
    const loaded = await loadModel(model, controller.signal, {
      nCtx: inference.nCtx,
      kvCacheQuantized: inference.kvCacheQuantized,
    });
    if (get().loadController !== controller) {
      return;
    }
    set({
      phase: 'loaded',
      loadedModelId: loaded.definition.id,
      loadedMeta: {
        nCtx: loaded.nCtx,
        kvCacheQuantized: loaded.kvCacheQuantized,
        loadDurationMs: loaded.loadDurationMs,
        ...(loaded.modelFileSizeBytes !== undefined
          ? { modelFileSizeBytes: loaded.modelFileSizeBytes }
          : {}),
      },
      autoRestoreModelId: null,
      notice:
        source === 'restore'
          ? '已回到前台，端侧模型已自动恢复加载。'
          : '模型已加载，可以到对话页开始对话。',
    });
  } catch (error) {
    if (get().loadController !== controller) {
      return;
    }
    const modelStillDownloaded = get().downloadedModelIds.includes(model.id);
    if (source === 'restore') {
      const canceled = isCanceledError(error);
      set({
        phase: modelStillDownloaded ? 'downloaded' : 'idle',
        loadedModelId: null,
        loadedMeta: null,
        error: canceled ? null : getErrorMessage(error),
        notice: canceled
          ? '已取消自动恢复加载，可到模型页手动加载。'
          : '自动重新加载失败，可到模型页手动重试加载。',
      });
      return;
    }
    set({
      phase: modelStillDownloaded ? 'downloaded' : 'idle',
      loadedModelId: null,
      loadedMeta: null,
      error: getErrorMessage(error),
      ...(isCanceledError(error) ? { notice: '加载已取消。' } : {}),
    });
  } finally {
    if (get().loadController === controller) {
      set({ loadController: null });
    }
  }
}

export const useModelStore = create<ModelState>((set, get) => ({
  selectedModelId: DEFAULT_MODEL.id,
  downloadUrl: DEFAULT_MODEL.defaultDownloadUrl,
  phase: 'idle',
  progress: EMPTY_PROGRESS,
  downloadedModelIds: [],
  loadedModelId: null,
  loadedMeta: null,
  autoRestoreModelId: null,
  error: null,
  notice: null,
  downloadController: null,
  loadController: null,

  selectModel: (modelId) => {
    const { phase, loadedModelId } = get();
    if (
      isDownloadBusyPhase(phase) ||
      phase === 'loading' ||
      phase === 'releasing' ||
      loadedModelId !== null
    ) {
      return;
    }
    const model = getSelectedModel(modelId);
    set({
      selectedModelId: model.id,
      downloadUrl: model.defaultDownloadUrl,
      phase: 'idle',
      progress: EMPTY_PROGRESS,
      autoRestoreModelId: null,
      error: null,
      notice: null,
    });
    void get().refreshDownloadedModels();
  },

  updateDownloadUrl: (url) => set({ downloadUrl: url }),

  refreshDownloadedModels: async () => {
    const { selectedModelId, phase, loadedModelId } = get();
    if (
      isDownloadBusyPhase(phase) ||
      phase === 'loading' ||
      phase === 'releasing' ||
      phase === 'checking'
    ) {
      return;
    }
    const isLoaded = loadedModelId !== null;
    if (!isLoaded) {
      set({ phase: 'checking', error: null });
    }
    try {
      const downloadedIds: string[] = [];
      let pausedProgress: DownloadProgress | null = null;
      for (const model of MODEL_CATALOG) {
        if (await getDownloadedModelUri(model)) {
          downloadedIds.push(model.id);
        } else if (model.id === selectedModelId) {
          pausedProgress = await getPausedDownloadProgress(model);
        }
      }
      const current = get();
      if (
        current.selectedModelId !== selectedModelId ||
        isDownloadBusyPhase(current.phase) ||
        current.phase === 'loading' ||
        current.phase === 'releasing'
      ) {
        return;
      }
      const isSelectedDownloaded = downloadedIds.includes(selectedModelId);
      const nextPhase: ModelPhase =
        loadedModelId === selectedModelId
          ? 'loaded'
          : isSelectedDownloaded
            ? 'downloaded'
            : pausedProgress
              ? 'paused'
              : 'idle';
      set({
        downloadedModelIds: [...new Set(downloadedIds)],
        progress: isSelectedDownloaded ? current.progress : pausedProgress ?? EMPTY_PROGRESS,
        phase: nextPhase,
        notice:
          nextPhase === 'paused'
            ? '检测到未完成的下载进度，点击「继续下载」可从断点恢复。'
            : current.notice,
      });
    } catch (error) {
      const current = get();
      if (
        current.selectedModelId !== selectedModelId ||
        isDownloadBusyPhase(current.phase) ||
        current.phase === 'loading' ||
        current.phase === 'releasing'
      ) {
        return;
      }
      set({ phase: 'idle', error: getErrorMessage(error) });
    }
  },

  downloadSelectedModel: async () => {
    const state = get();
    if (
      state.phase === 'downloading' ||
      state.phase === 'verifying' ||
      state.phase === 'loading' ||
      state.phase === 'releasing'
    ) {
      return;
    }
    const model = getSelectedModel(state.selectedModelId);
    const isResuming = state.phase === 'paused';
    const controller = new AbortController();
    set({
      phase: 'downloading',
      progress: isResuming ? state.progress : EMPTY_PROGRESS,
      error: null,
      notice: isResuming ? '正在从断点继续下载…' : null,
      downloadController: controller,
    });
    try {
      const result = await downloadModel(model, state.downloadUrl, controller.signal, {
        onProgress: (progress) => {
          if (!controller.signal.aborted && get().downloadController === controller) {
            set({ progress });
          }
        },
        onStage: (stage: DownloadStage) => {
          if (!controller.signal.aborted && get().downloadController === controller) {
            set({ phase: stage === 'verifying' ? 'verifying' : 'downloading' });
          }
        },
      });
      if (get().downloadController !== controller) {
        return;
      }
      if (result.status === 'paused') {
        set({
          phase: 'paused',
          notice: '下载已暂停，已下载进度已保留，可点击继续下载。',
        });
        return;
      }
      set((current) => ({
        phase: 'downloaded',
        progress: {
          writtenBytes: current.progress.writtenBytes,
          totalBytes: current.progress.totalBytes,
          fraction: 1,
        },
        downloadedModelIds: [...new Set([...current.downloadedModelIds, model.id])],
        notice: `模型 v${model.version} 下载完成，文件大小与 SHA-256 校验通过。`,
      }));
    } catch (error) {
      if (!isCanceledError(error)) {
        set({
          error: getErrorMessage(error),
          phase: 'idle',
          progress: EMPTY_PROGRESS,
        });
      } else {
        set({
          phase: 'idle',
          progress: EMPTY_PROGRESS,
          notice: '下载已取消，临时文件与恢复记录已清理。',
        });
      }
    } finally {
      if (get().downloadController === controller) {
        set({ downloadController: null });
      }
    }
  },

  pauseDownload: async () => {
    if (get().phase !== 'downloading') {
      return;
    }
    try {
      await pauseActiveDownload();
      if (get().phase === 'downloading' || get().phase === 'verifying') {
        set({
          phase: 'paused',
          notice: '下载已暂停，已下载进度已保留，可点击继续下载。',
        });
      }
    } catch (error) {
      set({ error: getErrorMessage(error) });
    }
  },

  resumeDownload: async () => {
    if (get().phase !== 'paused') {
      return;
    }
    await get().downloadSelectedModel();
  },

  cancelDownload: async () => {
    const state = get();
    const model = getSelectedModel(state.selectedModelId);
    if (state.downloadController) {
      state.downloadController.abort();
      return;
    }
    await cancelActiveDownload(model).catch(() => undefined);
    if (get().phase === 'paused') {
      set({
        phase: 'idle',
        progress: EMPTY_PROGRESS,
        notice: '下载已取消，临时文件与恢复记录已清理。',
      });
    }
  },

  loadSelectedModel: async () => {
    const state = get();
    if (
      state.phase === 'loading' ||
      state.phase === 'releasing' ||
      isDownloadBusyPhase(state.phase)
    ) {
      return;
    }
    const model = getSelectedModel(state.selectedModelId);
    await loadModelById(set, get, model, 'manual');
  },

  cancelLoad: async () => {
    get().loadController?.abort();
  },

  unloadModel: async () => {
    if (get().phase === 'releasing') {
      return;
    }
    // 手动释放后不进入自动恢复流程。
    set({ phase: 'releasing', autoRestoreModelId: null, error: null, notice: null });
    try {
      await releaseModel();
      set({
        phase: 'downloaded',
        loadedModelId: null,
        loadedMeta: null,
        autoRestoreModelId: null,
        notice: '模型上下文已释放，原生内存回收由 llama.rn 执行。',
      });
    } catch (error) {
      const stillLoaded = getLoadedModel()?.definition.id === get().selectedModelId;
      set({
        error: getErrorMessage(error),
        phase: stillLoaded ? 'loaded' : 'downloaded',
        loadedModelId: stillLoaded ? get().loadedModelId : null,
        loadedMeta: stillLoaded ? get().loadedMeta : null,
      });
    }
  },

  reloadLoadedModel: async () => {
    const state = get();
    if (
      state.phase !== 'loaded' ||
      state.loadedModelId === null ||
      state.loadController !== null
    ) {
      return;
    }
    const resident = getLoadedModel();
    const model = resident?.definition ?? findModelById(state.loadedModelId);
    if (!model) {
      set({ error: '未找到当前已加载的模型，请到模型页重新加载。' });
      return;
    }
    set({ phase: 'releasing', autoRestoreModelId: null, error: null, notice: null });
    try {
      await releaseModel();
    } catch (error) {
      const stillResident = getLoadedModel();
      set({
        phase: stillResident ? 'loaded' : 'downloaded',
        loadedModelId: stillResident ? (get().loadedModelId ?? model.id) : null,
        loadedMeta: stillResident ? get().loadedMeta : null,
        error: getErrorMessage(error),
      });
      return;
    }
    set({ phase: 'downloaded', loadedModelId: null, loadedMeta: null });
    await loadModelById(set, get, model, 'manual');
  },

  releaseForBackground: async () => {
    const state = get();
    // 释放进行中或处于加载/下载中间态时不硬打断，保持幂等。
    if (
      state.phase === 'releasing' ||
      state.phase === 'loading' ||
      isDownloadBusyPhase(state.phase)
    ) {
      return;
    }
    const resident = getLoadedModel();
    const targetId = state.loadedModelId ?? resident?.definition.id ?? null;
    const isResident =
      (state.phase === 'loaded' && state.loadedModelId !== null) || resident !== null;
    if (!isResident || targetId === null) {
      return;
    }
    set({
      autoRestoreModelId: targetId,
      phase: 'releasing',
      error: null,
      notice: null,
    });
    try {
      await releaseModel();
      set({
        phase: 'downloaded',
        loadedModelId: null,
        loadedMeta: null,
        notice: 'App 进入后台，端侧模型已自动释放；回到前台后将自动重新加载。',
      });
    } catch (error) {
      const stillResident = getLoadedModel();
      if (stillResident) {
        // 释放失败但上下文仍在内存：恢复已加载状态，无需前台再恢复。
        set({
          phase: 'loaded',
          loadedModelId: stillResident.definition.id,
          autoRestoreModelId: null,
          error: getErrorMessage(error),
        });
      } else {
        set({
          phase: 'downloaded',
          loadedModelId: null,
          loadedMeta: null,
          error: getErrorMessage(error),
        });
      }
    }
  },

  restoreAfterForeground: async () => {
    const state = get();
    const modelId = state.autoRestoreModelId;
    if (!modelId) {
      return;
    }
    if (
      state.phase === 'loading' ||
      state.phase === 'releasing' ||
      isDownloadBusyPhase(state.phase) ||
      state.loadController !== null
    ) {
      return;
    }
    if (getLoadedModel()) {
      set({ autoRestoreModelId: null });
      return;
    }
    set({ autoRestoreModelId: null });
    const model = findModelById(modelId);
    if (!model) {
      set({ notice: '未找到可自动恢复的模型，请到模型页重新加载。' });
      return;
    }
    await loadModelById(set, get, model, 'restore');
  },

  clearError: () => set({ error: null }),
}));
