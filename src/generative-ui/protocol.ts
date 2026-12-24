/**
 * 生成式 UI 协议层：UIIntent 的 Zod 校验、模型输出解析与 JSON Schema 生成。
 * 纯函数模块，不依赖 React、引擎或 store；UIIntent 类型集中定义在 engines/types.ts。
 */

import { z } from 'zod';

import type { UIIntent } from '../engines/types';

export type { UIIntent } from '../engines/types';

export type UIIntentType = UIIntent['type'];

export const ALL_UI_INTENT_TYPES: readonly UIIntentType[] = [
  'markdown',
  'confirm_card',
  'expense_chart',
  'itinerary_card',
  'list_card',
  'weather_card',
];

export const INTENT_TYPE_LABELS: Record<UIIntentType, string> = {
  markdown: 'Markdown 文本',
  confirm_card: '确认卡片',
  expense_chart: '支出图表',
  itinerary_card: '行程卡片',
  list_card: '列表卡片',
  weather_card: '天气卡片',
};

const markdownIntentSchema = z.object({
  type: z.literal('markdown'),
  content: z.string(),
});

const confirmCardIntentSchema = z.object({
  type: z.literal('confirm_card'),
  action: z.string(),
  title: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

const expenseChartIntentSchema = z.object({
  type: z.literal('expense_chart'),
  title: z.string(),
  items: z.array(
    z.object({
      category: z.string(),
      amount: z.number(),
    }),
  ),
});

const itineraryCardIntentSchema = z.object({
  type: z.literal('itinerary_card'),
  destination: z.string(),
  days: z.array(
    z.object({
      day: z.number(),
      title: z.string(),
      items: z.array(z.string()),
    }),
  ),
});

const listCardIntentSchema = z.object({
  type: z.literal('list_card'),
  title: z.string(),
  items: z.array(
    z.object({
      title: z.string(),
      desc: z.string().optional(),
    }),
  ),
});

const weatherCardIntentSchema = z.object({
  type: z.literal('weather_card'),
  city: z.string(),
  temp: z.number(),
  condition: z.string(),
  tips: z.string(),
});

export const uiIntentSchema = z.discriminatedUnion('type', [
  markdownIntentSchema,
  confirmCardIntentSchema,
  expenseChartIntentSchema,
  itineraryCardIntentSchema,
  listCardIntentSchema,
  weatherCardIntentSchema,
]);

type ParsedUIIntent = z.infer<typeof uiIntentSchema>;
// 编译期保证 Zod 推断结果与 PRD 的 UIIntent 联合类型双向一致。
const _intentTypeCheck: UIIntent extends ParsedUIIntent
  ? ParsedUIIntent extends UIIntent
    ? true
    : never
  : never = true;
void _intentTypeCheck;

export type IntentParseResult =
  | { ok: true; intent: UIIntent }
  | { ok: false; error: string };

const UI_INTENT_TAG_PATTERN = /<ui_intent>\s*([\s\S]*?)\s*<\/ui_intent>/i;
const CODE_FENCE_PATTERN = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

/** 提取首个 `<ui_intent>` 标签内文本；不存在时返回 null。 */
export function extractUiIntentPayload(raw: string): string | null {
  const match = UI_INTENT_TAG_PATTERN.exec(raw);
  if (!match) {
    return null;
  }
  return match[1].trim();
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = CODE_FENCE_PATTERN.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

/** 从纯文本中提取最可能的 JSON 对象文本（约束解码/JSON mode 产物）。 */
function extractJsonCandidate(raw: string): string {
  const stripped = stripCodeFence(raw);
  if (stripped.startsWith('{') && stripped.endsWith('}')) {
    return stripped;
  }
  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return stripped.slice(firstBrace, lastBrace + 1);
  }
  return stripped;
}

function formatZodIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) {
    return '字段校验失败';
  }
  const path = issue.path.length > 0 ? issue.path.join('.') : '根对象';
  return `${path}：${issue.message}`;
}

/** 解析并校验一段 JSON 文本为 UIIntent。 */
function parseJsonIntent(candidate: string): IntentParseResult {
  const trimmed = candidate.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: '结构化输出为空' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : '无法解析';
    return { ok: false, error: `JSON 语法错误（${detail}）` };
  }
  const result = uiIntentSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: `字段校验失败（${formatZodIssue(result.error)}）` };
  }
  return { ok: true, intent: result.data };
}

/**
 * 解析模型输出：
 * 1. 存在 `<ui_intent>` 标签时只解析标签内 JSON；
 * 2. 预期结构化但无标签时，尝试按纯 JSON 对象解析（约束解码/JSON mode）；
 * 3. 非结构化请求且无有效标签时，归一化为 markdown 意图保留原文。
 */
export function parseIntentOutput(raw: string, expectsStructured: boolean): IntentParseResult {
  const tagged = extractUiIntentPayload(raw);
  if (tagged !== null) {
    const result = parseJsonIntent(tagged);
    if (result.ok || expectsStructured) {
      return result;
    }
    return { ok: true, intent: { type: 'markdown', content: raw } };
  }

  if (expectsStructured) {
    const candidate = extractJsonCandidate(raw);
    if (!candidate.startsWith('{')) {
      return { ok: false, error: '未找到 <ui_intent> 标签，且输出不是 JSON 对象' };
    }
    return parseJsonIntent(candidate);
  }

  return { ok: true, intent: { type: 'markdown', content: raw } };
}

/** 生成供 Zod 校验与提示词共用的意图字段说明。 */
export const INTENT_FIELD_GUIDES: Record<UIIntentType, string> = {
  markdown: '{ "type": "markdown", "content": "Markdown 正文" }',
  confirm_card:
    '{ "type": "confirm_card", "action": "add_expense | set_reminder | confirm", "title": "卡片标题", "payload": { "任意键值": "明细，如 amount/category/time" } }',
  expense_chart:
    '{ "type": "expense_chart", "title": "标题", "items": [ { "category": "分类", "amount": 35 } ] }',
  itinerary_card:
    '{ "type": "itinerary_card", "destination": "目的地", "days": [ { "day": 1, "title": "当天主题", "items": ["安排1", "安排2"] } ] }',
  list_card:
    '{ "type": "list_card", "title": "标题", "items": [ { "title": "条目", "desc": "可选说明" } ] }',
  weather_card:
    '{ "type": "weather_card", "city": "城市", "temp": 23, "condition": "天气状况", "tips": "穿衣或出行提示" }',
};

type JsonSchema = Record<string, unknown>;

const INTENT_JSON_SCHEMAS: Record<UIIntentType, JsonSchema> = {
  markdown: {
    type: 'object',
    properties: {
      type: { const: 'markdown' },
      content: { type: 'string' },
    },
    required: ['type', 'content'],
    additionalProperties: false,
  },
  confirm_card: {
    type: 'object',
    properties: {
      type: { const: 'confirm_card' },
      action: { type: 'string' },
      title: { type: 'string' },
      payload: {
        type: 'object',
        properties: {
          amount: { type: 'number' },
          category: { type: 'string' },
          note: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    required: ['type', 'action', 'title', 'payload'],
    additionalProperties: false,
  },
  expense_chart: {
    type: 'object',
    properties: {
      type: { const: 'expense_chart' },
      title: { type: 'string' },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 8,
        items: {
          type: 'object',
          properties: {
            category: { type: 'string' },
            amount: { type: 'number' },
          },
          required: ['category', 'amount'],
          additionalProperties: false,
        },
      },
    },
    required: ['type', 'title', 'items'],
    additionalProperties: false,
  },
  itinerary_card: {
    type: 'object',
    properties: {
      type: { const: 'itinerary_card' },
      destination: { type: 'string' },
      days: {
        type: 'array',
        minItems: 1,
        maxItems: 7,
        items: {
          type: 'object',
          properties: {
            day: { type: 'number' },
            title: { type: 'string' },
            items: {
              type: 'array',
              minItems: 1,
              maxItems: 8,
              items: { type: 'string' },
            },
          },
          required: ['day', 'title', 'items'],
          additionalProperties: false,
        },
      },
    },
    required: ['type', 'destination', 'days'],
    additionalProperties: false,
  },
  list_card: {
    type: 'object',
    properties: {
      type: { const: 'list_card' },
      title: { type: 'string' },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 5,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            desc: { type: 'string' },
          },
          required: ['title'],
          additionalProperties: false,
        },
      },
    },
    required: ['type', 'title', 'items'],
    additionalProperties: false,
  },
  weather_card: {
    type: 'object',
    properties: {
      type: { const: 'weather_card' },
      city: { type: 'string' },
      temp: { type: 'number' },
      condition: { type: 'string' },
      tips: { type: 'string' },
    },
    required: ['type', 'city', 'temp', 'condition', 'tips'],
    additionalProperties: false,
  },
};

/** 按允许的意图类型生成 JSON Schema（用于端侧 GBNF 约束与云端提示词）。 */
export function buildIntentJsonSchema(types: readonly UIIntentType[]): JsonSchema {
  const uniqueTypes = Array.from(new Set(types));
  const variants = uniqueTypes.map((type) => INTENT_JSON_SCHEMAS[type]);
  if (variants.length === 1) {
    return variants[0];
  }
  return { anyOf: variants };
}

/** 仅序列化一次供系统提示词复用，避免每轮重复构造对象。 */
export function stringifyIntentJsonSchema(types: readonly UIIntentType[]): string {
  return JSON.stringify(buildIntentJsonSchema(types));
}
