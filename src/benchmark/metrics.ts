/**
 * 指标事件记录：M5 先提供 intent_parse_fail 的最小记录能力。
 * 只记录真实发生的解析失败事件，不估算、不编造性能数据；持久化与看板由 M6 接入。
 */

import type { EngineId } from '../engines/types';

export interface IntentParseFailEvent {
  timestamp: number;
  engine: EngineId;
  model: string;
  reason: string;
}

const MAX_EVENTS = 200;
const events: IntentParseFailEvent[] = [];

export function recordIntentParseFail(input: {
  engine: EngineId;
  model: string;
  reason: string;
}): IntentParseFailEvent {
  const event: IntentParseFailEvent = {
    timestamp: Date.now(),
    engine: input.engine,
    model: input.model,
    reason: input.reason,
  };
  events.push(event);
  if (events.length > MAX_EVENTS) {
    events.shift();
  }
  console.warn(
    `[duomind] intent_parse_fail engine=${event.engine} model=${event.model} reason=${event.reason}`,
  );
  return event;
}

export function getIntentParseFailEvents(): readonly IntentParseFailEvent[] {
  return events;
}

export function getIntentParseFailCount(): number {
  return events.length;
}
