# @novel-creator/engine（P2–P4 基础）

v3 引擎的地基：**纯 TypeScript 内核 + 宿主抽象 + v1 配置迁移 + 仓储/章节服务 + 长篇上下文**。
不依赖 DOM、不依赖 SillyTavern 全局对象、不依赖浏览器 API；同一套内核可以在酒馆脚本、Electron、测试里跑。

## 快速验收

```powershell
cd novel-creator/packages
npm install          # 只有 zod + typescript + @types/node
npm run typecheck    # strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes，0 error
npm test             # 325 个用例，node:test
npm run accept:long  # Mock 连写 10 章：预算不越界、实体不漂移、30 条运行记录合账
npm run accept:memory # 世界书命中 + 分层记忆折叠
npm run accept:epub  # 排版规格 + EPUB 3（含离线内嵌、封面、结构自检）
npm run accept:card  # 角色卡 PNG 容器：ccv3/chara 写读回、逐块 CRC、真实截图底图
npm run accept:charx # CHARX 包：card.json + assets/、embeded 校验、deflate 读取
npm run accept:state # 状态事件自动抽取：两章增量、幂等、记忆快照
npm run accept:worldbook # 世界书双向桥：ST World Info 导入→字段核对→导出→再导入→PNG 卡内嵌再读回
npm run accept:retrieval # 向量兜底（BM25）+ 触发时机 + 关键词兜底：6 条条目 / 5 个查询
npm run accept:real  # 真实模型冒烟（默认 Pollinations 免费端点，只跑主链 1 次调用）
npm run demo         # 跑通一整章：4 节点、成本 ¥0.000056
npm run demo:long    # 连写 3 章：预算账 + BM25 命中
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

当前能力：点节点看参数/端口/产物、改参数下一次运行生效、运行一章并实时看到节点状态与成本、章节与运行记录落 IndexedDB、断点/重试/取消由内核负责；顶栏「资源」切 Mock / Pollinations 免费 / OpenRouter / DeepSeek / Ollama，检测连接、拉模型并配置计费与预算。本地一体化启动用 `npm start`（构建 + 静态服务 + `/api/llm` 反代）。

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

**2. 三个宿主适配器，都不碰全局对象**

- `SillyTavernHost`：注入 `runText / requestInput / saveChapter / getLorebookEntries`；按实际注入的函数计算 `capabilities()`，缺用户输入通道时在运行前就明确降级成 `host` 错误，而不是整章跑一半才炸。
- `ElectronHost`：全部出站走 `nc:*` IPC；主进程回传 `usage` 就采用，不回传就按字符估算。
- `OpenAICompatHost`：只依赖 fetch，覆盖 OpenAI Chat Completions 兼容端点；baseUrl + chatPath 支持 DeepSeek/OpenRouter/Ollama/Pollinations，usage 缺失时按字符估算，`listModels()` 供资源面板拉模型。

**3. 存储与章节服务**

- `Repo` 接口 + `MemoryRepo`（测试/浏览器内存态）+ `JsonFileRepo`（桌面端单文件，临时文件 + rename 原子写）。
- `ChapterService`：一章 = 一次运行 + 落章节 + 落运行记录；UI 之后只调它，不直接碰引擎或仓储。

**4. 账本补了全通配价格**

`provider:'*' / model:'*'` 现在能兜底，未定价模型才进 `unknownModels`，不会因为酒馆默认模型名缺失就把成本算成 `null`。

## 长篇模式（P4 基础）

```
章节指令 ─┐
世界书 ───┤
实体档案 ─┼→ context.assemble（预算/优先级）→ llm.generate → io.chapter
上一章 ───┤                                    │
BM25 检索 ┘                                     └→ 新章节进索引，供下一章检索
```

- **运行变量**：`engine.run(workflow, { vars })`，节点用 `ctx.var()` 读；变量计入断点指纹，指令变了不会复用旧上下文。
- **预算装配**：`context.assemble` 按优先级 0/10/15/16/20/24/30/40 装 instruction / pinned / lorebook / canon / memory / digest / recent / retrieved；必保段装不下就截断，非必保段直接丢弃，并逐段报告 token 与 used/budget。
- **设定注入**：`core/lorebook.ts` 用 `LoreEntry[]` 代替整段世界书——常量、关键词、次级逻辑、递归、粘性/冷却/延迟、确定性概率、全局与单条预算；跨回合效果由调用方持有的 `LoreState` 承担，函数无副作用。酒馆世界书/角色卡 `character_book` 可用 `normalizeLoreEntries()` 直接导入。
- **分层记忆**：`core/memory.ts` 把 `ChapterRecord.stateEvents` 追加式日志折叠成状态快照（人物/关系/状态/物品/地点/伏笔），支持折叠到任意章回放、`previous` 不一致时记冲突；`ChapterRecord.digest` 存一句摘要，最近 N 章组成 `digest` 段。
- **检索**：`Bm25Index` 零依赖，中文按字二元组切词；`EntityArchive` 只存稳定事实，增量合并去重。
- **实体闭环**：`extractEntities: true` 时章节落库后自动跑 `llm.extract_entities`，坏 JSON 降级为空数组，不拖垮章节；档案写入仓储（JSON / IndexedDB 均可）。
- **一致性审校**：`checkConsistency: true` 时对照档案审校本章，返回 issues 与 blocking；只报告，不撤回已落库章节。
- **编排**：`LongFormService.nextChapter()` 负责「装配 → 生成 → 落库 → 新章进索引 → 抽取/审校」，UI 不需要自己拼上下文。
- **人审闸门**：`nextChapter({ preview: true })` 只生成 `pending_review` 草稿（不发布章节、不并档案），刷新/重启后仍能恢复；`approvePending()` 才发布，`discardPending()` 标记为 rejected。一致性审校始终对照“本章之前”的档案，草稿新事实不会自我背书。
- **章节状态机**：`draft → pending_review → approved ⇄ revised / rejected`，非法迁移直接抛错；旧记录缺 `status` 时按 `approved` 兼容。草稿的预算账、审校问题、待并入实体都随草稿持久化。
- **人工修订**：`reviseChapter(index, content)` 把已发布章节迁到 `revised`，写回仓储并重建 BM25 索引；旧稿保留最近 20 版；草稿不可直接修订。
- **排版规格**：`core/typography.ts` 把字号/行高/缩进/版心/首字下沉/图版式/图注位置收成 `TypographySpec`，`web`（图注压图、版心不压）、`print`（图注在下、18mm 页边距、上限 40 字）、`epub`（上限 38 字）三套预设；`typographyCss()` 产出 `--typo-*` 变量，`typographyFindings()` 只挑可读性硬问题。
- **EPUB 3 成品**：`core/epub.ts` 用 `buildZip`（store）打包 mimetype / container / OPF / nav / ncx / style / chapter-N.xhtml；文本形态导出四件套（txt/md/html/epub），图文形态出 html + epub，二进制走 `ExportFile.bytes`，与文本文件同包交付。
- **离线与自检**：`EpubAsset`（url + bytes）按图 URL 内嵌到 `OEBPS/images/`，`cover` 生成 `cover.xhtml` 与 `cover-image`；`validateEpub()` 做 mimetype/container/manifest/spine/href/nav/modified 的结构自检，结果随包写 `${slug}-epub-check.json`。

`npm run demo:long` 的真实输出（节选）：

```
第 1 章  completed  上下文：66/900 tokens · 检索命中：无 · 实体 +2（档案 2）
第 2 章  completed  上下文：189/900 tokens · 检索命中：第1章 · 实体 +2（档案 2）
第 3 章  completed  上下文：245/900 tokens · 检索命中：第2章 / 第1章 · 实体 +2（档案 2）
章节总数：3  运行记录：3
```

10 章验收（`npm run accept:long`，Mock 宿主）：

```
第 1 章  69/900 tokens · 实体 2
第 5 章 305/900 · 命中第1/2/3章 · 实体 2
第 10 章 337/900 · 命中第1/2/3章 · 实体 2
PASS：10 章、实体稳定 2 个、运行记录 30 条（每章主链+抽取+审校）
```

当前边界：`NextChapterResult.totalCost` 已把主链、抽取、审校三次运行合账，三次运行也各自落 `runs`；闸门草稿被丢弃时，这三次运行的花费仍然记账，不假装没花。草稿跨刷新保留，但“重写这段 / 只重跑审校”还未做；10 章验收跑在 MockHost 上，真实模型下的漂移与速度尚未验收。

## 目录

```
packages/
├─ src/core/         # graph / context / scheduler / checkpoint / ledger / engine / lorebook / memory
├─ src/host/         # MockHost · SillyTavernHost · ElectronHost · tokens
├─ src/nodes/        # io.* · util.* · llm.generate · llm.extract_entities · llm.check_consistency · context.assemble
├─ src/templates/    # simple-story · long-story · extract-entities · check-consistency
├─ src/migrate/      # v1-config → Workflow
├─ src/storage/      # Repo · MemoryRepo · JsonFileRepo
├─ src/app/          # ChapterService（单章）· LongFormService（长篇）
├─ tests/            # 253 个场景用例
└─ scripts/          # demo.ts · demo-long.ts · demo-migrate.ts · accept-long.ts · accept-memory.ts
```

## 三条不可违反的边界

1. **core 不出现 `document` / `window` / `TavernHelper` / `fetch`。** 出站能力只走 `HostPort`。
2. **端口 id 的唯一来源是 `NodeSpec`。** 模板、画布、节点实现都从这里取值；`util.template` 按 `{{占位符}}` 派生端口，也不许手写。
3. **引擎只发事件，UI 不读内部状态。** `EngineEvent` 是唯一对外可观察面。

## 尚未做（P5 起）

- 控制流节点（branch / loop / merge）、子图复用、失败节点的可视化重跑
- 新建项目向导、节点拖拽增删
- Electron better-sqlite3 仓储与桌面端打包、灰度开关、诊断包、自动更新
- 真实酒馆内跑通一章（需要本机开着 SillyTavern + TavernHelper 做接线验收）
- “连跑 10 章无漂移”“新用户 10 分钟出第一章”“冷开 <300ms”三项验收尚未实测

## 已知取舍

- 单测用 `node:test` 而不是 vitest：Node 22 原生跑 TS，零额外依赖，先保证"有测试且必须绿"。vitest 在 P3 接 UI 时再引入。
- 预算触顶发生在节点完成之后：本次调用已经花掉的钱不可退，所以策略是"记录 → 立即停"，不是假装没花。
- `JsonFileRepo` 是单写入者模型：适合单机桌面端；多窗口并发写入要等 SQLite 实现。
- 酒馆适配器只做契约转换：TavernHelper 的具体签名属于接线层（apps/userscript），不在内核里硬编码。
