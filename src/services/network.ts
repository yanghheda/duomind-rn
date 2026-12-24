/**
 * 网络状态服务：基于 expo-network 监听与探测当前网络类型（wifi / cellular / none）。
 * 路由层在每次决策前调用 resolveNetworkStatus 获取实时结果；表现层通过缓存与订阅展示状态。
 */

import * as Network from 'expo-network';
import type { EventSubscription } from 'expo';

import type { RouteContext } from '../engines/types';

export type NetworkStatus = RouteContext['network'];

type Listener = (status: NetworkStatus) => void;

// 监听首次回调前按在线处理，避免冷启动瞬间被误判为离线；探测完成后立即覆盖。
let cachedStatus: NetworkStatus = 'wifi';
let monitorSubscription: EventSubscription | null = null;
const listeners = new Set<Listener>();

function mapNetworkState(state: Network.NetworkState): NetworkStatus {
  if (state.type === Network.NetworkStateType.NONE) {
    return 'none';
  }
  if (state.isConnected === false || state.isInternetReachable === false) {
    return 'none';
  }
  if (state.type === Network.NetworkStateType.CELLULAR) {
    return 'cellular';
  }
  // Wi-Fi / 以太网 / VPN 等已连接非蜂窝网络统一按 wifi 处理（PRD 仅区分三类）。
  if (state.isConnected === true || state.type !== undefined) {
    return 'wifi';
  }
  return 'none';
}

function updateStatus(status: NetworkStatus): void {
  if (cachedStatus === status) {
    return;
  }
  cachedStatus = status;
  for (const listener of listeners) {
    listener(status);
  }
}

export function getCachedNetworkStatus(): NetworkStatus {
  return cachedStatus;
}

export function subscribeNetworkStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 实时探测当前网络并更新缓存；探测失败时沿用最近一次缓存结果。 */
export async function resolveNetworkStatus(): Promise<NetworkStatus> {
  try {
    const state = await Network.getNetworkStateAsync();
    const status = mapNetworkState(state);
    updateStatus(status);
    return status;
  } catch {
    return cachedStatus;
  }
}

export function startNetworkMonitor(): void {
  if (monitorSubscription) {
    return;
  }
  monitorSubscription = Network.addNetworkStateListener((state) => {
    updateStatus(mapNetworkState(state));
  });
  void resolveNetworkStatus();
}

export function stopNetworkMonitor(): void {
  monitorSubscription?.remove();
  monitorSubscription = null;
}
