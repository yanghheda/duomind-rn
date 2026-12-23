/** 基准页：S1 仅保留导航入口，指标落库与看板属于 S5。 */

import { PlaceholderPanel } from '../components/ScreenState';

export default function BenchmarkScreen() {
  return (
    <PlaceholderPanel
      title="基准看板"
      description="将在 S5 展示真机实测的 TTFT、生成吞吐、总耗时与 token 数。当前不预置任何 Benchmark 数据。"
    />
  );
}
