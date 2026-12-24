/**
 * 路由与意图文案映射：供表现层徽标展示，不包含 React 依赖。
 */

import type { RouteContext, RouteReason } from '../engines/types';

export const ROUTE_REASON_LABELS: Record<RouteReason, string> = {
  offline_local: '离线 · 端侧可用',
  privacy_local: '隐私/默认 · 端侧优先',
  complexity_cloud: '复杂任务 · 云端优先',
  manual_override: '手动指定',
  fallback_cloud: '端侧失败 · 自动降级云端',
  fallback_local: '云端失败 · 自动降级端侧',
};

export const INTENT_LABELS: Record<RouteContext['intent'], string> = {
  private_record: '隐私记录',
  daily_qa: '日常问答',
  complex_plan: '复杂规划',
};

export function getRouteReasonLabel(reason: RouteReason): string {
  return ROUTE_REASON_LABELS[reason];
}
