/**
 * 路由决策矩阵：纯函数，严格按 PRD 4.1 优先级给出引擎决策与降级可行性判断。
 * 不依赖 React、store 或具体引擎实现，输入只有 RouteContext 与云端是否已配置。
 */

import type { EngineId, RouteContext, RouteDecision, RouteReason } from '../engines/types';

export function isCloudAvailable(network: RouteContext['network'], cloudReady: boolean): boolean {
  return network !== 'none' && cloudReady;
}

export function isEngineAvailable(
  engine: EngineId,
  context: RouteContext,
  cloudReady: boolean,
): boolean {
  if (engine === 'local') {
    return context.localReady;
  }
  return isCloudAvailable(context.network, cloudReady);
}

/**
 * 决策矩阵入口：返回 null 表示端侧与云端都不可执行，由调用方给出可读错误。
 * 隐私意图（private_record）端侧不可用时绝不回落云端。
 */
export function decideRoute(context: RouteContext, cloudReady: boolean): RouteDecision | null {
  // 1. 用户手动指定且该引擎可用。
  if (context.userOverride !== 'auto') {
    const manualEngine: EngineId = context.userOverride;
    if (isEngineAvailable(manualEngine, context, cloudReady)) {
      return { engine: manualEngine, reason: 'manual_override' };
    }
  }

  // 2. 离线只能走端侧。
  if (context.network === 'none') {
    return context.localReady ? { engine: 'local', reason: 'offline_local' } : null;
  }

  // 3. 隐私意图强制端侧（即使联网且云端可用）。
  if (context.intent === 'private_record') {
    return context.localReady ? { engine: 'local', reason: 'privacy_local' } : null;
  }

  const cloudAvailable = isCloudAvailable(context.network, cloudReady);

  // 4. 复杂任务云端质量优先。
  if (context.intent === 'complex_plan' && cloudAvailable) {
    return { engine: 'cloud', reason: 'complexity_cloud' };
  }

  // 5. 低内存设备默认路由云端（非隐私意图）。
  if (context.memoryLevel === 'low' && cloudAvailable) {
    return { engine: 'cloud', reason: 'fallback_cloud' };
  }

  // 6. 其余默认端侧优先；端侧不可用且云端可用时回落云端。
  if (context.localReady) {
    return { engine: 'local', reason: 'privacy_local' };
  }
  if (cloudAvailable) {
    return { engine: 'cloud', reason: 'fallback_cloud' };
  }
  return null;
}

export interface FallbackDecision {
  engine: EngineId;
  reason: RouteReason;
}

/**
 * 执行期降级判断：只决定一次重试目标，不做循环。
 * 端侧→云端要求非隐私意图、联网且云端已配置；云端→端侧要求端侧已加载。
 */
export function resolveFallback(
  from: EngineId,
  context: RouteContext,
  cloudReady: boolean,
): FallbackDecision | null {
  if (from === 'local') {
    if (context.intent === 'private_record') {
      return null;
    }
    if (isCloudAvailable(context.network, cloudReady)) {
      return { engine: 'cloud', reason: 'fallback_cloud' };
    }
    return null;
  }
  if (context.localReady) {
    return { engine: 'local', reason: 'fallback_local' };
  }
  return null;
}
