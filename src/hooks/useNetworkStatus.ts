/**
 * 网络状态订阅 Hook：读取 network 服务缓存并在变化时触发重渲染，仅用于界面展示。
 */

import { useSyncExternalStore } from 'react';

import {
  getCachedNetworkStatus,
  subscribeNetworkStatus,
  type NetworkStatus,
} from '../services/network';

export function useNetworkStatus(): NetworkStatus {
  return useSyncExternalStore(subscribeNetworkStatus, getCachedNetworkStatus);
}
