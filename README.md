# DuoMind（duomind-rn）

基于 React Native（Expo + New Architecture）的**端云双引擎生成式 AI 助手**：端侧通过 llama.rn 运行量化小模型，保障隐私与离线可用；云端大模型保障复杂任务质量；路由层按隐私级别、网络状态与设备能力自动决策引擎；模型以约束解码输出结构化 UI Intent，驱动客户端动态渲染。

需求唯一来源见 [PRD.md](./PRD.md)，协作约束见 [AGENTS.md](./AGENTS.md)。

## 当前进度

| 里程碑 | 内容 | 状态 |
|---|---|---|
| M1 工程初始化 | Expo 新架构工程、llama.rn 接入、真机跑通 `initLlama + completion` | ✅ 已完成 |
| M2 模型层 + 端侧引擎 | ModelManager、LocalEngine、多轮对话页（F1、F2） | ✅ 已完成（真机验收通过） |
| M3 云端引擎 | CloudEngine、引擎接口归一、设置页（F3） | ✅ 已完成（真机验收通过） |
| M4 路由与降级 | Router、决策矩阵、徽标、异常演练（F4、F5） | ✅ 已完成（真机验收通过） |
| M5 生成式 UI | Intent 协议、6 组件、约束解码、兜底（F6） | ✅ 已完成（真机验收通过） |
| M6 推理优化与看板 | Benchmark 看板、上下文压缩、KV 量化开关（F7、F8、F9） | ✅ 已完成（真机验收通过） |
| M7 打磨 | 弱网/中断/前后台全场景回归、UI 统一 | ⏳ 未开始 |
| M8 开源发布 | README（架构图+实测表+GIF）、演示视频、tag v0.1 | ⏳ 未开始 |

## 功能清单

### 已完成（M1–M6）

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
  - 与端侧引擎共同实现 `InferenceEngine`，通过 `getEngineById` 统一调用；对话页顶部可手动切换「自动 / 端侧 / 云端」（生成中禁用）。
- **路由与徽标（F4）**
  - 规则意图分类 `intentClassifier`：隐私记录（记账/日记/提醒/金额等）→ `private_record`，复杂规划（规划/行程/对比/推荐等）→ `complex_plan`，其余 `daily_qa`；隐私优先。
  - 纯函数决策矩阵 `routingRules.decideRoute` 严格按 PRD 4.1 优先级：手动指定（`manual_override`）→ 离线端侧（`offline_local`）→ 隐私强制端侧（`privacy_local`）→ 复杂任务云端（`complexity_cloud`）→ 低内存设备云端（`fallback_cloud`）→ 默认端侧优先，端侧不可用且云端可用时回落云端；双引擎均不可用给出可读业务错误。
  - 基于 `expo-network` 监听并实时探测网络状态（Wi-Fi / 蜂窝 / 离线），基于 `expo-device` 读取 `Device.totalMemory` 判断 4GiB 低内存设备。
  - 每条 assistant 消息展示引擎徽标（端侧/云端）与 `reason` 中文文案；自动模式顶部展示网络与双引擎就绪状态。
- **双向降级（F5）**
  - `InferenceRouter` 统一编排决策与执行：端侧异常/首 token 超时（15s，仅非隐私意图）、云端异常/超时（30s）自动降级重试一次，目标引擎可用时分别标记 `fallback_cloud` / `fallback_local`。
  - 降级切换引擎时清空上一次半成品输出，最终只保留一条完整回复，不丢字不重复；降级也失败时返回包含两次失败摘要的可读错误。
  - 隐私意图（`private_record`）端侧不可用或失败时绝不降级云端；停止生成/前后台释放等取消操作不触发降级；单次请求指标来自最终执行引擎的真实采集。
- **生成式 UI（F6）**
  - `<ui_intent>` 协议与 Zod 校验：`parseIntentOutput` 依次剥离 `<ui_intent>` 标签、`JSON.parse`、Zod 校验，支持端侧约束解码/云端 JSON mode 的纯 JSON 对象；普通回复归一化为 `markdown` 意图并保留原文。
  - 规则规划 `planUiRequest`：记账/提醒 → `confirm_card`、账单统计 → `expense_chart`、天气 → `weather_card`、行程规划 → `itinerary_card`、对比/推荐 → `list_card`、其余 → 普通 `markdown`；多类命中取并集，结构化时始终允许 `markdown` 回落。
  - 系统提示词动态注入协议声明、允许类型字段说明与 JSON Schema（`buildSystemPrompt`）。
  - 引擎约束输出：端侧向 llama.rn 传 `response_format: { type: 'json_schema', json_schema: { schema } }`（内部转 GBNF 约束解码）；云端在结构化请求时传 `response_format: { type: 'json_object' }`，SSE/取消/指标语义不变。
  - 6 种组件与类型安全注册表：`MarkdownIntentView`、`ConfirmCard`、`ExpenseChartCard`、`ItineraryCard`、`ListCard`、`WeatherCard`；`GenerativeRenderer` 只按 `intent.type` 查表渲染，未知类型回退原文展示；新增组件只需扩展 `UIIntent` 与注册表，不改渲染器。
  - 校验失败处理：路由层每次尝试成功后校验，失败记录一次 `intent_parse_fail`（已持久化到基准数据文件并在看板展示）并按路由矩阵降级一次；隐私意图绝不降级云端；最终仍失败时保留已生成原文并返回 `intentFallback`，对话页展示原文 Markdown 与「结构化解析失败，已回退原文展示」提示，不崩溃不白屏。
  - 对话页：结构化流式阶段显示「正在生成结构化卡片…」占位，完成后渲染卡片；普通回复流式逐 token 展示并渲染 Markdown；空会话提供覆盖 6 种组件的快捷示例指令。
- **推理优化与基准看板（F7、F8、F9）**
  - 推理参数实验：设置页可切换 KV Cache q8_0 / f16、`n_ctx`（2048 / 4096 / 8192）与 temperature（0.2 / 0.5 / 0.7 / 1.0），持久化到 `settings/inference.json`；KV / `n_ctx` 在加载端侧模型时生效，已加载时提供「重新加载端侧模型应用参数」按钮（生成中禁用）；temperature 下一次请求生效。
  - Benchmark 看板：每次真实完成的主对话与上下文摘要请求自动落库到 `<documentDirectory>/benchmark/metrics.json`（记录上限 500 条，`intent_parse_fail` 上限 200 条，启动恢复、重启保留）；记录设备型号/系统版本/总内存/采集时间、真实 TTFT、tok/s、总耗时、prompt/completion tokens、温度与端侧生效参数；看板按引擎分组展示，端侧另展示真实模型加载耗时、模型文件大小与进程内存；支持同一 prompt 参数前后对比、最近记录、`intent_parse_fail` 明细、清空数据与空态，不预置任何数字。
  - 进程内存采集：新增本地 Expo 原生模块 `modules/duomind-memory`（不引入第三方依赖），iOS 用 `task_info` 读取 `resident_size`、Android 读取 `/proc/self/status` 的 `VmRSS`；读取失败时 `memoryMb` 留空并在看板标注「未采集」，不估算不编造。内存口径为进程常驻内存（含 GGUF mmap 文件页与 App 本身；iOS 不用 `phys_footprint`，因其不统计 clean 文件映射页会明显低估模型占用）。
  - 上下文压缩：发送前统计上下文 token（端侧模型已加载用本地分词器真实计数，未加载用保守启发式估算），达到当前 `n_ctx` 70% 且存在可压缩旧消息时自动生成摘要，摘要提示词要求保留金额、数量、日期、时间、地点、人名、待办、物品与结论等关键实体；保留最近 4 条消息，二次压缩合并已有摘要；摘要请求不会递归触发压缩。当前输入或历史含 `private_record` 隐私意图时摘要请求强制端侧且绝不降级云端；摘要失败/取消有可读提示与回退，不阻塞主对话；对话页展示压缩中状态、可展开摘要与上下文 token 用量。
  - 隐私会话粘性：会话历史中出现过隐私记录后，后续追问（如「总花销多少」「上个月花了多少」）无论是否命中隐私关键词，主对话与摘要请求均按 `private_record` 强制端侧、不降级云端，手动云端模式也不得把隐私历史发往云端；端侧模型未加载时返回可读错误并引导加载端侧模型。

### 后续里程碑

- **M7**：弱网/中断/前后台全场景回归、UI 统一。
- **M8**：开源发布（README 架构图+真机实测表+GIF、3 分钟演示视频、tag v0.1）。
- **P1 剩余**：会话持久化（双份存储）、首次启动演示引导页。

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

当前已实现：表现层（对话页、模型页、基准页、设置页、`EngineBadge`）、`useChatStore` / `useModelStore` / `useSettingsStore`、`useModelLifecycle`、路由层（`intentClassifier`、`routingRules`、`InferenceRouter`）、`LocalEngine`、`CloudEngine`（`engines/index.ts` 统一入口）、`ModelManager`、`modelCatalog`、`services/settingsStorage`、`services/inferenceSettingsStorage`、`services/processMemory`、`services/network`、`services/deviceCapability`、生成式 UI（`generative-ui/protocol`、`intentPlanner`、`prompt`、`registry`、`GenerativeRenderer`、6 种组件）、上下文压缩（`context/contextCompressor`）、基准数据与看板（`benchmark/metrics`、`benchmark/useBenchmarkStore`）以及本地原生模块 `modules/duomind-memory`。

约束：

- `llama.rn` 只允许出现在 `src/model/ModelManager.ts`（`initLlama`）与 `src/engines/LocalEngine.ts`（`context`）。
- 引擎层、模型层、路由层不 import 任何 React 组件；表现层不直接 import `llama.rn`。
- 公共类型集中在 `src/engines/types.ts`，引擎统一实现 `InferenceEngine` 接口。

### 目录结构

```
src/
├── benchmark/
│   ├── metrics.ts      # 请求指标记录、聚合纯函数与 benchmark/metrics.json 持久化
│   └── useBenchmarkStore.ts # 基准数据 Zustand 快照镜像
├── components/        # 统一错误/提示组件、EngineBadge 引擎徽标
├── context/
│   └── contextCompressor.ts # token 估算、70% 阈值压缩、摘要提示词与请求历史构建
├── engines/
│   ├── types.ts        # InferenceEngine 接口、路由与共享类型（含 CloudConfig、InferenceSettings、UIIntent）
│   ├── index.ts        # getEngineById 统一引擎入口
│   ├── LocalEngine.ts  # llama.rn 端侧封装（含 JSON Schema 约束解码、真实进程内存采集）
│   └── CloudEngine.ts  # OpenAI 兼容 SSE 云端封装（expo/fetch，JSON mode）
├── generative-ui/
│   ├── protocol.ts     # UIIntent Zod 校验、输出解析与 JSON Schema 生成
│   ├── intentPlanner.ts # 规则识别结构化请求与允许类型
│   ├── prompt.ts       # 动态系统提示词（协议声明 + Schema）
│   ├── registry.tsx    # UIIntent['type'] → 组件注册表
│   ├── GenerativeRenderer.tsx # 按 type 查表渲染与未知类型兜底
│   └── components/     # Markdown / Confirm / ExpenseChart / Itinerary / List / Weather
├── hooks/
│   ├── useModelLifecycle.ts # AppState 前后台模型生命周期
│   └── useNetworkStatus.ts  # 网络状态订阅（界面展示）
├── model/
│   ├── modelCatalog.ts  # 模型清单（URL/版本/大小/SHA-256/镜像）
│   └── ModelManager.ts  # 下载、校验、暂停恢复、按参数加载、释放、分词计数
├── navigation/        # React Navigation（Native Stack + Bottom Tabs）
├── router/
│   ├── intentClassifier.ts # 规则意图与隐私分级
│   ├── routingRules.ts     # 路由决策矩阵与降级可行性纯函数
│   ├── InferenceRouter.ts  # 决策 → 执行 → 超时/异常/Schema 失败降级一次
│   └── routeLabels.ts      # 路由原因与意图中文文案
├── screens/           # Chat / Model / Benchmark / Settings
├── services/
│   ├── settingsStorage.ts       # 云端配置持久化（Key 走安全存储）
│   ├── inferenceSettingsStorage.ts # 推理参数持久化（settings/inference.json）
│   ├── processMemory.ts         # 封装本地原生内存模块
│   ├── network.ts               # expo-network 网络监听与探测
│   └── deviceCapability.ts      # expo-device 内存等级判定
├── store/             # useChatStore / useModelStore / useSettingsStore
└── utils/             # 错误归一化、格式化
modules/
└── duomind-memory/    # 本地 Expo 原生模块：iOS resident_size / Android VmRSS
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
| 网络与设备能力 | `expo-network`（网络类型监听/探测）、`expo-device`（总内存判定低内存） |
| 状态管理 | Zustand |
| 导航 | React Navigation（Native Stack + Bottom Tabs） |
| 结构化校验 | Zod |
| Markdown 渲染 | `react-native-markdown-display`（PRD 选型，纯 JS） |
| 文件下载 | expo-file-system（legacy `createDownloadResumable` + 新 API `File.digest`） |
| 进程内存采集 | 本地 Expo 原生模块 `modules/duomind-memory`（无第三方依赖；iOS `resident_size` / Android `VmRSS`） |

### 内置模型清单

| 模型 | 量化 | 版本 | 精确大小 | SHA-256 | 来源 |
|---|---|---|---|---|---|
| Qwen3.5-2B（主力） | Q4_K_M | 1.0.0 | 1280835840 B（约 1.22 GB） | `aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223` | `unsloth/Qwen3.5-2B-GGUF` |
| Qwen3-1.7B（低端兜底） | Q4_K_M | 1.0.0 | 1107409472 B（约 1.06 GB） | `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897` | `unsloth/Qwen3-1.7B-GGUF` |

> 模型文件不入 Git，运行时从 hf-mirror 下载；模型页支持修改下载地址。

## 真机 Benchmark 表

> **口径说明**：以下全部数字来自 `iPhone 15 Pro Max`（iOS 27.2.1，设备总内存 7656 MB）真机实测，由 App 基准看板自动落库到 `Documents/benchmark/metrics.json` 后导出整理，未做任何估算或美化；表格标注模型与量化级别、KV Cache / n_ctx / temperature、采样次数与采集时间。
>
> 内存口径：端侧请求完成后由本地原生模块读取进程常驻内存（iOS `resident_size` / Android `VmRSS`），包含 GGUF mmap 文件页与 App 本身常驻页。首轮验收使用 `phys_footprint` 时读数仅 459–672 MB（明显低于 1211 MB 模型文件），已改为 `resident_size` 并在真机重装复测：q8_0/4096 读数 **1750.7 MB**、f16/2048 读数 **1778.3 MB**，与模型文件量级一致；下表中旧口径行已标注，未重测的小节如实标注。读取失败标注「未采集」，不估算。

### 端侧推理（真机实测，Qwen3.5-2B / Q4_K_M，模型文件约 1211 MB）

| 设备型号 | 系统版本 | 参数设置 | 场景 / prompt | 采样次数 | 平均 TTFT | 平均生成速度 | 平均总耗时 | prompt / completion tokens | 模型加载耗时 | 内存占用（resident_size） | 采集时间 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache q8_0 · n_ctx 4096 · temp 0.7 | 用三句话解释 KV Cache | 1 | 165 ms | 29.67 tok/s | 2583 ms | 38 / 72 | 247 ms | 未重测（旧口径 phys_footprint 459.2 MB） | 2026-12-26 01:39:47 |
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache f16 · n_ctx 2048 · temp 0.5 | 用三句话解释 KV Cache（同一 prompt 对比） | 1 | 906 ms | 30.21 tok/s | 3349 ms | 127 / 74 | 251 ms | 未重测（旧口径 phys_footprint 480.2 MB） | 2026-12-26 01:40:21 |
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache q8_0 · n_ctx 4096 · temp 0.7 | 看看我这个月花了多少，生成支出图表 | 1 | 1183 ms | 29.89 tok/s | 5423 ms | 440 / 127 | 252 ms | 1750.7 MB | 2026-12-26 02:02:43 |
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache f16 · n_ctx 2048 · temp 0.5 | 看看我这个月花了多少，生成支出图表 | 1 | 1586 ms | 30.60 tok/s | 5727 ms | 587 / 127 | 247 ms | 1778.3 MB | 2026-12-26 02:03:20 |
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache f16 · n_ctx 2048 · temp 0.5 | 多轮记账「记一笔 午饭 35 元」（随上下文增长） | 9 | 583.67 ms（单次 316–1231 ms） | 28.07 tok/s | 2719.33 ms | 818 / 65 | 1410 ms | 未重测（旧口径 phys_footprint 均值 565.6 MB） | 2026-12-26 01:53:08 ~ 01:54:17 |
| iPhone 15 Pro Max | iOS 27.2.1 | KV Cache f16 · n_ctx 2048 · temp 0.2 | 上下文压缩摘要请求（`kind=summarize`） | 2 | 2668 ms（2492 / 2844） | 27.57 tok/s | 4866 ms | 966 / 61.5 | 830.5 ms（251 / 1410） | 未重测（旧口径 phys_footprint 均值 516.7 MB） | 2026-12-26 01:44:10、01:55:10 |

补充说明：
- 同一 prompt「用三句话解释 KV Cache」两组参数的真实 tok/s 已落库并在看板「同一 Prompt 参数对比」中分组；第 2 组 prompt tokens 更高是因为请求时已带入了更多对话上下文（127 vs 38），属于真实请求差异，未人为对齐。
- 内存口径复测使用同一 prompt「看看我这个月花了多少，生成支出图表」各发送 1 次：q8_0/4096 为 1750.7 MB、f16/2048 为 1778.3 MB；两组 prompt tokens 不同（440 vs 587）且 n_ctx 不同（4096 vs 2048），内存差异不能单独归因于 KV 量化，仅如实记录单次样本。
- 该次验证中 9 次重复记账的 TTFT 随 prompt tokens 从 478 增长到 1243 而上升（316 → 541 ms），第 1 次 1231 ms 为冷启动/首次带较长 prompt 波动；全部为真机原始记录。
- 端侧模型加载耗时 247–1410 ms 随加载场景差异（冷/热、重新加载），同样按看板真实值记录。

### 云端推理（真机实测，OpenAI 兼容端点：阿里云百炼 `qwen4-35b-a3b`）

| 设备型号 | 系统版本 | 模型 / 端点 | 场景 / prompt | 采样次数 | TTFT | 生成速度 | 总耗时 | prompt / completion tokens | 采集时间 |
|---|---|---|---|---|---|---|---|---|---|
| iPhone 15 Pro Max | iOS 27.2.1 | qwen4-35b-a3b（百炼兼容模式） | 查看花销 | 1 | 2900 ms | 1518.62 tok/s | 3276 ms | 795 / 571 | 2026-12-26 01:45:23 |

> 云端无模型加载耗时与进程内存指标；生成速度与 token 数来自服务端 `usage` 真实返回值。该记录发生于修复隐私会话粘性之前（隐私追问路由缺陷已修复，修复后端侧未加载时不再走云端）。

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

> M3 新增原生模块 `expo-secure-store`，M4 新增 `expo-network` 与 `expo-device`：从旧版本升级依赖后必须重新执行 `npx expo run:ios` / `npx expo run:android` 编译 dev client，仅重启 Metro 无法加载这些原生模块。
>
> M5 新增的 `react-native-markdown-display` 为纯 JS 依赖，执行 `npm install` 后重启 Metro 即可，无需重新编译原生工程。
>
> M6 新增本地原生模块 `modules/duomind-memory`（Expo 本地模块，自动链接）：升级后需在 `ios/` 执行 `pod install` 并重新执行 `npx expo run:ios`（Android 侧需重新执行 `npx expo run:android`）编译 dev client，仅重启 Metro 无法加载该原生模块。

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

### 生成式 UI 示例指令

对话页空态内置快捷示例，也可手动输入以下指令触发 6 种组件（需满足对应引擎路由条件）：

| 组件 | 示例指令 | 说明 |
|---|---|---|
| `confirm_card` | 记一笔午饭 35 元 / 提醒我明天 10 点开会 | 隐私意图强制端侧，确认/取消仅为本地演示状态 |
| `expense_chart` | 看看我这个月花了多少，生成支出图表 | 展示分类金额、按占比条形图与合计 |
| `weather_card` | 今天上海天气怎么样 | 展示城市、温度、天气状况与提示 |
| `itinerary_card` | 帮我规划上海周末两日游 | 复杂任务联网且云端已配置时走云端 |
| `list_card` | 对比一下这两款耳机 | 标题 + 条目列表（说明可选） |
| `markdown` | 用三句话解释 KV Cache | 普通 Markdown 渲染 |

结构化请求在端侧走 llama.rn JSON Schema → GBNF 约束解码，在云端走 OpenAI 兼容 JSON mode；客户端统一经标签剥离、`JSON.parse`、Zod 校验后渲染。任一步失败会记录 `intent_parse_fail` 并按路由矩阵降级一次（隐私意图不降级云端），最终仍失败则展示原文 Markdown 与兜底提示。

### 推理参数实验与基准看板

- 在「设置」页「推理参数实验」区块可切换 KV Cache q8_0 开关、`n_ctx`（2048 / 4096 / 8192）与 temperature（0.2 / 0.5 / 0.7 / 1.0）。
- KV Cache 与 `n_ctx` 在加载端侧模型时生效：修改后若模型已加载，点击「重新加载端侧模型应用参数」释放旧上下文并按新参数重新加载；temperature 对下一次对话请求立即生效。
- 「基准」页会自动展示本机真实请求落库的数据：按端侧/云端分组统计真实 TTFT、有效 tok/s、总耗时、prompt/completion tokens，端侧另展示模型加载耗时、模型文件大小与进程内存（读取失败标注「未采集」）。
- 同一 prompt 参数对比：用同一指令在不同参数下各发送一次，基准页「同一 Prompt 参数对比（端侧）」会按参数签名汇总显示各自真实 tok/s，便于比较参数前后变化。
- 基准数据文件 `<documentDirectory>/benchmark/metrics.json` 最多保留 500 条记录与 200 条 `intent_parse_fail` 事件，重启后保留；可在基准页清空。

### 上下文压缩

- 每次发送前统计上下文 token 数：端侧模型已加载时使用 llama.rn 本地分词器真实计数，未加载时使用 CJK 1 字≈1 token、ASCII 4 字符≈1 token 的保守估算；达到当前生效 `n_ctx` 的 70% 且存在可压缩旧消息时自动生成摘要。
- 压缩保留最近 4 条消息，更早消息（含已有摘要合并）交给当前模型压缩，提示词要求保留金额、数量、日期、时间、地点、人名、待办、物品与结论等关键实体；界面仍保留原始消息，请求历史改为「摘要 + 最近消息」。
- 隐私会话粘性与保护：当前输入命中隐私记录（含「花销」「花费」「消费」等财务词），或会话历史中出现过隐私记录时，主对话与摘要请求均强制端侧、绝不降级云端，手动云端模式也不得发送隐私内容；端侧模型未加载时会给出「该指令属于隐私记录，强制使用端侧模型」的可读错误，不会改走云端。非隐私历史且端侧不可用时，摘要失败仍按回退逻辑仅携带最近消息继续回答并提示。
- 对话页状态区展示上下文 token 用量与阈值（标注分词器计数或估算）以及压缩中状态，可展开/收起摘要文本；摘要请求在基准页以独立「摘要」记录统计，不混入对话引擎分组。

### 首次体验流程

1. 打开「模型」页，选择模型并点击「下载模型」，等待进度完成与 SHA-256 校验通过。
2. 点击「加载模型」，等待 llama.cpp 初始化完成（首次加载可能需要数十秒）。
3. 回到「对话」页（默认「自动」模式），输入「用三句话解释 KV Cache」发送，查看流式输出、端侧徽标与「隐私/默认 · 端侧优先」文案及真实指标。
4. 联网输入「帮我规划上海周末两日游」应路由云端并显示「云端 · 复杂任务 · 云端优先」；输入「记一笔午饭 35 元」应强制端侧并显示「端侧 · 隐私/默认 · 端侧优先」（需先完成第 6 步云端配置）。
5. 生成中可「停止生成」；切到后台再回前台会自动释放并重新加载模型。
6. 打开「设置」页，点击「百炼预设」或手动填写端点/模型，输入你自己的 API Key 并点击「保存配置」；端点与模型保存在本地配置，Key 仅写入系统安全存储。
7. 在「模型」页卸载模型后回到对话页（自动模式、联网、云端已配置）发送普通问题，应自动降级云端并显示「云端 · 端侧失败 · 自动降级云端」；填入错误 Key 且端侧已加载时触发云端失败，应自动降级端侧并显示「端侧 · 云端失败 · 自动降级端侧」。
8. 下载完成后开启飞行模式，可验证端侧离线多轮对话（徽标显示「端侧 · 离线 · 端侧可用」）。
9. 顶部或设置页可手动切换「自动 / 端侧 / 云端」，手动模式徽标显示「手动指定」。
10. M5 验收：使用空态快捷示例或按上表分别输入 6 类指令，观察确认卡片、支出图表、天气卡片、行程卡片、列表卡片与 Markdown 渲染；结构化流式阶段显示「正在生成结构化卡片…」占位；`intent_parse_fail` 仅在解析失败时输出警告日志（`[duomind] intent_parse_fail ...`）并展示原文兜底。
11. M6 参数对比验收：在「设置」页保持默认（KV q8_0、`n_ctx=4096`、temperature 0.7），到「对话」页发送固定指令「用三句话解释 KV Cache」，打开「基准」页查看端侧分组的真实 TTFT、tok/s、总耗时、token 数、模型加载耗时、模型文件大小与进程内存。
12. 回到「设置」页切换 KV Cache 为 f16、`n_ctx=2048`、temperature 0.5，点击「重新加载端侧模型应用参数」等待加载完成，再到「对话」页发送同一指令「用三句话解释 KV Cache」，在「基准」页「同一 Prompt 参数对比（端侧）」中应看到该 prompt 下两组参数的真实 tok/s 对比。
13. M6 压缩验收：设置 `n_ctx=2048`（70% 阈值约 1433 tokens），进行多轮对话并加入金额、日期等关键信息，观察对话页上下文用量达到阈值后出现「正在压缩早期上下文…」与压缩完成提示；点击「查看摘要」确认摘要保留金额/日期等关键实体，继续追问金额或日期验证不丢失。
14. 隐私压缩验收：让历史包含「记一笔午饭 35 元」等隐私记录并触发压缩；随后卸载端侧模型，再问「总花销多少」等追问，应因隐私会话粘性被判定为隐私记录并强制端侧，界面提示需加载端侧模型，**不得**走云端、云端不应收到摘要或历史内容；若端侧模型已加载，则继续在端侧回答并保留花销卡片。
15. 持久化验收：杀掉 App 进程后重启，打开「基准」页确认历史记录与 `intent_parse_fail` 仍在；点击「清空基准数据」确认后回到空态。

## 已知限制

- 会话持久化（F10）与首次启动演示引导页（F11）尚未实现；当前仅基准数据与推理/云端配置持久化。
- 生成式 UI 的结构化触发依赖规则规划 `planUiRequest`（记账/提醒、支出统计、天气、行程、对比推荐），未命中规则的请求按普通 Markdown 返回；小模型在复杂 Schema 下仍可能输出不合法内容，此时会走云端降级或原文兜底。
- 隐私意图（`private_record`）端侧不可用、执行失败或 Schema 校验失败时不会降级云端，仅展示原文兜底；会话历史出现过隐私记录后，后续追问会延续隐私分级，主对话与摘要均强制端侧且手动云端模式也不发送隐私历史；端侧未加载时直接给出需加载端侧模型的错误，不做云端回退。
- 低内存设备判定阈值为设备总内存 ≤ 4 GiB；`expo-device` 无法读取总内存时保守按 `ok` 处理。
- 首 token 超时阈值为端侧普通请求 15s、端侧结构化请求 60s（system prompt 含 UI 协议与 Schema，prefill 较慢）、云端 30s。
- 云端 token 数与生成速度仅在服务端返回 `usage` 时展示，否则显示为 0；云端结构化请求使用 `response_format: { type: 'json_object' }` + 系统提示词 Schema 约束，不保证所有兼容端点都支持 JSON mode（不支持时会返回可读错误并按路由降级）。
- 推理参数：`n_ctx` 仅支持 2048 / 4096 / 8192，temperature 仅支持 0.2 / 0.5 / 0.7 / 1.0 预设；KV Cache 与 `n_ctx` 修改后必须重新加载端侧模型才能生效；temperature 下一次请求生效。
- 上下文压缩：未加载端侧模型时 token 计数为启发式估算（非真实分词）；摘要请求不递归触发压缩；压缩返回空摘要或失败时回退为仅携带最近 4 条消息继续回答；会话界面仍展示原始消息，摘要仅存储在当前进程内（随清空会话重置）。
- 进程内存为进程级常驻内存（iOS `resident_size` / Android `VmRSS`），包含模型 mmap 文件常驻页与 App 本体占用，不是单独模型内存；读取失败看板标注「未采集」；Android 原生模块代码已实现但本机无 Android SDK，尚未完成 Android 真机/编译验证。
- 后台自动释放模型仅在模型已加载驻留时触发；下载/加载中间态切后台不会硬打断。
- iOS 模拟器不支持 llama.rn 的 Metal 后端，不能作为端侧推理性能与 GPU 能力验收环境。

## License

MIT
