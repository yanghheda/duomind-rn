# DuoMind 项目 PRD（AI Agent 执行版）

> 项目代号：**DuoMind**（建议 GitHub 仓库名 `duomind-rn`）
> 文档定位：面向 AI 编程 Agent 的工程执行文档，需求只写到「可验收」粒度，不含市场/商业内容
> 技术事实核实日期：2026-12-13（llama.rn 0.13.x 时代，RN New Architecture 为硬性要求）

---

## 1. 项目背景与目标

### 1.1 一句话定义

基于 React Native（Expo + New Architecture）的**端云双引擎生成式 AI 助手**：端侧通过 llama.rn 运行量化小模型，保障隐私与离线可用；云端大模型保障复杂任务质量；路由层按隐私级别、网络状态与设备能力自动决策引擎；模型以约束解码输出结构化 UI Intent，驱动客户端动态渲染。

### 1.2 Demo 人设与场景

产品壳：**隐私优先的个人 AI 生活助手**，覆盖三类场景——

| 场景 | 示例指令 | 预期引擎 | 生成式 UI |
|---|---|---|---|
| 隐私记录（离线可用） | "记一笔午饭 35 元"、"写段今天的日记"、"提醒我明天 10 点开会" | 强制端侧 | 确认卡片、图表卡 |
| 日常问答 | "用三句话解释 KV Cache" | 端侧优先 | Markdown |
| 复杂规划 | "帮我规划上海周末两日游"、"对比一下这两款耳机" | 云端 | 行程卡、列表卡 |

工具数据（账单、天气、行程等）一律使用**本地 mock 数据**，不接真实业务后端。

### 1.3 项目目标（严格对应 JD 加分项四个关键词）

| 编号 | 目标 | 验收标志 |
|---|---|---|
| G1 端侧模型部署 | App 内完成 GGUF 模型下载、加载、GPU 推理与内存生命周期管理 | 飞行模式下可完成完整多轮对话 |
| G2 推理优化 | 量化模型 + KV Cache 量化 + 流式生成 + 上下文压缩，内置基准看板 | Benchmark 页展示真机实测 TTFT、tok/s、加载耗时、内存 |
| G3 端云协同 | 统一引擎接口 + 路由决策矩阵 + 双向降级，UI 无感知切换 | 每条消息展示「端侧/云端」徽标与路由原因，断网/杀模型可自动切换 |
| G4 生成式 UI | 约束解码输出 UI Intent，组件注册表动态渲染 | 至少 6 种动态组件，schema 校验失败有兜底 |

> 注：上表为完整版目标，全部纳入第 7 节 10 工作日里程碑计划执行与验收。

### 1.4 非目标（Non-Goals，防止范围蔓延）

- 不做账号体系与自建后端；云端直连 OpenAI 兼容协议 API，Key 在设置页本地配置
- 不上架应用商店、不做模型训练/微调、不做 Web/小程序端
- 不追求多模型同时驻留内存，同一时刻只保留一个端侧推理上下文

---

## 2. 技术选型（含硬约束）

| 类别 | 选型 | 约束与理由 |
|---|---|---|
| 跨端框架 | Expo（dev client，**禁用 Expo Go**）+ React Native New Architecture | llama.rn v0.10+ 仅支持新架构；Expo Go 无法加载原生模块 |
| 语言 | TypeScript（strict 模式） | 不允许 any 兜底，外部 SDK 边界除外且必须集中封装 |
| 端侧推理 | `llama.rn` ^0.13（llama.cpp 的 JSI 绑定，Metal / OpenCL） | 走 JSI 不经 Bridge；安装后需 `expo-build-properties` + config plugin |
| 端侧模型 | 主力 `Qwen3.5-2B-GGUF` Q4_K_M；低端兜底 `Qwen3-1.7B-GGUF` Q4_K_M | 运行时下载（国内走 hf-mirror 镜像），**不打包进 App**；按版本号分目录存储 |
| 云端推理 | OpenAI 兼容协议（DeepSeek / 通义千问均可），fetch + ReadableStream 实现 SSE | 端点与 Key 可在设置页配置 |
| 状态管理 | Zustand（按 store 切片） | 与既有技能栈一致 |
| 导航 | React Navigation（Native Stack + Bottom Tabs） | 不引入 expo-router |
| 结构化校验 | Zod | UI Intent 与路由配置的运行时校验 |
| 文件下载 | expo-file-system `createDownloadResumable` | 支持进度回调与断点恢复 |
| Markdown | react-native-markdown-display（或同类） | 流式增量渲染 |

**禁止事项：** 禁止用假数据/mock 绕过真实推理；禁止编造 Benchmark 数字；禁止一次性生成全量代码，必须按里程碑增量交付且每阶段可运行。

---

## 3. 系统架构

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

### 3.1 目录结构

```
duomind-rn/
├── src/
│   ├── engines/
│   │   ├── types.ts            # InferenceEngine 接口与共享类型
│   │   ├── LocalEngine.ts      # llama.rn 封装
│   │   └── CloudEngine.ts      # SSE 封装
│   ├── model/
│   │   ├── modelCatalog.ts     # 模型清单（url/版本/大小/镜像）
│   │   └── ModelManager.ts     # 下载、校验、加载、释放
│   ├── router/
│   │   ├── intentClassifier.ts # 意图与隐私分级（规则优先，可换模型分类）
│   │   ├── routingRules.ts     # 决策矩阵纯函数
│   │   └── InferenceRouter.ts  # 编排：决策→执行→降级
│   ├── generative-ui/
│   │   ├── protocol.ts         # UIIntent 联合类型 + Zod schema
│   │   ├── registry.tsx        # type → Component 注册表
│   │   ├── GenerativeRenderer.tsx
│   │   └── components/         # 6 种动态组件
│   ├── benchmark/
│   │   ├── metrics.ts          # 指标采集与归一化
│   │   └── useBenchmarkStore.ts
│   ├── store/                  # chatStore / settingsStore 切片
│   ├── screens/
│   ├── services/network.ts     # 网络状态监听
│   └── utils/
├── docs/
├── PRD.md
└── README.md
```

---

## 4. 核心接口定义（Agent 必须严格遵守）

```ts
// src/engines/types.ts
export type EngineId = 'local' | 'cloud';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface StreamChunk { delta: string; done: boolean }

export interface InferenceMetrics {
  engine: EngineId;
  model: string;
  ttftMs: number;          // 首 token 耗时
  totalMs: number;         // 整次请求总耗时
  tokensPerSec: number;    // 生成阶段吞吐
  promptTokens: number;
  completionTokens: number;
  memoryMb?: number;       // 仅端侧可得
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  responseSchema?: object; // UI Intent 的 JSON Schema
}

export interface InferenceEngine {
  readonly id: EngineId;
  isReady(): Promise<boolean>;
  chat(
    messages: ChatMessage[],
    options: ChatOptions,
    onChunk: (chunk: StreamChunk) => void,
  ): Promise<{ text: string; metrics: InferenceMetrics }>;
  abort(): Promise<void>;
}
```

```ts
// src/router/routingRules.ts
export type RouteReason =
  | 'offline_local'        // 离线，只能端侧
  | 'privacy_local'        // 隐私意图，强制端侧
  | 'complexity_cloud'     // 复杂任务，云端质量优先
  | 'manual_override'      // 用户手动指定
  | 'fallback_cloud'       // 端侧失败/校验失败降级云端
  | 'fallback_local';      // 云端失败降级端侧

export interface RouteContext {
  network: 'wifi' | 'cellular' | 'none';
  localReady: boolean;
  memoryLevel: 'low' | 'ok';
  userOverride: 'auto' | 'local' | 'cloud';
  intent: 'private_record' | 'daily_qa' | 'complex_plan';
}

export interface RouteDecision {
  engine: EngineId;
  reason: RouteReason;
}
```

```ts
// src/generative-ui/protocol.ts
export type UIIntent =
  | { type: 'markdown'; content: string }
  | { type: 'confirm_card'; action: string; title: string; payload: Record<string, unknown> }
  | { type: 'expense_chart'; title: string; items: { category: string; amount: number }[] }
  | { type: 'itinerary_card'; destination: string; days: { day: number; title: string; items: string[] }[] }
  | { type: 'list_card'; title: string; items: { title: string; desc?: string }[] }
  | { type: 'weather_card'; city: string; temp: number; condition: string; tips: string };
```

### 4.1 路由决策矩阵（routingRules 必须实现的纯函数规则）

| 条件（按优先级自上而下） | 决策 | reason |
|---|---|---|
| 用户手动指定引擎且该引擎可用 | 指定引擎 | manual_override |
| network=none 且端侧就绪 | local | offline_local |
| intent=private_record 且端侧就绪 | local（即使联网） | privacy_local |
| intent=complex_plan 且联网 | cloud | complexity_cloud |
| memoryLevel=low 且非隐私意图且联网 | cloud | fallback_cloud |
| 其余默认 | local（端侧优先，省成本护隐私） | privacy_local 同源默认 |
| 执行期：端侧超时/异常/Schema 校验失败，且联网 | cloud 重试一次 | fallback_cloud |
| 执行期：云端超时/异常，且端侧就绪 | local 重试一次 | fallback_local |
| 两个引擎都不可用 | 抛出带可读文案的业务错误，UI 引导排查 | — |

### 4.2 生成式 UI 协议要点

1. 系统提示词声明：普通回复输出 markdown；需要结构化交互时输出符合 `UIIntent` JSON Schema 的单个 JSON 对象，并用 `<ui_intent>...</ui_intent>` 包裹。
2. 端侧：调用 `completion` 时传 `response_format`（llama.rn 内部转 GBNF 约束解码），从机制上保证 JSON 合法；云端：使用 JSON mode / tool_calls。
3. 客户端先剥标签 → `JSON.parse` → Zod 校验 → 查注册表渲染；任一步失败：保留原文 Markdown 展示 + 记录一次 `intent_parse_fail` 指标 + 按路由矩阵触发降级重试。
4. 注册表是 `Record<UIIntent['type'], React.ComponentType<any>>`，新增组件只需注册，不改渲染器。

---

## 5. 功能需求与验收标准

### P0（MVP 必须全部完成）

| ID | 功能 | 验收标准（DoD） |
|---|---|---|
| F1 | 模型管理 | 模型列表展示大小/版本；下载有进度条、可暂停恢复、SHA-256 校验失败自动重下；按版本号分目录；加载/卸载状态可见 |
| F2 | 端侧流式对话 | 真机逐 token 流式输出；可停止生成；切后台自动 release 模型、回前台重新加载；飞行模式全流程可用 |
| F3 | 云端流式对话 | SSE 逐字渲染；AbortController 可中断；端点/Key 配置页可保存；与端侧实现同一接口 |
| F4 | 路由与徽标 | 每条 assistant 消息显示引擎徽标 + reason 文案；断网、隐私指令、复杂指令三条路径实测决策正确 |
| F5 | 双向降级 | 手动制造端侧异常（卸载模型后提问）与云端异常（填错 Key），均自动切换且消息不丢失、不重复 |
| F6 | 生成式 UI | 6 种组件全部可由模型输出触发；构造非法 JSON 时走兜底不崩溃；注册表新增一个组件无需改渲染器 |
| F7 | 基准看板 | 每次请求自动落库一条指标；看板按引擎分组展示 TTFT、tok/s、总耗时、token 数；端侧另展示模型加载耗时与内存；数据标注设备型号与采集时间 |

### P1（有余力再做，排序即优先级）

| ID | 功能 | 验收标准 |
|---|---|---|
| F8 | 上下文压缩 | 对话 token 数达 n_ctx 70% 时自动 summarize，压缩后多轮上下文不丢关键实体（账单金额、行程日期） |
| F9 | 推理参数实验 | 设置页可切换 KV Cache q8_0 开关、n_ctx、temperature；同一 prompt 可对比参数前后 tok/s |
| F10 | 会话持久化 | assistant 消息双份存储：展示用清洗版 + 含标签原始版；杀进程后可恢复会话 |
| F11 | 演示引导页 | 首次启动三页引导：端侧能力、路由机制、生成式 UI，附「一键体验」脚本指令 |

---

## 6. 非功能指标（真机实测，禁止编造）

参考行业实测基线（Qwen3-1.7B Q4_K_M，1.1GB）：iPhone 14 Pro 级设备模型加载约 3s、TTFT 约 200ms、生成 14–16 tok/s、内存约 1.8GB；Galaxy S23 级设备 10–12 tok/s。

本项目要求：

1. 所有 Benchmark 数字必须来自至少一台真机实跑，README 标明设备型号、系统版本、模型与量化级别、采样次数。
2. 端侧首 token 体感 < 500ms（参考目标，达不到如实记录并分析原因，不许美化）。
3. 低端设备（4GB RAM）触发 low memory 策略：默认路由云端、切后台必释放模型。
4. 任何引擎错误不得导致白屏或崩溃，必须落到统一错误态组件。

---

## 7. 里程碑计划

当前执行 10 工作日完整版计划，第 5 节全部 P0/P1 功能按完整 DoD 验收。

### 7.1 完整版里程碑计划（10 工作日）

| 里程碑 | 工期 | 交付物 | 出口标准 |
|---|---|---|---|
| M1 工程初始化 | D1 | Expo 新架构工程、llama.rn 接入、真机跑通一次 `initLlama + completion` | 真机上看到端侧模型输出的一句话 |
| M2 模型层 + 端侧引擎 | D2–D3 | ModelManager、LocalEngine、基础聊天页 | F1、F2 达标 |
| M3 云端引擎 | D4 | CloudEngine、引擎接口归一、设置页 | F3 达标，两引擎可在同 UI 切换 |
| M4 路由与降级 | D5 | Router、决策矩阵、徽标、异常演练 | F4、F5 达标 |
| M5 生成式 UI | D6–D7 | Intent 协议、6 组件、约束解码、兜底 | F6 达标 |
| M6 推理优化与看板 | D8 | Benchmark 看板、上下文压缩、KV 量化开关 | F7、F8、F9 达标 |
| M7 打磨 | D9 | 弱网/中断/前后台全场景回归、UI 统一 | 无 P0/P1 缺陷，错误态全覆盖 |
| M8 开源发布 | D10 | README（架构图+实测表+GIF）、3 分钟演示视频、tag v0.1 | 他人按 README 可在 30 分钟内跑通 |

---

## 8. 编码规范

1. TS strict；函数组件 + Hooks；状态一律走 Zustand store，组件内不存跨页状态。
2. 引擎、模型层、路由层不允许 import 任何 React 组件；表现层不允许直接 import llama.rn。
3. 所有外部 SDK 调用集中在单一文件封装（llama.rn 只出现在 LocalEngine/ModelManager）。
4. 异步操作必须可取消（AbortSignal / 标志位），页面卸载后禁止 setState。
5. 命名：文件 camelCase（组件文件 PascalCase）；store 以 `useXxxStore` 命名；纯函数优先，副作用集中在 hooks 与 manager。
6. 每个模块顶部用注释说明职责边界；公共类型只放 `engines/types.ts` 与 `protocol.ts`。
7. Commit 遵循 `feat/fix/refactor/docs: 中文描述`，每个里程碑一个可回滚的提交组。

---

## 9. 演示与开源交付物清单

1. GitHub 仓库 `duomind-rn`：README 含架构图、路由决策表、真机 Benchmark 表、Demo GIF、快速开始（含 hf-mirror 配置说明）。
2. 3 分钟演示视频脚本：① 飞行模式端侧记账（隐私强制本地）→ ② 联网问旅行规划（自动云端 + 行程卡）→ ③ 展示消息徽标与路由原因 → ④ 手动杀模型触发降级 → ⑤ Benchmark 看板读数。
3. 源码中模型文件不入 Git（.gitignore），README 说明下载来源与版本。
4. 简历表述边界：定位为**个人开源作品**，所有数据标注真机实测口径，不得包装成公司上线项目或团队成果。

---

## 10. 风险与对策

| 风险 | 对策 |
|---|---|
| iOS 模拟器/Android 模拟器 GPU 能力不完整 | 必须真机开发调试；模拟器仅用于 UI 布局 |
| HuggingFace 国内网络受限 | modelCatalog 内置 hf-mirror.com 镜像地址并可切换 |
| 小模型 JSON 输出不稳定 | GBNF/JSON Schema 约束解码 + Zod 校验 + 云端降级，三层兜底 |
| 端侧占内存被系统杀 | AppState 监听切后台 release；low memory 设备默认云端路由 |
| llama.rn API 随版本变化 | 以安装版本官方 README/docs 为准，Agent 不确定时先查文档再写代码，禁止凭记忆臆造 API |
