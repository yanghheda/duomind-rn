/**
 * 意图与隐私分级：规则优先的纯函数分类器，不访问网络、不调用模型。
 * 识别顺序为 隐私记录 → 复杂规划 → 日常问答，确保隐私指令优先被拦截在端侧。
 */

import type { RouteContext } from '../engines/types';

export type RouteIntent = RouteContext['intent'];

const PRIVATE_RECORD_PATTERNS: readonly RegExp[] = [
  /记一笔|记账|记下|花了|花费|花销|花多少|支出|收入|开销|消费|账单|预算/,
  /日记|写段.*日记|记录.*今天/,
  /提醒我|提醒|待办|备忘|日程/,
  /密码|隐私|私密/,
  /\d+(\.\d+)?\s*(元|块|块钱|rmb|RMB)/,
];

const COMPLEX_PLAN_PATTERN =
  /规划|行程|攻略|路线|两日游|三日游|几日游|\d+日游|旅游|旅行|出游|对比|比较|推荐|方案|安排|计划/;

export function classifyIntent(text: string): RouteIntent {
  const normalized = text.trim();
  if (normalized.length === 0) {
    return 'daily_qa';
  }
  if (PRIVATE_RECORD_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'private_record';
  }
  if (COMPLEX_PLAN_PATTERN.test(normalized)) {
    return 'complex_plan';
  }
  return 'daily_qa';
}
