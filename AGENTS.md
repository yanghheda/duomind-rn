# DuoMind Agent 协作说明

> 本文件面向参与本仓库开发的 AI Agent。唯一需求来源是根目录的 `PRD.md`，开工前必须完整阅读；本文件是执行约束与协作流程的摘要，与 PRD 冲突时以 PRD 为准。

## 1. 项目定位

- 项目：**DuoMind**（仓库 `duomind-rn`），基于 React Native 的端云双引擎生成式 AI 助手。
- 核心能力：端侧 llama.rn 量化模型推理、云端 OpenAI 兼容 SSE、路由决策与双向降级、约束解码生成式 UI、真机 Benchmark 看板。
- 当前执行计划：PRD 第 7 节「7.1 完整版里程碑计划（10 工作日）」的 M1–M8，第 5 节全部 P0/P1 功能按完整 DoD 验收。

## 2. 硬性约束（违反任一条视为不合格）

1. 技术栈以 PRD 第 2 节为准：Expo dev client（禁止 Expo Go）+ React Native New Architecture + TypeScript strict + llama.rn 0.13.x + Zustand + React Navigation + Zod。
2. 禁止用 mock / 假数据绕过真实推理；仅账单、天气、行程等业务工具数据允许本地 mock。
3. 禁止编造 Benchmark 数据；所有性能数字必须来自真机实跑，并标注设备型号、系统版本、模型与量化级别、采样次数。
4. 禁止一次性生成全量代码，必须按 M1–M8 里程碑增量交付，每阶段保持可安装、可运行、可回滚。
5. 禁止 `any` 兜底；外部 SDK 边界需要集中封装并说明原因。
6. 所有异步操作必须可取消（AbortSignal / 标志位）；页面卸载后禁止 setState；引擎错误必须落到统一错误态，不允许白屏、崩溃或未处理 Promise。
7. 不引入 PRD 技术选型表之外的新依赖；确有必要时先说明理由并等待用户确认。
8. 不擅自执行 commit、push 或修改原生工程配置；需要时先说明并等待用户确认。

## 3. 分层架构与依赖边界

依赖方向自上而下，禁止反向依赖：

- 表现层：`src/screens/`、`src/components/`、`src/navigation/`、生成式 UI 渲染器
- 路由层：`src/router/`（意图分类、决策矩阵、降级编排）
- 引擎层：`src/engines/LocalEngine.ts`、`src/engines/CloudEngine.ts`
- 模型层：`src/model/ModelManager.ts`、`src/model/modelCatalog.ts`

必须遵守：

- 引擎层、模型层、路由层不 import 任何 React 组件。
- 表现层不直接 import llama.rn。
- `llama.rn` 只允许出现在 `src/model/ModelManager.ts`（`initLlama`）和 `src/engines/LocalEngine.ts`（`context`）。
- 公共类型集中放在 `src/engines/types.ts` 与 `src/generative-ui/protocol.ts`，按模块需要再 re-export。
- 外部 SDK API 以当前安装版本文档为准；不确定时先查 `node_modules` 内 README / types / native 源码，禁止凭记忆臆造。

## 4. 核心实现规则摘要

- 引擎统一实现 PRD 第 4 节的 `InferenceEngine` 接口；两个引擎均通过 `onChunk` 输出 `StreamChunk`，并返回 `InferenceMetrics`。
- 路由决策严格按 PRD 第 4.1 节优先级实现为纯函数；每条 assistant 消息展示引擎徽标与 `reason`；执行期按规则双向降级各重试一次。
- 生成式 UI 流程：模型输出 `<ui_intent>...</ui_intent>` 包裹的 JSON → 客户端剥标签 → `JSON.parse` → Zod 校验 → 组件注册表渲染；任一失败保留 Markdown 原文、记录 `intent_parse_fail` 并按路由矩阵触发降级。
- 端侧生成关闭思考模式并剥离 `<think>` 标签，避免污染正文、JSON 解析与上下文；流式优先使用解析后的内容增量。
- 模型文件不入 Git；下载地址走 hf-mirror，模型目录按版本管理；同一时刻只保留一个端侧推理上下文。
- 云端 Key 不写入代码或提交 Git，设置页输入后安全存储。

## 5. 编码规范

1. TypeScript strict；函数组件 + Hooks。
2. 跨页状态一律走 Zustand store，命名 `useXxxStore`；组件内不存跨页状态。
3. 文件命名 camelCase（组件文件 PascalCase）；纯函数优先，副作用收敛到 hooks 与 manager。
4. 每个模块顶部用中文注释说明职责边界。
5. 注释使用中文；避免无意义注释，只在逻辑不自明处说明原因。
6. Commit 遵循 `feat/fix/refactor/docs: 中文描述`，每个里程碑保持可回滚的提交组（提交前需用户确认）。

## 6. 常用命令

```bash
npm run typecheck   # TypeScript 严格类型检查
npm run lint        # ESLint 检查
npm start           # 启动 Expo dev client Metro（默认端口 8081）
npx expo start --dev-client --port 8082   # 8081 被占用时使用
npx expo run:ios    # 编译并安装 iOS Debug dev client
npx expo run:android
```

环境注意：

- iOS 模拟器 GPU 推理能力不完整，端侧模型下载/加载/推理验收以真机为准；模拟器可用于 UI 与热更新调试。
- 模拟器中如果安装的是 Release 包（内置 `main.jsbundle`、无 ExpoDevLauncher），不会连接 Metro，也不会热更新；需要重新执行 `npx expo run:ios` 安装 Debug dev client。
- 本机 8081 可能被其他项目 Metro 占用，冲突时 DuoMind 使用 8082，且 dev client 连接端口需保持一致。
- 本机当前未安装 Android SDK 时，Android 仅保证代码与类型检查通过，真机验证需补做。

## 7. 每轮协作流程

1. 开工前读取 `PRD.md` 相关章节与现有代码，不做超出当前里程碑范围的改动。
2. 先给出不超过 10 行的计划（文件清单、职责、关键风险），等待用户确认；用户明确说「直接开始」时可跳过等待。
3. 按计划小步实现，完成后执行 `npm run typecheck` 与 `npm run lint` 并修复所有问题。
4. 涉及真机/模拟器验证时，给出按顺序操作的手工验证清单与预期现象。
5. 里程碑结束按固定五段格式汇报：本轮完成内容（对应 PRD 功能 ID / 出口标准）、变更文件清单、关键设计与取舍、验证结果与待验证清单、遗留问题与下一步建议。
6. 遇到需求歧义、文档缺失、原生构建连续失败或设备阻塞时，暂停并说明问题与候选方案，等待用户决策，不反复试错。
7. 里程碑完成后按 PRD 要求同步更新 README 的功能清单、架构说明与真机 Benchmark 表。
