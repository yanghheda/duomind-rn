/**
 * 本地原生内存模块的 JS 入口：仅暴露进程内存字节数读取。
 * 原生模块未链接或调用失败时返回 null，由上层决定是否展示未采集，不做估算。
 */

import { requireNativeModule } from 'expo-modules-core';

interface DuoMindMemoryNativeModule {
  getProcessMemoryBytesAsync(): Promise<number | null>;
}

let nativeModule: DuoMindMemoryNativeModule | null | undefined;

function getNativeModule(): DuoMindMemoryNativeModule | null {
  if (nativeModule === undefined) {
    try {
      nativeModule = requireNativeModule<DuoMindMemoryNativeModule>('DuoMindMemory');
    } catch {
      nativeModule = null;
    }
  }
  return nativeModule;
}

export async function getProcessMemoryBytesAsync(): Promise<number | null> {
  const module = getNativeModule();
  if (!module) {
    return null;
  }
  try {
    const bytes = await module.getProcessMemoryBytesAsync();
    return typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : null;
  } catch {
    return null;
  }
}
