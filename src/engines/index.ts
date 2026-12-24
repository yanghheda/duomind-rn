/**
 * 引擎统一入口：按 EngineId 返回实现 InferenceEngine 的引擎实例，
 * 对话层只依赖接口，不直接耦合端侧或云端实现。
 */

import { cloudEngine, isCloudConfigured } from './CloudEngine';
import { localEngine } from './LocalEngine';
import type { EngineId, InferenceEngine } from './types';

export function getEngineById(id: EngineId): InferenceEngine {
  return id === 'cloud' ? cloudEngine : localEngine;
}

export { cloudEngine, isCloudConfigured, localEngine };
