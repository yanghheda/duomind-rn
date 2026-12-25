/**
 * 基准指标模块：负责真实请求指标记录、聚合纯函数与持久化。
 * 只记录引擎实际返回的 InferenceMetrics 与真实生效参数，不估算、不编造；
 * 数据写入应用文档目录 benchmark/metrics.json，上层通过快照订阅。
 * 不 import React 组件、Zustand store 或 llama.rn。
 */

import * as Device from 'expo-device';
import * as FileSystem from 'expo-file-system/legacy';

import type { EngineId, InferenceMetrics, RouteReason } from '../engines/types';

export type BenchmarkRequestKind = 'chat' | 'summarize';
export type BenchmarkKvCacheType = 'q8_0' | 'f16';

export interface BenchmarkDeviceInfo {
  modelName: string;
  osName: string;
  osVersion: string;
  totalMemoryMb?: number;
}

export interface BenchmarkRecord {
  id: string;
  timestamp: number;
  kind: BenchmarkRequestKind;
  engine: EngineId;
  model: string;
  reason: RouteReason | null;
  /** 截断后的 prompt 预览（最多 40 字），不保存完整对话原文。 */
  promptPreview: string;
  /** 完整 prompt 的稳定哈希，用于同一 prompt 的参数对比分组。 */
  promptHash: string;
  ttftMs: number;
  totalMs: number;
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  memoryMb?: number;
  modelLoadMs?: number;
  modelFileSizeMb?: number;
  nCtx?: number;
  kvCacheType?: BenchmarkKvCacheType;
  temperature: number;
  maxTokens: number;
  device: BenchmarkDeviceInfo;
}

export interface LocalBenchmarkConfig {
  nCtx: number;
  kvCacheQuantized: boolean;
  modelLoadMs?: number;
  modelFileSizeBytes?: number;
}

export interface BenchmarkRecordInput {
  kind: BenchmarkRequestKind;
  metrics: InferenceMetrics;
  reason: RouteReason | null;
  promptText: string;
  temperature: number;
  maxTokens: number;
  memoryMb?: number;
  local?: LocalBenchmarkConfig;
}

export interface IntentParseFailEvent {
  timestamp: number;
  engine: EngineId;
  model: string;
  reason: string;
}

export interface BenchmarkStats {
  count: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  avgTokensPerSec: number | null;
  speedSamples: number;
  avgPromptTokens: number | null;
  avgCompletionTokens: number | null;
  tokenSamples: number;
  avgModelLoadMs: number | null;
  avgModelFileSizeMb: number | null;
  avgMemoryMb: number | null;
  memorySamples: number;
  firstTimestamp: number | null;
  lastTimestamp: number | null;
}

export interface LocalParamGroup {
  paramKey: string;
  label: string;
  model: string;
  nCtx: number | null;
  kvCacheType: BenchmarkKvCacheType | null;
  temperature: number;
  count: number;
  avgTokensPerSec: number | null;
  speedSamples: number;
  avgTtftMs: number | null;
  avgTotalMs: number | null;
  lastTimestamp: number;
}

export interface LocalPromptComparison {
  promptHash: string;
  promptPreview: string;
  lastTimestamp: number;
  hasMultipleParams: boolean;
  groups: LocalParamGroup[];
}

export interface BenchmarkSnapshot {
  records: readonly BenchmarkRecord[];
  intentParseFails: readonly IntentParseFailEvent[];
  hydrated: boolean;
  loading: boolean;
  error: string | null;
}

const MAX_RECORDS = 500;
const MAX_EVENTS = 200;
const PROMPT_PREVIEW_MAX_LENGTH = 40;
const BYTES_PER_MB = 1024 * 1024;
const STORAGE_VERSION = 1;

let records: BenchmarkRecord[] = [];
let intentParseFails: IntentParseFailEvent[] = [];
let hydrated = false;
let loading = false;
let lastError: string | null = null;
let loadPromise: Promise<void> | null = null;
let persistQueue: Promise<void> = Promise.resolve();
let recordSequence = 0;
const listeners = new Set<() => void>();

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : '未知错误';
}

function emitSnapshot(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getBenchmarkSnapshot(): BenchmarkSnapshot {
  return {
    records: records.slice(),
    intentParseFails: intentParseFails.slice(),
    hydrated,
    loading,
    error: lastError,
  };
}

export function subscribeBenchmark(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDeviceInfo(): BenchmarkDeviceInfo {
  const totalMemory = Device.totalMemory;
  return {
    modelName: Device.modelName ?? Device.deviceName ?? '未知设备',
    osName: Device.osName ?? '未知系统',
    osVersion: Device.osVersion ?? '未知版本',
    ...(typeof totalMemory === 'number' && totalMemory > 0
      ? { totalMemoryMb: Math.round(totalMemory / BYTES_PER_MB) }
      : {}),
  };
}

function normalizePromptText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function buildPromptPreview(text: string): string {
  const normalized = normalizePromptText(text);
  if (normalized.length <= PROMPT_PREVIEW_MAX_LENGTH) {
    return normalized;
  }
  return `${normalized.slice(0, PROMPT_PREVIEW_MAX_LENGTH)}…`;
}

function hashPrompt(text: string): string {
  const normalized = normalizePromptText(text);
  let hash = 5381;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

function capList<T>(list: T[], max: number): T[] {
  return list.length > max ? list.slice(list.length - max) : list;
}

function metricsDirectory(): string | null {
  if (!FileSystem.documentDirectory) {
    return null;
  }
  return `${FileSystem.documentDirectory}benchmark/`;
}

function metricsFileUri(): string | null {
  const directory = metricsDirectory();
  return directory ? `${directory}metrics.json` : null;
}

function parseStoredDevice(value: unknown): BenchmarkDeviceInfo | null {
  if (!isRecordObject(value)) {
    return null;
  }
  if (typeof value.modelName !== 'string' || typeof value.osName !== 'string') {
    return null;
  }
  const osVersion = typeof value.osVersion === 'string' ? value.osVersion : '未知版本';
  const totalMemoryMb =
    isFiniteNumber(value.totalMemoryMb) && value.totalMemoryMb > 0
      ? value.totalMemoryMb
      : undefined;
  return {
    modelName: value.modelName,
    osName: value.osName,
    osVersion,
    ...(totalMemoryMb !== undefined ? { totalMemoryMb } : {}),
  };
}

function parseStoredRecord(value: unknown): BenchmarkRecord | null {
  if (!isRecordObject(value)) {
    return null;
  }
  const engine: EngineId | null =
    value.engine === 'local' || value.engine === 'cloud' ? value.engine : null;
  const kind: BenchmarkRequestKind | null =
    value.kind === 'chat' || value.kind === 'summarize' ? value.kind : null;
  const device = parseStoredDevice(value.device);
  if (
    engine === null ||
    kind === null ||
    device === null ||
    typeof value.id !== 'string' ||
    typeof value.model !== 'string' ||
    typeof value.promptPreview !== 'string' ||
    typeof value.promptHash !== 'string' ||
    !isFiniteNumber(value.timestamp) ||
    !isFiniteNumber(value.ttftMs) ||
    !isFiniteNumber(value.totalMs) ||
    !isFiniteNumber(value.tokensPerSec) ||
    !isFiniteNumber(value.promptTokens) ||
    !isFiniteNumber(value.completionTokens) ||
    !isFiniteNumber(value.temperature) ||
    !isFiniteNumber(value.maxTokens)
  ) {
    return null;
  }
  const reason =
    typeof value.reason === 'string' ? (value.reason as RouteReason) : null;
  const kvCacheType: BenchmarkKvCacheType | null =
    value.kvCacheType === 'q8_0' || value.kvCacheType === 'f16' ? value.kvCacheType : null;
  const memoryMb =
    isFiniteNumber(value.memoryMb) && value.memoryMb > 0 ? value.memoryMb : undefined;
  const modelLoadMs =
    isFiniteNumber(value.modelLoadMs) && value.modelLoadMs >= 0 ? value.modelLoadMs : undefined;
  const modelFileSizeMb =
    isFiniteNumber(value.modelFileSizeMb) && value.modelFileSizeMb > 0
      ? value.modelFileSizeMb
      : undefined;
  const nCtx = isFiniteNumber(value.nCtx) && value.nCtx > 0 ? value.nCtx : undefined;
  return {
    id: value.id,
    timestamp: value.timestamp,
    kind,
    engine,
    model: value.model,
    reason,
    promptPreview: value.promptPreview,
    promptHash: value.promptHash,
    ttftMs: value.ttftMs,
    totalMs: value.totalMs,
    tokensPerSec: value.tokensPerSec,
    promptTokens: value.promptTokens,
    completionTokens: value.completionTokens,
    temperature: value.temperature,
    maxTokens: value.maxTokens,
    device,
    ...(memoryMb !== undefined ? { memoryMb } : {}),
    ...(modelLoadMs !== undefined ? { modelLoadMs } : {}),
    ...(modelFileSizeMb !== undefined ? { modelFileSizeMb } : {}),
    ...(nCtx !== undefined ? { nCtx } : {}),
    ...(kvCacheType !== null ? { kvCacheType } : {}),
  };
}

function parseStoredEvent(value: unknown): IntentParseFailEvent | null {
  if (!isRecordObject(value)) {
    return null;
  }
  const engine: EngineId | null =
    value.engine === 'local' || value.engine === 'cloud' ? value.engine : null;
  if (
    engine === null ||
    !isFiniteNumber(value.timestamp) ||
    typeof value.model !== 'string' ||
    typeof value.reason !== 'string'
  ) {
    return null;
  }
  return {
    timestamp: value.timestamp,
    engine,
    model: value.model,
    reason: value.reason,
  };
}

async function writeSnapshot(): Promise<void> {
  const directory = metricsDirectory();
  const uri = metricsFileUri();
  if (!directory || !uri) {
    throw new Error('无法访问应用文档目录，基准数据无法持久化。');
  }
  const dirInfo = await FileSystem.getInfoAsync(directory);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  }
  await FileSystem.writeAsStringAsync(
    uri,
    JSON.stringify({
      version: STORAGE_VERSION,
      records,
      intentParseFails,
    }),
    { encoding: FileSystem.EncodingType.UTF8 },
  );
}

function queuePersist(): Promise<void> {
  persistQueue = persistQueue
    .then(async () => {
      if (!hydrated) {
        await loadBenchmarkData();
      }
      await writeSnapshot();
    })
    .catch((error) => {
      lastError = `基准数据写入失败：${errorMessage(error)}`;
      console.warn(`[duomind] benchmark persist failed: ${errorMessage(error)}`);
      emitSnapshot();
    });
  return persistQueue;
}

/** 启动加载持久化基准数据；单次加载，加载前内存中新增的记录会与文件内容合并。 */
export function loadBenchmarkData(): Promise<void> {
  if (hydrated) {
    return Promise.resolve();
  }
  if (loadPromise) {
    return loadPromise;
  }
  const task = (async () => {
    loading = true;
    emitSnapshot();
    try {
      const uri = metricsFileUri();
      let storedRecords: BenchmarkRecord[] = [];
      let storedEvents: IntentParseFailEvent[] = [];
      if (uri) {
        const info = await FileSystem.getInfoAsync(uri);
        if (info.exists && !info.isDirectory) {
          try {
            const raw = await FileSystem.readAsStringAsync(uri, {
              encoding: FileSystem.EncodingType.UTF8,
            });
            const parsed: unknown = JSON.parse(raw);
            if (isRecordObject(parsed)) {
              const rawRecords = Array.isArray(parsed.records) ? parsed.records : [];
              const rawEvents = Array.isArray(parsed.intentParseFails) ? parsed.intentParseFails : [];
              storedRecords = rawRecords
                .map(parseStoredRecord)
                .filter((item): item is BenchmarkRecord => item !== null);
              storedEvents = rawEvents
                .map(parseStoredEvent)
                .filter((item): item is IntentParseFailEvent => item !== null);
            }
          } catch (error) {
            lastError = `基准数据文件解析失败，已忽略损坏内容：${errorMessage(error)}`;
            console.warn(`[duomind] benchmark parse failed: ${errorMessage(error)}`);
          }
        }
      }
      const mergedById = new Map<string, BenchmarkRecord>();
      for (const item of [...storedRecords, ...records]) {
        mergedById.set(item.id, item);
      }
      records = capList(
        Array.from(mergedById.values()).sort((left, right) => left.timestamp - right.timestamp),
        MAX_RECORDS,
      );
      intentParseFails = capList(
        [...storedEvents, ...intentParseFails].sort(
          (left, right) => left.timestamp - right.timestamp,
        ),
        MAX_EVENTS,
      );
      hydrated = true;
    } catch (error) {
      lastError = `基准数据加载失败：${errorMessage(error)}`;
      console.warn(`[duomind] benchmark load failed: ${errorMessage(error)}`);
      hydrated = true;
    } finally {
      loading = false;
      loadPromise = null;
      emitSnapshot();
    }
  })();
  loadPromise = task;
  return task;
}

export async function clearBenchmarkData(): Promise<void> {
  await loadBenchmarkData();
  records = [];
  intentParseFails = [];
  lastError = null;
  emitSnapshot();
  await queuePersist();
}

export function recordBenchmark(input: BenchmarkRecordInput): BenchmarkRecord | null {
  try {
    const timestamp = Date.now();
    recordSequence += 1;
    const metrics = input.metrics;
    const local = metrics.engine === 'local' ? input.local : undefined;
    const memoryMbCandidate = input.memoryMb ?? metrics.memoryMb;
    const memoryMb =
      isFiniteNumber(memoryMbCandidate) && memoryMbCandidate > 0
        ? Math.round(memoryMbCandidate * 10) / 10
        : undefined;
    const modelLoadMs =
      local && isFiniteNumber(local.modelLoadMs) && local.modelLoadMs >= 0
        ? local.modelLoadMs
        : undefined;
    const modelFileSizeMb =
      local && isFiniteNumber(local.modelFileSizeBytes) && local.modelFileSizeBytes > 0
        ? Math.round((local.modelFileSizeBytes / BYTES_PER_MB) * 10) / 10
        : undefined;
    const record: BenchmarkRecord = {
      id: `bench-${timestamp}-${recordSequence}`,
      timestamp,
      kind: input.kind,
      engine: metrics.engine,
      model: metrics.model,
      reason: input.reason,
      promptPreview: buildPromptPreview(input.promptText),
      promptHash: hashPrompt(input.promptText),
      ttftMs: metrics.ttftMs,
      totalMs: metrics.totalMs,
      tokensPerSec: metrics.tokensPerSec,
      promptTokens: metrics.promptTokens,
      completionTokens: metrics.completionTokens,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      device: getDeviceInfo(),
      ...(memoryMb !== undefined ? { memoryMb } : {}),
      ...(local
        ? {
            nCtx: local.nCtx,
            kvCacheType: (local.kvCacheQuantized ? 'q8_0' : 'f16') as BenchmarkKvCacheType,
          }
        : {}),
      ...(modelLoadMs !== undefined ? { modelLoadMs } : {}),
      ...(modelFileSizeMb !== undefined ? { modelFileSizeMb } : {}),
    };
    records = capList([...records, record], MAX_RECORDS);
    emitSnapshot();
    void queuePersist();
    return record;
  } catch (error) {
    console.warn(`[duomind] record benchmark failed: ${errorMessage(error)}`);
    return null;
  }
}

export function recordIntentParseFail(input: {
  engine: EngineId;
  model: string;
  reason: string;
}): IntentParseFailEvent {
  const event: IntentParseFailEvent = {
    timestamp: Date.now(),
    engine: input.engine,
    model: input.model,
    reason: input.reason,
  };
  intentParseFails = capList([...intentParseFails, event], MAX_EVENTS);
  console.warn(
    `[duomind] intent_parse_fail engine=${event.engine} model=${event.model} reason=${event.reason}`,
  );
  emitSnapshot();
  void queuePersist();
  return event;
}

export function getIntentParseFailEvents(): readonly IntentParseFailEvent[] {
  return intentParseFails.slice();
}

export function getIntentParseFailCount(): number {
  return intentParseFails.length;
}

function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export interface BenchmarkFilter {
  engine?: EngineId;
  kind?: BenchmarkRequestKind;
}

export function summarizeRecords(
  all: readonly BenchmarkRecord[],
  filter: BenchmarkFilter = {},
): BenchmarkStats {
  const list = all.filter(
    (record) =>
      (filter.engine === undefined || record.engine === filter.engine) &&
      (filter.kind === undefined || record.kind === filter.kind),
  );
  if (list.length === 0) {
    return {
      count: 0,
      avgTtftMs: null,
      avgTotalMs: null,
      avgTokensPerSec: null,
      speedSamples: 0,
      avgPromptTokens: null,
      avgCompletionTokens: null,
      tokenSamples: 0,
      avgModelLoadMs: null,
      avgModelFileSizeMb: null,
      avgMemoryMb: null,
      memorySamples: 0,
      firstTimestamp: null,
      lastTimestamp: null,
    };
  }
  const speedValues = list
    .map((record) => record.tokensPerSec)
    .filter((value) => isFiniteNumber(value) && value > 0);
  const tokenValues = list.filter(
    (record) => record.promptTokens > 0 || record.completionTokens > 0,
  );
  const loadValues = list
    .map((record) => record.modelLoadMs)
    .filter((value): value is number => isFiniteNumber(value) && value >= 0);
  const fileSizeValues = list
    .map((record) => record.modelFileSizeMb)
    .filter((value): value is number => isFiniteNumber(value) && value > 0);
  const memoryValues = list
    .map((record) => record.memoryMb)
    .filter((value): value is number => isFiniteNumber(value) && value > 0);
  const timestamps = list.map((record) => record.timestamp);
  return {
    count: list.length,
    avgTtftMs: average(list.map((record) => record.ttftMs)),
    avgTotalMs: average(list.map((record) => record.totalMs)),
    avgTokensPerSec: average(speedValues),
    speedSamples: speedValues.length,
    avgPromptTokens:
      tokenValues.length > 0
        ? average(tokenValues.map((record) => record.promptTokens))
        : null,
    avgCompletionTokens:
      tokenValues.length > 0
        ? average(tokenValues.map((record) => record.completionTokens))
        : null,
    tokenSamples: tokenValues.length,
    avgModelLoadMs: average(loadValues),
    avgModelFileSizeMb: average(fileSizeValues),
    avgMemoryMb: average(memoryValues),
    memorySamples: memoryValues.length,
    firstTimestamp: Math.min(...timestamps),
    lastTimestamp: Math.max(...timestamps),
  };
}

function buildParamGroup(groupRecords: BenchmarkRecord[]): LocalParamGroup {
  const sorted = [...groupRecords].sort((left, right) => left.timestamp - right.timestamp);
  const latest = sorted[sorted.length - 1];
  const stats = summarizeRecords(sorted, { engine: 'local', kind: 'chat' });
  const paramKey = [
    latest.model,
    latest.nCtx ?? 'none',
    latest.kvCacheType ?? 'none',
    latest.temperature,
  ].join('|');
  return {
    paramKey,
    label: `${latest.model} · KV ${latest.kvCacheType ?? '未记录'} · n_ctx ${
      latest.nCtx ?? '—'
    } · temp ${latest.temperature.toFixed(1)}`,
    model: latest.model,
    nCtx: latest.nCtx ?? null,
    kvCacheType: latest.kvCacheType ?? null,
    temperature: latest.temperature,
    count: stats.count,
    avgTokensPerSec: stats.avgTokensPerSec,
    speedSamples: stats.speedSamples,
    avgTtftMs: stats.avgTtftMs,
    avgTotalMs: stats.avgTotalMs,
    lastTimestamp: latest.timestamp,
  };
}

/** 端侧对话记录按同一 prompt 分组，再按参数签名聚合真实指标，用于参数前后对比。 */
export function groupLocalComparisonsByPrompt(
  all: readonly BenchmarkRecord[],
): LocalPromptComparison[] {
  const localChats = all.filter(
    (record) => record.engine === 'local' && record.kind === 'chat',
  );
  const byPrompt = new Map<string, BenchmarkRecord[]>();
  for (const record of localChats) {
    const existing = byPrompt.get(record.promptHash);
    if (existing) {
      existing.push(record);
    } else {
      byPrompt.set(record.promptHash, [record]);
    }
  }
  const comparisons: LocalPromptComparison[] = [];
  for (const [promptHash, promptRecords] of byPrompt) {
    const byParams = new Map<string, BenchmarkRecord[]>();
    for (const record of promptRecords) {
      const key = [
        record.model,
        record.nCtx ?? 'none',
        record.kvCacheType ?? 'none',
        record.temperature,
      ].join('|');
      const existing = byParams.get(key);
      if (existing) {
        existing.push(record);
      } else {
        byParams.set(key, [record]);
      }
    }
    const groups = Array.from(byParams.values())
      .map(buildParamGroup)
      .sort((left, right) => right.lastTimestamp - left.lastTimestamp);
    const latest = [...promptRecords].sort((left, right) => right.timestamp - left.timestamp)[0];
    comparisons.push({
      promptHash,
      promptPreview: latest.promptPreview,
      lastTimestamp: latest.timestamp,
      hasMultipleParams: groups.length > 1,
      groups,
    });
  }
  return comparisons.sort((left, right) => right.lastTimestamp - left.lastTimestamp);
}
