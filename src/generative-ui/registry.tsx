/**
 * 生成式 UI 组件注册表：UIIntent['type'] → 组件。
 * 新增组件只需扩展 UIIntent 联合类型并在此登记，渲染器无需修改；
 * 注册表类型映射保证缺少任一类型键时编译报错。
 */

import type { ComponentType } from 'react';

import { ConfirmCard } from './components/ConfirmCard';
import { ExpenseChartCard } from './components/ExpenseChartCard';
import { ItineraryCard } from './components/ItineraryCard';
import { ListCard } from './components/ListCard';
import { MarkdownIntentView } from './components/MarkdownIntentView';
import { WeatherCard } from './components/WeatherCard';
import { ALL_UI_INTENT_TYPES, type UIIntent, type UIIntentType } from './protocol';

type IntentComponentMap = {
  [K in UIIntentType]: ComponentType<{ intent: Extract<UIIntent, { type: K }> }>;
};

export const intentRegistry: IntentComponentMap = {
  markdown: MarkdownIntentView,
  confirm_card: ConfirmCard,
  expense_chart: ExpenseChartCard,
  itinerary_card: ItineraryCard,
  list_card: ListCard,
  weather_card: WeatherCard,
};

export type RegisteredIntentComponent = ComponentType<{ intent: UIIntent }>;

export function isKnownIntentType(type: string): type is UIIntentType {
  return (ALL_UI_INTENT_TYPES as readonly string[]).includes(type);
}

export function getIntentComponent(type: UIIntentType): RegisteredIntentComponent {
  // 注册表键与 intent.type 一一对应，收窄后的组件只接收对应分支的 intent。
  return intentRegistry[type] as unknown as RegisteredIntentComponent;
}
