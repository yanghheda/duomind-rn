/**
 * UI 请求规划：规则判断用户指令是否需要结构化 UI Intent 以及允许的意图类型。
 * 纯函数，不调用模型/网络，不依赖 React 或 store。
 */

import type { UIIntentType } from './protocol';

export interface UiRequestPlan {
  expectsStructured: boolean;
  /** 允许模型输出的类型集合；结构化时始终包含 markdown 作为无法结构化时的回落。 */
  expectedTypes: UIIntentType[];
}

interface IntentRule {
  type: Exclude<UIIntentType, 'markdown'>;
  patterns: RegExp[];
}

// 顺序仅影响同分时的合并顺序，多类命中会取并集。
const INTENT_RULES: IntentRule[] = [
  {
    type: 'confirm_card',
    patterns: [
      /记一笔/,
      /记账/,
      /记下/,
      /帮我记/,
      /花了\s*\d/,
      /支出\s*\d/,
      /(?:记|花了?|付了?|用了?|买了?|消费).{0,8}\d+(?:\.\d+)?\s*(?:元|块|块钱)/,
      /提醒我/,
      /设(?:一个|个)?提醒/,
      /待办/,
      /确认一下/,
    ],
  },
  {
    type: 'expense_chart',
    patterns: [
      /账单/,
      /支出统计/,
      /支出图表/,
      /消费统计/,
      /消费图表/,
      /花了多少/,
      /花了多少钱/,
      /花销/,
      /开销/,
      /记账统计/,
      /分类统计/,
      /图表/,
      /本月支出/,
      /这个月.*(?:花|支出|消费)/,
    ],
  },
  {
    type: 'weather_card',
    patterns: [
      /天气/,
      /气温/,
      /温度/,
      /会下雨/,
      /下雨吗/,
      /穿什么/,
      /冷不冷/,
      /热不热/,
      /带伞/,
    ],
  },
  {
    type: 'itinerary_card',
    patterns: [
      /规划/,
      /行程/,
      /攻略/,
      /旅游/,
      /游玩/,
      /路线/,
      /[一两二三四五六七八九十\d]+\s*日游/,
      /周末.*(?:去|玩|安排)/,
      /安排.*(?:行程|路线|游玩)/,
    ],
  },
  {
    type: 'list_card',
    patterns: [
      /对比/,
      /比较/,
      /推荐/,
      /清单/,
      /哪个好/,
      /哪款好/,
      /选购/,
      /排行/,
      /书单/,
      /这几款/,
      /两款/,
    ],
  },
];

/**
 * 预算顺序：支出统计规则需优先于「记一笔」的金额模式，
 * 例如「看看我这个月花了多少」不应被误判为 confirm_card。
 */
export function planUiRequest(userText: string): UiRequestPlan {
  const text = userText.trim();
  if (text.length === 0) {
    return { expectsStructured: false, expectedTypes: ['markdown'] };
  }
  const matched = new Set<UIIntentType>();
  for (const rule of INTENT_RULES) {
    if (rule.type === 'confirm_card' && /(?:多少|统计|图表|账单|汇总|合计)/.test(text)) {
      // 带统计/汇总语义时交由 expense_chart 规则处理，避免重复命中确认卡片。
      continue;
    }
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      matched.add(rule.type);
    }
  }
  if (matched.size === 0) {
    return { expectsStructured: false, expectedTypes: ['markdown'] };
  }
  matched.add('markdown');
  const orderedTypes: UIIntentType[] = [];
  for (const type of ['confirm_card', 'expense_chart', 'weather_card', 'itinerary_card', 'list_card'] as const) {
    if (matched.has(type)) {
      orderedTypes.push(type);
    }
  }
  orderedTypes.push('markdown');
  return { expectsStructured: true, expectedTypes: orderedTypes };
}
