/**
 * 基准看板状态：把 metrics 模块的真实快照镜像为 Zustand store，供页面订阅。
 * 只同步数据，不做任何估算或补全；写入与持久化由 metrics 模块负责。
 */

import { create } from 'zustand';

import {
  clearBenchmarkData,
  getBenchmarkSnapshot,
  loadBenchmarkData,
  subscribeBenchmark,
  type BenchmarkRecord,
  type IntentParseFailEvent,
} from './metrics';

interface BenchmarkState {
  records: BenchmarkRecord[];
  intentParseFails: IntentParseFailEvent[];
  hydrated: boolean;
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
  clear: () => Promise<void>;
}

function readSnapshot(): Pick<
  BenchmarkState,
  'records' | 'intentParseFails' | 'hydrated' | 'loading' | 'error'
> {
  const snapshot = getBenchmarkSnapshot();
  return {
    records: [...snapshot.records],
    intentParseFails: [...snapshot.intentParseFails],
    hydrated: snapshot.hydrated,
    loading: snapshot.loading,
    error: snapshot.error,
  };
}

export const useBenchmarkStore = create<BenchmarkState>((set) => ({
  ...readSnapshot(),
  load: async () => {
    await loadBenchmarkData();
    set(readSnapshot());
  },
  clear: async () => {
    await clearBenchmarkData();
    set(readSnapshot());
  },
}));

subscribeBenchmark(() => {
  useBenchmarkStore.setState(readSnapshot());
});
