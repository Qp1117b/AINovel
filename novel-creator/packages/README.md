# @novel-creator/engine（P1 / M1）

v3 引擎的第一块地基：**纯 TypeScript 内核 + 宿主抽象**，不依赖 DOM、不依赖 SillyTavern、不依赖浏览器 API。
目标不是"又一个新架构"，而是把 v2 写崩的执行链换成一条真正能跑通的。

## 快速验收

```powershell
cd novel-creator/packages
npm install          # 只有 zod + typescript + @types/node
npm run typecheck    # strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes，0 error
npm test             # 19 个用例，node:test，无需 vitest
npm run demo         # 终端里跑通一整章，含成本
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

## 修掉的 v2 硬伤

| v2 的坑 | 现在的做法 | 对应用例 |
|---|---|---|
| 连线上的输出从不写入下游输入端口 | `NodeContext.input()` 按 `connections` 解析上游输出，缺失回落到参数默认值 | 端到端 / 断点续跑 |
| 模板连 `user-input-1:value`，节点实际端口是 `result` | 端口只能来自 `NodeSpec`；写错输出端口直接抛错，连线写错在运行前静态拦截 | 端口拼错 / 输出端口写错 |
| `nodeOutputs` 从不写入，`onNodeComplete` 恒为空 | 输出落在 `NodeContext` 的本地 map，成功后并入运行态 | 端到端 |
| 监听器每次 `execute()` 重复注册 | 无监听器：用 `onEvent` 单一事件出口 | 全部 |
| 批次屏障并发（慢节点拖整批） | 就绪队列调度，槽位完成即补位 | 并发（2 槽位 / 4 分支） |
| 无超时/重试/断点/成本 | 全部内置：`nodeTimeoutMs`、指数退避、内容指纹续跑、账本与预算硬停 | 超时 / 重试 / 断点 / 预算 |

## 目录

```
packages/
├─ src/core/         # 引擎：graph / context / scheduler / checkpoint / ledger / engine
├─ src/host/         # MockHost（确定性宿主；SillyTavern / Electron 适配器在 P2）
├─ src/nodes/        # io.user_input · util.template · llm.generate · io.chapter
├─ src/templates/    # simple-story（端口名全部来自 NodeSpec）
├─ tests/            # 19 个场景用例
└─ scripts/demo.ts   # 端到端演示
```

## 三条不可违反的边界

1. **core 不出现 `document` / `window` / `TavernHelper` / `fetch`。** 出站能力只走 `HostPort`。
2. **端口 id 的唯一来源是 `NodeSpec`。** 模板、画布、节点实现都从这里取值，不允许手写字符串。
3. **引擎只发事件，UI 不读内部状态。** `EngineEvent` 是唯一对外可观察面。

## 尚未做（P2 起）

- SillyTavern 适配器（`TavernHelper` 能力探测 + 降级提示）
- Electron 适配器（IPC + better-sqlite3）
- v1 配置文件 → 图 的迁移器；旧章节/状态书/快照的数据迁移
- 控制流节点（branch / loop / merge）与子图复用
- React 画布与运行台（P3）

## 已知取舍

- 单测用 `node:test` 而不是 vitest：Node 22 原生跑 TS，零额外依赖，先保证"有测试且必须绿"。vitest 在 P3 接 UI 时再引入。
- 预算触顶发生在节点完成之后：本次调用已经花掉的钱不可退，所以策略是"记录 → 立即停"，不是假装没花。
- 节点内部日志目前丢弃；P2 接结构化日志后再进运行台。
