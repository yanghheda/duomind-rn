/**
 * 设备能力服务：读取设备总内存并给出路由层所需的 memoryLevel。
 * 4 GiB 及以下判定为 low（低端设备默认路由云端、切后台必释放模型）；
 * 无法读取总内存时保守返回 ok，避免把正常设备误判为低内存。
 */

import * as Device from 'expo-device';

import type { RouteContext } from '../engines/types';

export type MemoryLevel = RouteContext['memoryLevel'];

const LOW_MEMORY_THRESHOLD_BYTES = 4 * 1024 * 1024 * 1024;

let cachedLevel: MemoryLevel | null = null;

export function getMemoryLevel(): MemoryLevel {
  if (cachedLevel) {
    return cachedLevel;
  }
  const totalMemory = Device.totalMemory;
  if (typeof totalMemory !== 'number' || totalMemory <= 0) {
    cachedLevel = 'ok';
    return cachedLevel;
  }
  cachedLevel = totalMemory <= LOW_MEMORY_THRESHOLD_BYTES ? 'low' : 'ok';
  return cachedLevel;
}
