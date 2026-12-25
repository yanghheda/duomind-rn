/**
 * 推理参数持久化：KV Cache q8_0 开关、n_ctx 与 temperature 写入应用文档目录
 * `settings/inference.json`，不包含任何敏感信息。非法或损坏数据回落默认值，不崩溃。
 */

import * as FileSystem from 'expo-file-system/legacy';

import type { InferenceSettings } from '../engines/types';
import { AppError, toAppError } from '../utils/errors';

export const N_CTX_OPTIONS = [2048, 4096, 8192] as const;
export const TEMPERATURE_OPTIONS = [0.2, 0.5, 0.7, 1.0] as const;

export const DEFAULT_INFERENCE_SETTINGS: InferenceSettings = {
  kvCacheQuantized: true,
  nCtx: 4096,
  temperature: 0.7,
};

const SETTINGS_DIRECTORY_NAME = 'settings';
const SETTINGS_FILE_NAME = 'inference.json';

export function isValidNCtx(value: unknown): value is number {
  return typeof value === 'number' && (N_CTX_OPTIONS as readonly number[]).includes(value);
}

export function isValidTemperature(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (TEMPERATURE_OPTIONS as readonly number[]).includes(value)
  );
}

export function isInferenceSettings(value: unknown): value is InferenceSettings {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.kvCacheQuantized === 'boolean' &&
    isValidNCtx(record.nCtx) &&
    isValidTemperature(record.temperature)
  );
}

export function normalizeInferenceSettings(value: unknown): InferenceSettings {
  if (typeof value !== 'object' || value === null) {
    return { ...DEFAULT_INFERENCE_SETTINGS };
  }
  const record = value as Record<string, unknown>;
  return {
    kvCacheQuantized:
      typeof record.kvCacheQuantized === 'boolean'
        ? record.kvCacheQuantized
        : DEFAULT_INFERENCE_SETTINGS.kvCacheQuantized,
    nCtx: isValidNCtx(record.nCtx) ? record.nCtx : DEFAULT_INFERENCE_SETTINGS.nCtx,
    temperature: isValidTemperature(record.temperature)
      ? record.temperature
      : DEFAULT_INFERENCE_SETTINGS.temperature,
  };
}

function settingsDirectory(): string {
  if (!FileSystem.documentDirectory) {
    throw new AppError('unknown', '无法访问应用文档目录，推理参数无法持久化。');
  }
  return `${FileSystem.documentDirectory}${SETTINGS_DIRECTORY_NAME}/`;
}

function settingsFileUri(): string {
  return `${settingsDirectory()}${SETTINGS_FILE_NAME}`;
}

export async function loadStoredInferenceSettings(): Promise<InferenceSettings> {
  const uri = settingsFileUri();
  let info: FileSystem.FileInfo;
  try {
    info = await FileSystem.getInfoAsync(uri);
  } catch (error) {
    throw toAppError(error, 'unknown', '读取推理参数失败，已使用默认值。');
  }
  if (!info.exists || info.isDirectory) {
    return { ...DEFAULT_INFERENCE_SETTINGS };
  }
  try {
    const raw = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const parsed: unknown = JSON.parse(raw);
    if (!isInferenceSettings(parsed)) {
      console.warn('[duomind] inference settings invalid, falling back to defaults');
    }
    return normalizeInferenceSettings(parsed);
  } catch {
    console.warn('[duomind] inference settings parse failed, falling back to defaults');
    return { ...DEFAULT_INFERENCE_SETTINGS };
  }
}

export async function persistInferenceSettings(settings: InferenceSettings): Promise<void> {
  try {
    const directory = settingsDirectory();
    const dirInfo = await FileSystem.getInfoAsync(directory);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    }
    await FileSystem.writeAsStringAsync(settingsFileUri(), JSON.stringify(settings), {
      encoding: FileSystem.EncodingType.UTF8,
    });
  } catch (error) {
    throw toAppError(error, 'unknown', '保存推理参数失败，请检查存储空间后重试。');
  }
}
