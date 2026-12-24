/**
 * 系统提示词构建：把生成式 UI 协议声明、允许的意图类型与 JSON Schema 注入 system prompt。
 * 纯函数，不依赖 React、引擎或 store。
 */

import type { UiRequestPlan } from './intentPlanner';
import {
  INTENT_FIELD_GUIDES,
  stringifyIntentJsonSchema,
  type UIIntentType,
} from './protocol';

const BASE_PROMPT = '你是 DuoMind 的助手，回答直接、简洁，使用中文。';

const TYPE_USAGE_GUIDES: Record<UIIntentType, string> = {
  markdown: '普通知识问答、解释、写作等直接返回 Markdown 文本，不需要包裹标签。',
  confirm_card: '用户要记账、记支出或设置提醒时，输出确认卡片，payload 放金额/分类/时间等明细。',
  expense_chart: '用户要查看账单、支出统计、分类花销或图表时，输出支出图表卡片。',
  itinerary_card: '用户要规划旅行、行程、攻略或几日游时，输出行程卡片，按天给出安排。',
  list_card: '用户要对比、推荐、列清单或选购建议时，输出列表卡片。',
  weather_card: '用户询问天气、气温、下雨或穿衣建议时，输出天气卡片。',
};

function buildStructuredSection(plan: UiRequestPlan): string {
  const guides = plan.expectedTypes
    .map((type) => `- ${type}：${TYPE_USAGE_GUIDES[type]}\n  字段示例：${INTENT_FIELD_GUIDES[type]}`)
    .join('\n');
  const schema = stringifyIntentJsonSchema(plan.expectedTypes);
  return [
    '【结构化 UI 协议】',
    '需要结构化交互时，输出符合下列 JSON Schema 的单个 JSON 对象；若输出通道未启用强制 JSON 约束，请用 <ui_intent>...</ui_intent> 包裹该 JSON。',
    '当前允许的类型与用途：',
    guides,
    `JSON Schema：${schema}`,
    '输出要求：必须是合法 JSON；不要输出 Markdown 代码块；不要输出任何解释性文字；不要输出多个 JSON。',
    '内容保持精简：列表条目不超过 5 条，每条描述不超过 30 字；支出分类不超过 8 个；行程不超过 7 天且每天安排不超过 8 条，避免输出过长被截断。',
    '当请求启用受限解码或 JSON mode 约束时，只输出 JSON 对象本身，不要输出 <ui_intent> 标签、代码块或多余文字。',
  ].join('\n');
}

export function buildSystemPrompt(plan: UiRequestPlan): string {
  if (!plan.expectsStructured) {
    return BASE_PROMPT;
  }
  return `${BASE_PROMPT}\n\n${buildStructuredSection(plan)}`;
}
