/**
 * 生成式 UI 渲染器：只按 intent.type 查注册表渲染，不包含按类型的渲染分支。
 * 未知类型或组件缺失时回退 Markdown 展示可读内容，不崩溃、不白屏。
 */

import { createElement } from 'react';

import { MarkdownIntentView } from './components/MarkdownIntentView';
import { getIntentComponent, isKnownIntentType } from './registry';
import type { UIIntent } from './protocol';

function serializeUnknownIntent(intent: UIIntent): string {
  try {
    return `暂不支持的结构化内容：\n\n\`\`\`json\n${JSON.stringify(intent, null, 2)}\n\`\`\``;
  } catch {
    return '暂不支持的结构化内容。';
  }
}

export function GenerativeRenderer({ intent }: { intent: UIIntent }) {
  const type: string = intent.type;
  if (!isKnownIntentType(type)) {
    return (
      <MarkdownIntentView
        intent={{ type: 'markdown', content: serializeUnknownIntent(intent) }}
      />
    );
  }
  return createElement(getIntentComponent(type), { intent });
}
