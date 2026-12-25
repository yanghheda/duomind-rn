/**
 * 进程内存服务：封装本地 Expo 模块 DuoMindMemory，端侧请求完成后读取真实进程内存。
 * iOS 取 resident_size（含 mmap 模型文件页），Android 取 /proc/self/status 的 VmRSS；
 * 模块不可用或读取失败时返回 null，看板展示未采集，绝不估算或编造。
 */

import { getProcessMemoryBytesAsync } from '../../modules/duomind-memory';

const BYTES_PER_MB = 1024 * 1024;

export async function getProcessMemoryMb(): Promise<number | null> {
  const bytes = await getProcessMemoryBytesAsync();
  if (bytes === null) {
    return null;
  }
  return Math.round((bytes / BYTES_PER_MB) * 10) / 10;
}
