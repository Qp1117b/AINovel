# Novel Creator

> **v3 重构进行中。** 旧 `src/*.js` 已冻结存档（tag `v2-freeze`）。新引擎在 `packages/`（纯 TS 内核 + 宿主 + 迁移），工作台在 `apps/studio/`（React 19 + Shadow DOM）。入口：
> - `packages/README.md` —— 引擎用法、v2 硬伤对照、验收命令
> - `docs/重构总纲.md` —— 决策、路线图、进度
> - `docs/六形态产品架构.md` —— 每章可多选的六种实现形态（文本 / 有图富文本 / 互动 / Galgame / 视频 / 游戏），共用一张章节故事图与分支运行时
> - `apps/studio` —— `npm install && npm run dev` 打开五区工作台；顶栏切「长篇」或加 `?mode=long`：先审后落库（草稿状态机）、预算账、一致性面板；顶栏「资源」四类配置：文本 / 图像 / 音频 / 视频，支持 Mock、OpenRouter、DeepSeek、Moonshot、智谱、SiliconFlow、MiniMax、Seedream、OpenAI、Pollinations、Seedance、Hailuo 等预设
> - 多模态 —— `MediaAsset` + `MediaHost` + `CompositeHost`；章节媒体随章节持久化；图像/音频/视频节点接入工作流；浏览器媒体请求走 `/api/media` 同源反代
> - 工作流 —— 节点库插入、端口级连线、拖拽布局、Delete 删除、localStorage 持久化、重置迁移图；截图 `docs/studio-canvas-library.png`、`docs/studio-canvas-node.png`
> - 工作台视觉 —— Editorial Dark：品牌顶栏、长篇四卡写作台、单章画布状态头 + 小地图、资源抽屉四分类；截图 `docs/studio-editorial.png`、`docs/studio-single-editorial.png`、`docs/studio-long-media.png`
> - 章节形态与分支 —— 每章可多选文本 / 有图 / 互动 / Galgame / 视频 / 游戏，共用同一张 `StoryGraph`；工作台可编辑场景、选择、条件、效果、变量，引擎侧 `StoryPlayer` 负责分支运行时；截图 `docs/studio-chapter-formats.png`、`docs/studio-branch-editor.png`
> - 六形态预览 —— 章节面板「预览六形态」直接切换：主线阅读、场景插图、可玩互动（存读档）、Galgame 舞台、视频分镜预演、Godot 游戏数据桥；截图 `docs/studio-preview-text.png`、`docs/studio-preview-illustrated.png`、`docs/studio-preview-interactive.png`、`docs/studio-preview-galgame.png`、`docs/studio-preview-video.png`、`docs/studio-preview-game.png`
> - 形态规格与质量审校 —— 每章每个形态独立保存画质、精细度、渲染尺寸、专属参数与发布门禁（最低分/允许状态）；切换画质档位会用 `applyQualityPreset()` 同步一套初始属性，并把门禁初始分同步为草稿 60/标准 80/高 88/极致 92；审校按档位变严（正文体量、素材覆盖、镜头/场景数），并补文本质量指标（占位文本、句子节奏、重复句、对白密度、字幕字/秒、场景密度），输出 0–100 与可发布/待补齐/未成型；`evaluateFormatGate()` + `quality.format_gate` 节点给出发布门禁与 P1/P2/P3 补齐计划，`policySource=profile` 读章级门禁、`params` 可临时覆盖，`enforce` 模式可直接阻断发布；预览页导出前先跑当前形态门禁，未通过时二次确认，`export.json` 记录质量快照与补齐项；预览形态标签直接显示六形态分数与“最低分形态”，形成同屏质量矩阵；`buildFormatRepairPlan()` + `quality.repair_plan` 节点把失败项编排为“先修结构 → 并行补内容/素材 → 复跑门禁”，导出门禁弹层显示阶段路径并可下载 `repair-plan.json`；门禁弹层还可把计划展开成可插入画布的子工作流（`buildRepairWorkflowFragment()`：输入 → 模板 → 生成 → `story.from_text` 转故事图 → 门禁，缺图/音频时并行挂素材），插入后按连接层级排布并只聚焦新片段；画布顶部“模板库”可把整张画布保存为版本化模板（`novel-creator/workflow-template@1`，自动校验重复 id/悬空连线/空入口，插入时统一重映射 id，最多 16 个，存 `novel-studio.workflow-templates.v1`）；样片可通过 `mergeStoryDraft()` + `story.merge` 节点落回本章：append 只追加、upsert 同名替换，预览页“合并样片”先看变更报告再 `saveStory()`；故事图保存前会压入 `storyRevisions`（最多 20 版，reason 区分手动/合并/分支/回滚），预览页“故事版本”可回滚到任一侧且回滚本身可撤销；章级之上支持项目默认：新章节继承项目 `FormatProfiles`，弹窗可“应用到全部章节”并二次确认，批量覆盖已落库章节且成为后续新章默认；截图 `docs/studio-format-settings.png`、`docs/studio-quality-targets.png`、`docs/studio-quality-gate.png`、`docs/studio-quality-matrix.png`、`docs/studio-repair-plan.png`、`docs/studio-project-defaults.png`、`docs/studio-export-gate.png`、`docs/studio-repair-workflow.png`、`docs/studio-workflow-templates.png`、`docs/studio-story-merge.png`、`docs/studio-story-history.png`
> - 六形态成品导出 —— 预览右上角“导出 ZIP”：文本 TXT/Markdown/HTML、有图单文件 HTML、互动离线 HTML、WebGAL 剧本、视频 SRT/分镜 CSV/渲染清单、Godot 4 工程骨架；每个 ZIP 附 `export.json` 记录规格；截图 `docs/studio-format-export.png`
> - 角色卡契约 —— 设计纪要（自由 Markdown）→ `CharacterProfile@2`（固定槽位 + `functions/interfaces` + `extensions`）→ SillyTavern V2/V3、AgentManifest@2、生图/配音/Godot 投影；`functions` 带 JSON Schema/权限/副作用，`interfaces` 声明 workflow.port / openai.tools / a2a / mcp，并校验 `functionIds` 与 function id 是否自洽（不自洽只阻断 AgentManifest，不阻断 V2/V3）；`CharacterFunctionRegistry` + `util.function_call` 让函数真正可注册、可授权、可调用，输入/输出 schema 与副作用都在调用前校验；工作流节点 `util.character_compile` 输出 profile、兼容性报告与各目标契约；顶栏“角色卡”打开设计/可接入性面板，项目角色库可保存纪要（`ProjectRecord.characterCards`，最多 24 张，重命名保留 id），支持新建/导入/导出契约/删除；每个函数还可绑定到显式 HTTP 桥（`ProjectRecord.functionBindings`，逐函数授予副作用与权限，Engine 用 `functionAccess.byFunction` 局部生效），工作流 `util.character_compile → util.function_call` 可真正调用，面板“插入画布”直接生成纪要 → 编译 → 调用三节点片段；截图 `docs/studio-character-contracts.png`、`docs/studio-character-functions.png`、`docs/studio-character-library.png`、`docs/studio-function-bridge.png`、`docs/studio-character-workflow.png`、说明 `docs/角色卡设计纪要与工作流对接.md`
> - 执行语义与复用 —— eager DAG 真并行；`NodeSpec.join` 支持 all/any/quorum（只改就绪时机）；`NodeSpec.failure` 支持显式 fallback，重试耗尽后写降级输出让下游继续，运行标记 `partial` 并列出 `degradedNodes`，但 validation/cancelled/budget 永不降级；同一输入端口多来源会在运行前报 `CONN_MULTIPLE_SOURCES`；`NodeSpec.varDeps` 让断点指纹只盯真正读到的变量；内容缓存按 `run/project/global` 作用域跨运行复用；每个 LLM 节点可写 `modelRole`，资源面板把角色映射到具体模型；说明 `docs/工作流并行复用与模型路由.md`、截图 `docs/studio-model-roles.png`
> - 本地一体化启动：`cd apps/studio && npm start`（构建 + 静态服务 + `/api/llm`、`/api/media` 反代，默认 http://localhost:4173）
>
> 下文为 v1 时代的说明，保留作历史参考。

Automated novel creation system with multi-agent workflow, supporting both illustrated novels and interactive fiction.

## Directory Structure

```
novel-creator/
├── src/                    # Core source code
│   ├── modules/            # Modular source (24 JS files)
│   │   ├── config.js       - CONFIG global constants
│   │   ├── errors.js       - Errors object
│   │   ├── state.js       - WORKFLOW_STATE global state
│   │   ├── utils.js       - Utils object
│   │   ├── config-parser.js - ConfigParser
│   │   ├── indexeddb.js   - IndexedDBWrapper
│   │   ├── storage.js     - Storage wrapper
│   │   ├── mapping-manager.js - MappingManager
│   │   ├── worldbook.js   - WorldBook object
│   │   ├── branch.js      - BranchManager
│   │   ├── agent-state.js - AgentState
│   │   ├── api.js         - API wrapper
│   │   ├── preflight.js   - PreflightChecker
│   │   ├── notify.js      - Notify object
│   │   ├── modal.js       - Modal object
│   │   ├── snapshot.js    - SnapshotManager
│   │   ├── media-store.js - MediaStore
│   │   ├── styles.js      - Styles object
│   │   ├── ui.js          - UI object
│   │   ├── config-editor.js - ConfigEditor
│   │   ├── galgame.js     - Galgame (interactive fiction)
│   │   ├── history-ui.js  - HistoryUI
│   │   └── workflow.js    - WorkflowEngine
│   ├── auto.js             # Bundled single file (legacy mode)
│   ├── build.js            # Build script
│   └── manifest.js         # Module manifest
│
├── agents/                 # Agent role cards (15 total)
│   ├── general/            # General agents (10)
│   ├── illustrated-novel/  # Illustrated novel agents (2)
│   └── interactive/       # Interactive fiction agents (3)
│
├── configs/                # Preset workflow configurations
│
├── themes/                 # UI themes (10 color schemes)
│
├── docs/                   # Documentation & guides
│
├── proxy/                  # Local backend proxy server
│   ├── server.js           # Express proxy server
│   └── server-me.js        # Media export server
│
└── interactive/            # Interactive fiction components
    └── control.js          # UI control library
```

## Core Technologies

- **Tampermonkey/Violentmonkey** - UserScript running in SillyTavern
- **JS-Slash-Runner Plugin** - Provides TavernHelper API
- **Electron 29.x** - Desktop application wrapper
- **Express** - Local proxy for API requests

## Module Loading

### Development Mode (Electron)
```javascript
// packageFramework/scripts/manifest.js
const manifest = require('./manifest');
manifest.useSrcModules = true;  // Load from src/ directory
```

### Production Mode (Tampermonkey)
```javascript
// @require ./src/modules/config.js
// @require ./src/modules/state.js
// ... (load in order defined in manifest.js)
```

### Bundled Mode
```javascript
// @require ./src/auto.js
```

## Related Projects

- `../packageFramework/` - Electron desktop packaging framework

