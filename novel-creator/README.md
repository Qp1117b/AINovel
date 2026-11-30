# Novel Creator

> **分支说明（tavern-legacy）**
> 本分支从 `a5b1cee`（2026-04-07「模块化」）拉出，是**依赖酒馆的最后一份完整实现**：油猴 / JS-Slash-Runner 注入 SillyTavern，`src/*.js` 为共享闭包的多个模块，`src/auto.js` 为打包后的单文件。
> 重构版（节点引擎 + React 工作台）保留在 `master`，不在本分支上继续。
> 视频生成支持 MiniMax H3 与火山方舟 Seedance 2.5（已移除废弃的 Sora）。
>
> 本工作分支 `feat/tavern-legacy-studio` 在旧版之上**追加**专业工作室层（六形态规格/质量门禁/要素对齐（含画质/质量/精细度/渲染折算为真实生成参数）、角色卡规范与函数（条件/插值/跨卡调度/v1 迁移/游戏状态桥接）、形态内容质量与媒体资产还原（含生成资产登记回灌）、工作流 DAG 串并行与复用及其可执行引擎、脱离酒馆的轻量状态机及其对真实章节流程的桥接/暂停门/断点续跑、统一资源与多模型路由、Galgame 画布增强、Galgame/视频演出预演与可交付产物（独立播放器、视频 API 生成调度、角色语音 TTS、镜头清单 + FFmpeg 脚本）、互动小说与游戏运行时及独立导出（含 Godot 4 项目骨架）、TXT/Markdown/HTML/EPUB 成书导出、体检），不改写原有 Agent 写作主流程。详见 [专业工作室使用指南](docs/专业工作室使用指南.md)。
> 构建：`cd novel-creator/src && npm run build`（原生 Windows `node`，已去掉硬编码 nvm 路径；`build.js` 会剥掉模块 BOM 再拼接）。
> 测试：`cd novel-creator/src && npm test`（`node:test` + `vm`，187 个用例，无需浏览器）。
> 当前 Node：v24.14.1；产物 `auto.js` 约 1.7 MB / 3.7 万行。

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
