/**
 * 云端配置持久化：API Key 写入系统安全存储（Keychain/Keystore），
 * 非敏感的 endpoint / model / engineMode 写入应用文档目录 JSON；不记录 Key 日志。
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

import type { CloudConfig } from '../engines/types';
import { AppError, toAppError } from '../utils/errors';

const API_KEY_SECURE_KEY = 'duomind.cloud.apiKey';
const SETTINGS_DIRECTORY_NAME = 'settings';
const SETTINGS_FILE_NAME = 'cloud.json';

export const BAILIAN_ENDPOINT =
  'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
export const DEFAULT_CLOUD_MODEL = 'qwen4-35b-a3b';

export type EngineMode = 'auto' | 'local' | 'cloud';

export interface CloudSettingsRecord {
  endpoint: string;
  model: string;
  engineMode: EngineMode;
}

export interface LoadedCloudSettings {
  cloudConfig: CloudConfig;
  /** 存储文件中只有非敏感字段，Key 仅来自安全存储。 */
  engineMode: EngineMode;
}

export const DEFAULT_CLOUD_SETTINGS: CloudSettingsRecord = {
  endpoint: BAILIAN_ENDPOINT,
  model: DEFAULT_CLOUD_MODEL,
  engineMode: 'auto',
};

function isEngineMode(value: unknown): value is EngineMode {
  return value === 'auto' || value === 'local' || value === 'cloud';
}

function settingsDirectory(): string {
  if (!FileSystem.documentDirectory) {
    throw new AppError('unknown', '无法访问应用文档目录，云端配置无法持久化。');
  }
  return `${FileSystem.documentDirectory}${SETTINGS_DIRECTORY_NAME}/`;
}

function settingsFileUri(): string {
  return `${settingsDirectory()}${SETTINGS_FILE_NAME}`;
}

async function readRecord(): Promise<CloudSettingsRecord> {
  const uri = settingsFileUri();
  let info: FileSystem.FileInfo;
  try {
    info = await FileSystem.getInfoAsync(uri);
  } catch (error) {
    throw toAppError(error, 'unknown', '读取云端配置失败，请稍后重试。');
  }
  if (!info.exists || info.isDirectory) {
    return { ...DEFAULT_CLOUD_SETTINGS };
  }
  try {
    const raw = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { ...DEFAULT_CLOUD_SETTINGS };
    }
    const record = parsed as Record<string, unknown>;
    return {
      endpoint:
        typeof record.endpoint === 'string' ? record.endpoint : DEFAULT_CLOUD_SETTINGS.endpoint,
      model: typeof record.model === 'string' ? record.model : DEFAULT_CLOUD_SETTINGS.model,
      engineMode: isEngineMode(record.engineMode)
        ? record.engineMode
        : DEFAULT_CLOUD_SETTINGS.engineMode,
    };
  } catch (error) {
    throw toAppError(error, 'unknown', '云端配置解析失败，已使用默认值。');
  }
}

async function writeRecord(record: CloudSettingsRecord): Promise<void> {
  try {
    const directory = settingsDirectory();
    const dirInfo = await FileSystem.getInfoAsync(directory);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    }
    await FileSystem.writeAsStringAsync(settingsFileUri(), JSON.stringify(record), {
      encoding: FileSystem.EncodingType.UTF8,
    });
  } catch (error) {
    throw toAppError(error, 'unknown', '保存云端配置失败，请检查存储空间后重试。');
  }
}

async function readApiKey(): Promise<string> {
  try {
    const value = await SecureStore.getItemAsync(API_KEY_SECURE_KEY);
    return value ?? '';
  } catch (error) {
    throw toAppError(error, 'unknown', '读取 API Key 失败，请检查系统安全存储是否可用。');
  }
}

/** 读取全部云端配置；非敏感字段与安全存储中的 Key 分别读取。 */
export async function loadStoredCloudSettings(): Promise<LoadedCloudSettings> {
  const record = await readRecord();
  const apiKey = await readApiKey();
  return {
    cloudConfig: {
      endpoint: record.endpoint,
      model: record.model,
      apiKey,
    },
    engineMode: record.engineMode,
  };
}

/** 仅持久化非敏感字段；API Key 走 saveStoredApiKey。 */
export async function persistCloudSettings(record: CloudSettingsRecord): Promise<void> {
  await writeRecord(record);
}

export async function saveStoredApiKey(apiKey: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(API_KEY_SECURE_KEY, apiKey);
  } catch (error) {
    throw toAppError(error, 'unknown', 'API Key 写入系统安全存储失败，请稍后重试。');
  }
}

export async function deleteStoredApiKey(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(API_KEY_SECURE_KEY);
  } catch (error) {
    throw toAppError(error, 'unknown', '清除 API Key 失败，请稍后重试。');
  }
}
