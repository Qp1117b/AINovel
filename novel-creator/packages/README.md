# @novel-creator/engine（P2 / M2）

v3 引擎的地基：**纯 TypeScript 内核 + 宿主抽象 + v1 配置迁移 + 仓储/章节服务**。
不依赖 DOM、不依赖 SillyTavern 全局对象、不依赖浏览器 API；同一套内核可以在酒馆脚本、Electron、测试里跑。

## 快速验收

```powershell
cd novel-creator/packages
npm install          # 只有 zod + typescript + @types/node
npm run typecheck    # strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes，0 error
npm test             # 31 个用例，node:test
npm run demo         # 跑通一整章：4 节点、成本 ¥0.000056
npm run demo:migrate # 把 configs/ 里的真实 v1 配置迁移成图，并列出 warning
```

`npm run demo` 的真实输出：

```
▶ topic (io.user_input) 第 1 次尝试
✓ topic 6ms
▶ prompt (util.template) 第 1 次尝试
✓ prompt 0ms
▶ draft (llm.generate) 第 1 次尝试
✓ draft 44ms ¥0.000056
▶ chapter (io.chapter) 第 1 次尝试
✓ chapter 1ms
状态: completed  耗时: 54ms
节点: topic(completed) → prompt(completed) → draft(completed) → chapter(completed)
用量: 12 入 / 22 出
成本: ¥0.000056
```

## 一张图的生命周期

```
v1 config.json ──migrateV1Config──▶ Workflow ──Engine.run──▶ RunSummary
                                        │                        │
                                   NodeRegistry             ChapterService
                                        │                        │
                                   HostPort ◀── SillyTavernHost / ElectronHost / MockHost
                                                                 │
                                                            Repo（Memory / JSON 文件）
```

```ts
const { workflow } = migrateV1Config(JSON.parse(raw));
const host = new SillyTavernHost({ runText, requestInput, saveChapter, getLorebookEntries });
const repo = new JsonFileRepo('D:/novel/store.json');
const service = new ChapterService(repo, new Engine({ registry: createDefaultRegistry(), host }));
const { summary, chapter } = await service.runChapter({
  workflow, projectId: 'p1', projectTitle: '执念岛', chapterIndex: 3,
});
```

## 工作台（P3 MVP）

`apps/studio`：React 19 + React Flow + Shadow DOM，五区布局（顶栏 / 左项目栏 / 中画布 / 右属性 / 底部运行台）。启动时直接导入 `configs/互动小说无图配置.json` 并调用 `migrateV1Config`，所以画布上看到的就是迁移后的真实图。

```powershell
cd ../apps/studio
npm install
npm run dev      # 本地工作台
npm run build    # 产物 dist/
```

![工作台](../../docs/studio-preview.png)

当前能力：点节点看参数/端口/产物、改参数下一次运行生效、运行一章并实时看到节点状态与成本、章节与运行记录落 IndexedDB、断点/重试/取消由内核负责。

## 修掉的 v2 硬伤

| v2 的坑 | 现在的做法 | 对应用例 |
|---|---|---|
| 连线上的输出从不写入下游输入端口 | `NodeContext.input()` 按 `connections` 解析上游输出，缺失回落到参数默认值 | 端到端 / 断点续跑 |
| 模板连 `user-input-1:value`，节点实际端口是 `result` | 端口只能来自 `NodeSpec`；写错输出端口直接抛错，连线写错在运行前静态拦截 | 端口拼错 / 输出端口写错 |
| `nodeOutputs` 从不写入，`onNodeComplete` 恒为空 | 输出落在 `NodeContext` 的本地 map，成功后并入运行态 | 端到端 |
| 监听器每次 `execute()` 重复注册 | 无监听器：用 `onEvent` 单一事件出口 | 全部 |
| 批次屏障并发（慢节点拖整批） | 就绪队列调度，槽位完成即补位 | 并发（2 槽位 / 4 分支） |
| 无超时/重试/断点/成本 | 全部内置：`nodeTimeoutMs`、指数退避、内容指纹续跑、账本与预算硬停 | 超时 / 重试 / 断点 / 预算 |

## P2 交付了什么

**1. 两份真实配置可迁移**

`migrateV1Config()` 把 v1 的 `agents / workflowStages / 【】占位符` 翻译成 `nodes / edges / {{inN}}`，迁移后立刻跑 `validateWorkflow`。5 份 `configs/*.json` 全部通过，且两次迁移字节级一致。

有损语义不静默：`X.last` 与 `auto` 落为常量占位并写 warning，媒体 agent 落为常量占位并写 warning。

**2. 两个宿主适配器，都不碰全局对象**

- `SillyTavernHost`：注入 `runText / requestInput / saveChapter / getLorebookEntries`；按实际注入的函数计算 `capabilities()`，缺用户输入通道时在运行前就明确降级成 `host` 错误，而不是整章跑一半才炸。
- `ElectronHost`：全部出站走 `nc:*` IPC；主进程回传 `usage` 就采用，不回传就按字符估算。

**3. 存储与章节服务**

- `Repo` 接口 + `MemoryRepo`（测试/浏览器内存态）+ `JsonFileRepo`（桌面端单文件，临时文件 + rename 原子写）。
- `ChapterService`：一章 = 一次运行 + 落章节 + 落运行记录；UI 之后只调它，不直接碰引擎或仓储。

**4. 账本补了全通配价格**

`provider:'*' / model:'*'` 现在能兜底，未定价模型才进 `unknownModels`，不会因为酒馆默认模型名缺失就把成本算成 `null`。

## 目录

```
packages/
├─ src/core/         # graph / context / scheduler / checkpoint / ledger / engine
├─ src/host/         # MockHost · SillyTavernHost · ElectronHost · tokens
├─ src/nodes/        # io.user_input · util.template · util.constant · llm.generate · io.chapter
├─ src/templates/    # simple-story（端口名全部来自 NodeSpec）
├─ src/migrate/      # v1-config → Workflow
├─ src/storage/      # Repo · MemoryRepo · JsonFileRepo
├─ src/app/          # ChapterService
├─ tests/            # 31 个场景用例
└─ scripts/          # demo.ts · demo-migrate.ts
```

## 三条不可违反的边界

1. **core 不出现 `document` / `window` / `TavernHelper` / `fetch`。** 出站能力只走 `HostPort`。
2. **端口 id 的唯一来源是 `NodeSpec`。** 模板、画布、节点实现都从这里取值；`util.template` 按 `{{占位符}}` 派生端口，也不许手写。
3. **引擎只发事件，UI 不读内部状态。** `EngineEvent` 是唯一对外可观察面。

## 尚未做（P3 起）

- React 19 + React Flow 五区工作台（左导航 / 中画布 / 右属性 / 底部运行台 / 顶部项目），Shadow DOM 隔离酒馆样式
- 浏览器 IndexedDB 分表仓储与 Electron better-sqlite3 仓储（当前只有 Memory / JSON 文件）
- 控制流节点（branch / loop / merge）、子图复用、失败节点的可视化重跑
- 长篇能力：上下文预算、实体档案、检索、一致性校验、半自动节奏（P4）
- 真实酒馆内跑通一章（需要本机开着 SillyTavern + TavernHelper 做接线验收）

## 已知取舍

- 单测用 `node:test` 而不是 vitest：Node 22 原生跑 TS，零额外依赖，先保证"有测试且必须绿"。vitest 在 P3 接 UI 时再引入。
- 预算触顶发生在节点完成之后：本次调用已经花掉的钱不可退，所以策略是"记录 → 立即停"，不是假装没花。
- `JsonFileRepo` 是单写入者模型：适合单机桌面端；多窗口并发写入要等 SQLite 实现。
- 酒馆适配器只做契约转换：TavernHelper 的具体签名属于接线层（apps/userscript），不在内核里硬编码。
