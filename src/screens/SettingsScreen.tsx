/** 设置页：S1 仅保留入口；云端 Key 与推理实验配置在后续里程碑实现。 */

import { PlaceholderPanel } from '../components/ScreenState';

export default function SettingsScreen() {
  return (
    <PlaceholderPanel
      title="设置"
      description="云端端点、安全存储的 API Key 与推理参数将在 S3 及后续 Roadmap 接入。当前不保存任何密钥。"
    />
  );
}
