/**
 * 模型层：集中管理 GGUF 版本目录下载（.part 临时文件 + SHA-256 校验）、暂停/恢复、
 * 本地路径、唯一 LlamaContext 与释放。
 * 这是仅允许直接接触 llama.rn 的两个文件之一；不 import React 组件。
 */

import { initLlama, type LlamaContext } from 'llama.rn';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

import { AppError, getErrorMessage, toAppError } from '../utils/errors';
import type { ModelDefinition } from './modelCatalog';

const N_GPU_LAYERS = 99;

/** 首次下载 + 校验失败后自动重下一次。 */
const MAX_CHECKSUM_ATTEMPTS = 2;

/** 推理参数实验：加载端侧上下文时生效的 n_ctx 与 KV Cache 量化开关。 */
export interface ModelLoadParams {
  nCtx: number;
  kvCacheQuantized: boolean;
}

function buildLoadParams(params: ModelLoadParams) {
  const kvCacheType = params.kvCacheQuantized ? ('q8_0' as const) : ('f16' as const);
  return {
    n_gpu_layers: N_GPU_LAYERS,
    n_ctx: params.nCtx,
    cache_type_k: kvCacheType,
    cache_type_v: kvCacheType,
  };
}

export interface DownloadProgress {
  writtenBytes: number;
  totalBytes: number;
  fraction: number;
}

/** 下载阶段：下载中 / 校验中，供 store 展示不同状态。 */
export type DownloadStage = 'downloading' | 'verifying';

export interface DownloadCallbacks {
  onProgress: (progress: DownloadProgress) => void;
  onStage?: (stage: DownloadStage) => void;
}

export type DownloadResult =
  | { status: 'completed'; uri: string }
  | { status: 'paused' };

export interface LoadedModel {
  definition: ModelDefinition;
  localUri: string;
  /** initLlama 实测加载耗时（毫秒），用于基准看板展示。 */
  loadDurationMs: number;
  nCtx: number;
  kvCacheQuantized: boolean;
  /** llama.rn context 报告的模型字节数（有效正数时提供），非估算。 */
  modelFileSizeBytes?: number;
}

type DownloadIntent = 'none' | 'pause' | 'cancel';

interface ActiveDownload {
  url: string;
  partUri: string;
  resumeUri: string;
  task: FileSystem.DownloadResumable | null;
  intent: DownloadIntent;
  writtenBytes: number;
}

/** 持久化到 `<版本目录>/<fileName>.resume.json` 的恢复记录。 */
interface PersistedResumeState {
  url: string;
  fileUri: string;
  resumeData: string;
  writtenBytes: number;
}

type VerificationResult = { ok: true } | { ok: false; reason: string };

let context: LlamaContext | null = null;
let loadedModel: LoadedModel | null = null;
let activeDownload: ActiveDownload | null = null;
let activeGeneration: Promise<void> | null = null;
let operationLocked = false;

function ensureDocumentDirectory(): string {
  if (!FileSystem.documentDirectory) {
    throw new AppError('download_failed', '无法访问应用文档目录。');
  }
  return FileSystem.documentDirectory;
}

function modelDirectory(model: ModelDefinition): string {
  return `${ensureDocumentDirectory()}models/${model.id}/${model.version}/`;
}

function modelFileUri(model: ModelDefinition): string {
  return `${modelDirectory(model)}${model.fileName}`;
}

function temporaryFileUri(model: ModelDefinition): string {
  return `${modelFileUri(model)}.part`;
}

function resumeStateUri(model: ModelDefinition): string {
  return `${modelFileUri(model)}.resume.json`;
}

function throwIfDownloadAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new AppError('canceled', '下载已取消。');
  }
}

async function ensureModelDirectory(model: ModelDefinition): Promise<void> {
  const directory = modelDirectory(model);
  const info = await FileSystem.getInfoAsync(directory);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  }
}

async function removeIfExists(uri: string): Promise<void> {
  const info = await FileSystem.getInfoAsync(uri);
  if (info.exists) {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

async function removeDownloadArtifacts(partUri: string, resumeUri: string): Promise<void> {
  await Promise.all([
    removeIfExists(partUri).catch(() => undefined),
    removeIfExists(resumeUri).catch(() => undefined),
  ]);
}

async function readResumeState(uri: string): Promise<PersistedResumeState | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory) {
      return null;
    }
    const raw = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const { url, fileUri, resumeData, writtenBytes } = record;
    if (
      typeof url !== 'string' ||
      typeof fileUri !== 'string' ||
      typeof resumeData !== 'string' ||
      resumeData.length === 0
    ) {
      return null;
    }
    return {
      url,
      fileUri,
      resumeData,
      writtenBytes: typeof writtenBytes === 'number' && writtenBytes >= 0 ? writtenBytes : 0,
    };
  } catch {
    return null;
  }
}

async function writeResumeState(uri: string, state: PersistedResumeState): Promise<void> {
  await FileSystem.writeAsStringAsync(uri, JSON.stringify(state), {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

/**
 * iOS 的 NSURLSession resumeData（base64）自带临时文件引用，暂停时目标 `.part`
 * 可能尚未落盘；Android 的 resumeData 只是已下载字节数，必须依赖 `.part` 续传。
 */
function canResumeWithoutPartFile(): boolean {
  return Platform.OS === 'ios';
}

/**
 * 查询某个模型是否留有可继续的暂停下载记录。返回 null 表示没有或已损坏。
 */
export async function getPausedDownloadProgress(
  model: ModelDefinition,
): Promise<DownloadProgress | null> {
  const state = await readResumeState(resumeStateUri(model));
  if (!state) {
    return null;
  }
  const partInfo = await FileSystem.getInfoAsync(temporaryFileUri(model));
  const partExists = partInfo.exists && !partInfo.isDirectory;
  if (!partExists && !canResumeWithoutPartFile()) {
    return null;
  }
  const writtenBytes = partExists ? partInfo.size : state.writtenBytes;
  const totalBytes = model.sizeBytes;
  return {
    writtenBytes,
    totalBytes,
    fraction: totalBytes > 0 ? Math.min(1, writtenBytes / totalBytes) : 0,
  };
}

export async function getDownloadedModelUri(
  model: ModelDefinition,
): Promise<string | null> {
  // 只认当前版本目录下的最终文件；S1 旧路径 models/<id>/<fileName> 不再视为已下载。
  const uri = modelFileUri(model);
  const info = await FileSystem.getInfoAsync(uri);
  return info.exists && !info.isDirectory && info.size > 0 ? uri : null;
}

async function verifyDownloadedFile(
  model: ModelDefinition,
  partUri: string,
): Promise<VerificationResult> {
  const info = await FileSystem.getInfoAsync(partUri);
  if (!info.exists || info.isDirectory || info.size <= 0) {
    return { ok: false, reason: '文件为空' };
  }
  if (info.size !== model.sizeBytes) {
    return {
      ok: false,
      reason: `文件大小不一致（实际 ${info.size} 字节，期望 ${model.sizeBytes} 字节）`,
    };
  }
  try {
    // expo-file-system 新 API：返回小写十六进制摘要。
    const digest = await new File(partUri).digest('SHA-256');
    if (digest.toLowerCase() !== model.sha256.toLowerCase()) {
      return { ok: false, reason: 'SHA-256 摘要不一致' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: getErrorMessage(error) };
  }
}

// 通过函数读取意图，避免 TS 控制流分析把跨 await 的可变状态误判为已收窄。
function readIntent(download: ActiveDownload): DownloadIntent {
  return download.intent;
}

function requestCancel(download: ActiveDownload): void {
  download.intent = 'cancel';
  const task = download.task;
  if (task) {
    void task.cancelAsync().catch(() => undefined);
  }
}

export async function downloadModel(
  model: ModelDefinition,
  url: string,
  signal: AbortSignal,
  callbacks: DownloadCallbacks,
): Promise<DownloadResult> {
  if (activeDownload) {
    throw new AppError('busy', '已有模型正在下载，请先等待或取消当前下载。');
  }
  if (signal.aborted) {
    throw new AppError('canceled', '下载已取消。');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new AppError('invalid_url', '模型下载地址无效，请检查后重试。');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new AppError('invalid_url', '模型地址仅支持 HTTP 或 HTTPS。');
  }
  if (!parsedUrl.pathname.toLowerCase().endsWith('.gguf')) {
    throw new AppError('invalid_url', '下载地址必须直接指向 .gguf 文件（可带查询参数）。');
  }

  const existingUri = await getDownloadedModelUri(model);
  throwIfDownloadAborted(signal);
  if (existingUri) {
    return { status: 'completed', uri: existingUri };
  }

  await ensureModelDirectory(model);
  throwIfDownloadAborted(signal);
  const targetUri = modelFileUri(model);
  const partUri = temporaryFileUri(model);
  const resumeUri = resumeStateUri(model);

  const download: ActiveDownload = {
    url: parsedUrl.toString(),
    partUri,
    resumeUri,
    task: null,
    intent: 'none',
    writtenBytes: 0,
  };
  activeDownload = download;

  const onAbort = () => {
    requestCancel(download);
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    for (let attempt = 1; attempt <= MAX_CHECKSUM_ATTEMPTS; attempt += 1) {
      throwIfDownloadAborted(signal);
      if (readIntent(download) === 'cancel') {
        throw new AppError('canceled', '下载已取消。');
      }
      callbacks.onStage?.('downloading');

      const resumeState = await readResumeState(resumeUri);
      const partInfo = await FileSystem.getInfoAsync(partUri);
      const partExists = partInfo.exists && !partInfo.isDirectory;
      const canResume =
        resumeState !== null &&
        resumeState.url === parsedUrl.toString() &&
        resumeState.fileUri === partUri &&
        (partExists || canResumeWithoutPartFile());

      let resumeData: string | undefined;
      if (canResume && resumeState) {
        resumeData = resumeState.resumeData;
        download.writtenBytes = resumeState.writtenBytes;
      } else {
        // 地址不匹配或残留不完整，清理后从头下载。
        await removeDownloadArtifacts(partUri, resumeUri);
        download.writtenBytes = 0;
      }
      throwIfDownloadAborted(signal);
      if (readIntent(download) === 'cancel') {
        throw new AppError('canceled', '下载已取消。');
      }

      const task = FileSystem.createDownloadResumable(
        parsedUrl.toString(),
        partUri,
        // iOS 默认 background session 依赖 nsurlsessiond，模拟器中不可用会直接报 NSURLErrorDomain -1；
        // 前台 session 在模拟器/真机均可工作。Android 忽略该参数。
        { sessionType: FileSystem.FileSystemSessionType.FOREGROUND },
        (progress) => {
          const totalBytes =
            progress.totalBytesExpectedToWrite > 0
              ? progress.totalBytesExpectedToWrite
              : model.sizeBytes;
          download.writtenBytes = progress.totalBytesWritten;
          callbacks.onProgress({
            writtenBytes: progress.totalBytesWritten,
            totalBytes,
            fraction: totalBytes > 0 ? Math.min(1, progress.totalBytesWritten / totalBytes) : 0,
          });
        },
        resumeData,
      );
      download.task = task;
      download.intent = 'none';

      const result = await task.downloadAsync();
      download.task = null;

      if (!result) {
        if (readIntent(download) === 'pause') {
          return { status: 'paused' };
        }
        if (readIntent(download) === 'cancel' || signal.aborted) {
          throw new AppError('canceled', '下载已取消，已清理未完成的临时文件。');
        }
        throw new AppError('download_failed', '下载未返回结果，请检查网络后重试。');
      }
      if (readIntent(download) === 'cancel' || signal.aborted) {
        throw new AppError('canceled', '下载已取消，已清理未完成的临时文件。');
      }
      if (result.status < 200 || result.status >= 300) {
        throw new AppError(
          'download_failed',
          `下载失败：服务器返回 HTTP ${result.status}。请确认地址指向 GGUF 文件。`,
        );
      }

      callbacks.onStage?.('verifying');
      const verification = await verifyDownloadedFile(model, partUri);
      if (readIntent(download) === 'cancel' || signal.aborted) {
        throw new AppError('canceled', '下载已取消，已清理未完成的临时文件。');
      }
      if (!verification.ok) {
        // 校验失败：删除损坏文件，自动从头重下一次。
        await removeDownloadArtifacts(partUri, resumeUri);
        if (attempt < MAX_CHECKSUM_ATTEMPTS) {
          continue;
        }
        throw new AppError(
          'checksum_failed',
          `模型文件校验失败（${verification.reason}），已自动重新下载一次仍未通过，请检查下载地址或网络后重试。`,
        );
      }

      await removeIfExists(resumeUri);
      await removeIfExists(targetUri);
      await FileSystem.moveAsync({ from: partUri, to: targetUri });
      return { status: 'completed', uri: targetUri };
    }
    throw new AppError('checksum_failed', '模型文件校验失败，请重试。');
  } catch (error) {
    if (readIntent(download) !== 'pause') {
      await removeDownloadArtifacts(partUri, resumeUri);
    }
    if (readIntent(download) === 'cancel' || signal.aborted) {
      throw new AppError('canceled', '下载已取消，已清理未完成的临时文件。');
    }
    throw toAppError(error, 'download_failed', '模型下载失败，请检查网络或镜像地址。');
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (activeDownload === download) {
      activeDownload = null;
    }
  }
}

/**
 * 暂停当前下载：调用原生 pauseAsync 并把 savable 结果写入 `.resume.json`。
 * 之后再次调用 `downloadModel` 且 url 匹配时会自动使用 resumeData 从断点继续。
 */
export async function pauseActiveDownload(): Promise<void> {
  const active = activeDownload;
  if (!active || !active.task) {
    throw new AppError('busy', '当前没有可暂停的下载任务。');
  }
  const task = active.task;
  active.intent = 'pause';
  try {
    const savable = await task.pauseAsync();
    await writeResumeState(active.resumeUri, {
      url: active.url,
      fileUri: active.partUri,
      resumeData: savable.resumeData ?? '',
      writtenBytes: active.writtenBytes,
    });
  } catch (error) {
    if (activeDownload === active && active.intent === 'pause') {
      active.intent = 'none';
    }
    throw toAppError(error, 'download_failed', '暂停下载失败，请稍后重试。');
  }
}

/**
 * 取消当前下载并清理 `.part` / `.resume.json`。
 * 有活动任务时由 `downloadModel` 的取消路径统一清理；暂停态或重启后则按模型路径直接清理。
 */
export async function cancelActiveDownload(model?: ModelDefinition): Promise<void> {
  const active = activeDownload;
  if (active) {
    requestCancel(active);
    return;
  }
  if (model) {
    await removeDownloadArtifacts(temporaryFileUri(model), resumeStateUri(model));
  }
}

export async function loadModel(
  model: ModelDefinition,
  signal: AbortSignal,
  params: ModelLoadParams,
): Promise<LoadedModel> {
  if (operationLocked) {
    throw new AppError('busy', '模型正在加载或释放，请稍后重试。');
  }
  if (context) {
    throw new AppError('busy', '已有模型驻留内存，请先卸载后再切换模型。');
  }

  const localUri =
    (await getDownloadedModelUri(model)) ??
    (model.id === loadedModel?.definition.id ? loadedModel.localUri : null);
  if (!localUri) {
    throw new AppError('not_ready', '请先下载模型，再加载端侧推理上下文。');
  }
  if (signal.aborted) {
    throw new AppError('canceled', '模型加载已取消。');
  }

  operationLocked = true;
  let nextContext: LlamaContext | null = null;
  try {
    const loadStartedAt = Date.now();
    nextContext = await initLlama({ model: localUri, ...buildLoadParams(params) });
    const loadDurationMs = Date.now() - loadStartedAt;
    if (signal.aborted) {
      // 由下方 catch 统一 release，避免取消路径重复释放原生上下文。
      throw new AppError('canceled', '模型加载已取消，正在释放上下文。');
    }
    context = nextContext;
    const modelSize = nextContext.model.size;
    loadedModel = {
      definition: model,
      localUri,
      loadDurationMs,
      nCtx: params.nCtx,
      kvCacheQuantized: params.kvCacheQuantized,
      ...(typeof modelSize === 'number' && modelSize > 0 ? { modelFileSizeBytes: modelSize } : {}),
    };
    return loadedModel;
  } catch (error) {
    if (nextContext && !context) {
      await nextContext.release().catch(() => undefined);
    }
    if (signal.aborted) {
      throw new AppError('canceled', '模型加载已取消。');
    }
    throw toAppError(error, 'load_failed', '模型加载失败，请确认文件完整且设备内存充足。');
  } finally {
    operationLocked = false;
  }
}

/** 使用端侧本地分词器统计文本 token 数；上下文不可用或分词失败时返回 null，不做估算。 */
export async function countTextTokens(text: string): Promise<number | null> {
  if (text.length === 0) {
    return 0;
  }
  const currentContext = getContext();
  if (!currentContext) {
    return null;
  }
  try {
    const result = await currentContext.tokenize(text);
    return result.tokens.length;
  } catch {
    return null;
  }
}

export function getLoadedModel(): LoadedModel | null {
  // 加载/释放尚未结算时，不允许新推理复用旧状态。
  return operationLocked ? null : loadedModel;
}

export function getContext(): LlamaContext | null {
  return operationLocked ? null : context;
}

export function trackGeneration(generation: Promise<void>): void {
  activeGeneration = generation;
  const clear = () => {
    if (activeGeneration === generation) {
      activeGeneration = null;
    }
  };
  // 同时处理成功与失败，避免这里派生出未捕获的 Promise rejection。
  void generation.then(clear, clear);
}

export async function releaseModel(): Promise<void> {
  if (operationLocked) {
    throw new AppError('busy', '模型正在加载或释放，请稍后重试。');
  }
  const current = context;
  if (!current) {
    loadedModel = null;
    return;
  }

  operationLocked = true;
  try {
    await current.stopCompletion();
  } catch {
    // 没有进行中的推理时，部分原生版本可能拒绝停止；仍必须继续 release。
  }
  try {
    if (activeGeneration) {
      await activeGeneration.catch(() => undefined);
    }
    await current.release();
    if (context === current) {
      context = null;
      loadedModel = null;
    }
  } catch (error) {
    throw toAppError(error, 'release_failed', '模型释放失败，请重启 App 以回收原生内存。');
  } finally {
    operationLocked = false;
  }
}
