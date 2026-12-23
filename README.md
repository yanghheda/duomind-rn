# DuoMind（duomind-rn）

基于 React Native（Expo + New Architecture）的**端云双引擎生成式 AI 助手**：端侧通过 llama.rn 运行量化小模型，保障隐私与离线可用；云端大模型保障复杂任务质量；路由层按隐私级别、网络状态与设备能力自动决策引擎；模型以约束解码输出结构化 UI Intent，驱动客户端动态渲染。

需求唯一来源见 [PRD.md](./PRD.md)，协作约束见 [AGENTS.md](./AGENTS.md)。

## 当前进度

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M1 工程初始化 | Expo 新架构工程、llama.rn 接入、真机跑通 `initLlama + completion` | ✅ 已完成 |
| M2 模型层 + 端侧引擎 | ModelManager、LocalEngine、多轮对话页（F1、F2） | ✅ 已完成（真机验收通过） |
| M3 云端引擎 | CloudEngine、引擎接口归一、设置页（F3） | ✅ 已完成（真机验收通过） |
| M4 路由与降级 | Router、决策矩阵、徽标、异常演练（F4、F5） | ⏳ 未开始 |
| M5 生成式 UI | Intent 协议、6 组件、约束解码、兜底（F6） | ⏳ 未开始 |
| M6 推理优化与看板 | Benchmark 看板、上下文压缩、KV 量化开关（F7、F8、F9） | ⏳ 未开始 |
| M7 打磨 | 弱网/中断/前后台全场景回归、UI 统一 | ⏳ 未开始 |
| M8 开源发布 | README（架构图+实测表+GIF）、演示视频、tag v0.1 | ⏳ 未开始 |

## 功能清单

### 已完成（M1–M3）

- **端侧模型管理（F1）**
  - 模型清单内置真实 HuggingFace LFS 元数据：版本号、精确字节数、SHA-256；模型文件运行时不打包进 App。
  - 按版本号分目录存储：`<documentDirectory>/models/<模型ID>/<版本号>/<文件名>`。
  - 下载进度、暂停与断点恢复（`createDownloadResumable`，暂停状态持久化到 `.resume.json`，App 重启后可继续）；取消会清理 `.part` 与恢复记录。
  - 下载完成后先做文件大小快速校验，再用原生 `File.digest('SHA-256')` 校验摘要；不一致会删除并自动重下一次，仍失败则给出可读错误并保持未下载状态。
  - 模型加载/释放状态可见，ModelManager 统一管理唯一 `LlamaContext`。
- **端侧流式对话（F2）**
  - 多轮对话界面：消息气泡、多行输入、发送/停止生成、清空对话、自动滚动。
  - 真机逐 token 流式输出（关闭思考模式并剥离 `<think>` 标签，避免污染正文与上下文）。
  - 每条 assistant 消息展示本次真实采集指标：TTFT、总耗时、生成速度、prompt/completion tokens。
  - 前后台生命周期：进入后台先停止生成再自动释放端侧模型；回到前台自动重新加载此前驻留的模型；用户手动释放不触发自动重载；恢复失败进入统一错误态。
  - 模型已下载时支持飞行模式完整多轮对话。
- **云端流式对话（F3）**
  - 云端直连 OpenAI 兼容协议端点，默认百炼兼容模式 `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` 与模型 `qwen4-35b-a3b`；设置页可编辑端点、模型与 API Key，支持百炼 / DeepSeek 预设。
  - API Key 仅存系统安全存储（`expo-secure-store`，Keychain/Keystore）；端点、模型与当前手动引擎存应用文档目录 `settings/cloud.json`，重启可恢复；支持输入掩码切换与「清除 API Key」。
  - 通过 `expo/fetch` 流式响应解析 SSE：逐段回调 `delta.content`，忽略 `reasoning_content`，支持跨网络分片的 SSE 事件拼接与 `[DONE]`。
  - `AbortSignal` / 停止生成可中断请求；非 2xx（含 401 鉴权失败）与网络异常转为可读中文错误，不泄漏 Key。
  - 指标真实采集：TTFT / 总耗时为真实耗时；仅当服务端返回 `usage` 时填入真实 token 数并据此计算速度，否则 token 数与速度为 0，不估算不编造。
  - 与端侧引擎共同实现 `InferenceEngine`，通过 `getEngineById` 统一调用；对话页顶部可手动切换「端侧 / 云端」（生成中禁用），气泡标签区分「端侧输出 / 云端输出」。

### 后续里程碑

- **M4**：意图/隐私分类、路由决策矩阵、每条消息引擎徽标与 `reason`、双向降级。
- **M5**：`<ui_intent>` 协议、6 种生成式 UI 组件、GBNF/JSON Schema 约束解码、Zod 校验与兜底。
- **M6**：Benchmark 看板（每次请求落库指标）、上下文压缩、KV Cache q8_0 / n_ctx / temperature 实验开关。
- **P1**：会话持久化（双份存储）、首次启动演示引导页。

## 系统架构

四层结构，依赖方向自上而下，禁止反向依赖：

```
┌─────────────────────────────────────────────┐
│ 表现层  ChatScreen / ModelScreen /          │
│         BenchmarkScreen / SettingsScreen    │
│         GenerativeRenderer + 组件注册表      │
├─────────────────────────────────────────────┤
│ 路由层  InferenceRouter（意图+隐私+网络+     │
│         设备能力 → 引擎决策 + 降级重试）      │
├──────────────────────┬──────────────────────┤
│ 引擎层  LocalEngine  │   CloudEngine        │
│      (llama.rn 封装) │  (OpenAI 兼容 SSE)   │
│         共同实现 InferenceEngine 接口        │
├──────────────────────┴──────────────────────┤
│ 模型层  ModelManager：下载/校验/版本/加载/   │
│         释放；AppState 前后台生命周期         │
└─────────────────────────────────────────────┘
```

当前已实现：表现层（对话页、模型页、设置页）、`useChatStore` / `useModelStore` / `useSettingsStore`、`useModelLifecycle`、`LocalEngine`、`CloudEngine`（`engines/index.ts` 统一入口）、`ModelManager`、`modelCatalog`、`services/settingsStorage`。路由层与生成式 UI 按 M4–M5 计划接入。

约束：

- `llama.rn` 只允许出现在 `src/model/ModelManager.ts`（`initLlama`）与 `src/engines/LocalEngine.ts`（`context`）。
- 引擎层、模型层、路由层不 import 任何 React 组件；表现层不直接 import `llama.rn`。
- 公共类型集中在 `src/engines/types.ts`，引擎统一实现 `InferenceEngine` 接口。

### 目录结构

```
src/
├── components/        # 统一错误/提示组件
├── engines/
│   ├── types.ts        # InferenceEngine 接口与共享类型（含 CloudConfig）
│   ├── index.ts        # getEngineById 统一引擎入口
│   ├── LocalEngine.ts  # llama.rn 端侧封装
│   └── CloudEngine.ts  # OpenAI 兼容 SSE 云端封装（expo/fetch）
├── hooks/
│   └── useModelLifecycle.ts # AppState 前后台模型生命周期
├── model/
│   ├── modelCatalog.ts  # 模型清单（URL/版本/大小/SHA-256/镜像）
│   └── ModelManager.ts  # 下载、校验、暂停恢复、加载、释放
├── navigation/        # React Navigation（Native Stack + Bottom Tabs）
├── screens/           # Chat / Model / Benchmark / Settings
├── services/
│   └── settingsStorage.ts # 云端配置持久化（Key 走安全存储）
├── store/             # useChatStore / useModelStore / useSettingsStore
└── utils/             # 错误归一化、格式化
```

## 技术栈

| 类别 | 选型 |
|---|---|
| 跨端框架 | Expo dev client（禁用 Expo Go）+ React Native New Architecture |
| 语言 | TypeScript strict（禁止 `any` 兜底） |
| 端侧推理 | `llama.rn` ^0.13（Metal / OpenCL） |
| 端侧模型 | 主力 `Qwen3.5-2B-GGUF` Q4_K_M；低端兜底 `Qwen3-1.7B-GGUF` Q4_K_M（来源 `unsloth/*`，运行时走 hf-mirror 下载） |
| 云端推理 | OpenAI 兼容协议（DeepSeek / 百炼），`expo/fetch` + `ReadableStream` 解析 SSE |
| 安全存储 | `expo-secure-store`（仅存 API Key） |
| 状态管理 | Zustand |
| 导航 | React Navigation（Native Stack + Bottom Tabs） |
| 结构化校验 | Zod |
| 文件下载 | expo-file-system（legacy `createDownloadResumable` + 新 API `File.digest`） |

### 内置模型清单

| 模型 | 量化 | 版本 | 精确大小 | SHA-256 | 来源 |
|---|---|---|---|---|---|
| Qwen3.5-2B（主力） | Q4_K_M | 1.0.0 | 1280835840 B（约 1.22 GB） | `aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223` | `unsloth/Qwen3.5-2B-GGUF` |
| Qwen3-1.7B（低端兜底） | Q4_K_M | 1.0.0 | 1107409472 B（约 1.06 GB） | `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897` | `unsloth/Qwen3-1.7B-GGUF` |

> 模型文件不入 Git，运行时从 hf-mirror 下载；模型页支持修改下载地址。

## 真机 Benchmark 表

> **口径说明**：所有性能数字必须来自至少一台真机实跑（iOS/Android 真机），禁止估算或编造。当前里程碑尚未完成看板采集，以下表格**暂无真机实测数据**，待 M6 Benchmark 看板落库后如实填入，并标注设备型号、系统版本、模型与量化级别、采样次数与采集时间。

### 端侧推理（待采集）

| 设备型号 | 系统版本 | 模型 / 量化 | 采样次数 | 平均 TTFT | 平均生成速度 | 模型加载耗时 | 内存占用 | 采集时间 |
|---|---|---|---|---|---|---|---|---|
| 待真机实测 | 待记录 | Qwen3.5-2B / Q4_K_M | 待采集 | 待实测 | 待实测 | 待实测 | 待实测 | 待采集 |
| 待真机实测 | 待记录 | Qwen3-1.7B / Q4_K_M | 待采集 | 待实测 | 待实测 | 待实测 | 待实测 | 待采集 |

### 云端推理（M3 已接入，待真机实测采集）

| 设备型号 | 系统版本 | 模型 / 端点 | 采样次数 | 平均 TTFT | 平均生成速度 | 采集时间 |
|---|---|---|---|---|---|---|
| 待真机实测 | 待记录 | 待记录 | 待采集 | 待实测 | 待实测 | 待采集 |

参考行业实测基线（非本项目数据，仅作预期参考）：Qwen3-1.7B Q4_K_M（约 1.1GB）在 iPhone 14 Pro 级设备上模型加载约 3s、TTFT 约 200ms、生成 14–16 tok/s、内存约 1.8GB；Galaxy S23 级设备约 10–12 tok/s。

## 快速开始

### 环境要求

- Node.js、npm
- Xcode（iOS）与 CocoaPods；Android 需 Android SDK
- **iOS/Android 真机**（端侧模型下载、加载、GPU 推理性能验收以真机为准；iOS 模拟器仅适合 UI 与热更新调试，llama.rn Metal 后端官方不支持 iOS 模拟器）
- 首次原生构建前需安装依赖并生成/编译原生工程：

```bash
npm install
npx expo run:ios      # 编译并安装 iOS Debug dev client
npx expo run:android  # 编译并安装 Android Debug（需 Android SDK）
```

> M3 新增原生模块 `expo-secure-store`：从旧版本升级依赖后必须重新执行 `npx expo run:ios` / `npx expo run:android` 编译 dev client，仅重启 Metro 无法加载该原生模块。

> llama.rn 安装阶段会下载官方预编译原生产物；若本机网络受限，需自行通过代理获取并校验 `node_modules/llama.rn/install/native-artifacts.json` 中的 SHA-256。

### 启动开发

```bash
npm start                                  # 启动 Metro（dev client）
npx expo start --dev-client --port 8082    # 8081 被占用时更换端口，dev client 需连接同一端口
```

常用检查：

```bash
npm run typecheck  # TypeScript 严格类型检查
npm run lint       # ESLint 检查
```

### 模型下载（国内网络）

- 模型页默认使用 `hf-mirror.com` 镜像直链，下载地址可在页面内修改为其他兼容地址。
- 下载完成后会校验文件大小与 SHA-256；校验失败自动删文件并重下一次。
- 模型存储于应用文档目录 `models/<模型ID>/<版本号>/<文件名>`；S1 旧路径（无版本目录）不再识别，需要重新下载。
- 建议在 Wi-Fi 下下载（模型约 1GB+），下载中可暂停、继续或取消。

### 首次体验流程

1. 打开「模型」页，选择模型并点击「下载模型」，等待进度完成与 SHA-256 校验通过。
2. 点击「加载模型」，等待 llama.cpp 初始化完成（首次加载可能需要数十秒）。
3. 回到「对话」页（默认端侧引擎），输入消息发送，查看流式输出与每条消息的真实指标。
4. 生成中可「停止生成」；切到后台再回前台会自动释放并重新加载模型。
5. 下载完成后开启飞行模式，可验证端侧离线多轮对话。
6. 打开「设置」页，点击「百炼预设」或手动填写端点/模型，输入你自己的 API Key 并点击「保存配置」；端点与模型保存在本地配置，Key 仅写入系统安全存储。
7. 回到「对话」页切到「云端」，发送消息可看到逐段流式输出；生成中可停止；填入错误 Key 会得到可读的 401 鉴权错误且不丢失已发送消息。

## 已知限制

- 会话持久化（F10）、生成式 UI（F6）、路由决策与自动降级（M4）、Benchmark 看板（F7）尚未实现。
- 云端 token 数与生成速度仅在服务端返回 `usage` 时展示，否则显示为 0；云端 `response_format` 约束解码在 M5 接入。
- 上下文压缩（F8）与推理参数实验（F9）在 M6 实现；当前多轮请求直接携带完整历史。
- 后台自动释放模型仅在模型已加载驻留时触发；下载/加载中间态切后台不会硬打断。
- iOS 模拟器不支持 llama.rn 的 Metal 后端，不能作为端侧推理性能与 GPU 能力验收环境。

## License

MIT
