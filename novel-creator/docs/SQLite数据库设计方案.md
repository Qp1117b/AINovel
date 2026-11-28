# SQLite 角色卡数据库设计方案

## 1. 背景与目标

### 当前问题
- 需要预先加载 JSON 角色卡文件
- 需要独立的 JSON 配置文件
- 配置繁琐，难以维护

### 目标
- 使用 SQLite 数据库存储所有角色卡和配置
- 从数据库自动生成角色卡（PNG 格式）
- 自动导入到 SillyTavern
- 从数据库自动生成工作流配置

---

## 2. 设计方案

### 2.1 数据库架构

```sql
-- 角色基础信息表
CREATE TABLE characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    personality TEXT,
    scenario TEXT,
    first_mes TEXT,
    mes_example TEXT,
    creator_notes TEXT,
    system_prompt TEXT,
    post_history_instructions TEXT,
    alternate_greetings TEXT,  -- JSON array
    tags TEXT,                -- JSON array
    creator TEXT,
    character_version TEXT DEFAULT '1.0',
    extensions TEXT,          -- JSON object
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 角色分类表
CREATE TABLE character_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT
);

-- 角色-分类关联表
CREATE TABLE character_category_map (
    character_id INTEGER,
    category_id INTEGER,
    PRIMARY KEY (character_id, category_id),
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES character_categories(id) ON DELETE CASCADE
);

-- 工作流配置表
CREATE TABLE workflows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    version TEXT DEFAULT '2.0',
    config TEXT,               -- JSON 配置
    is_active INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 工作流-角色关联表
CREATE TABLE workflow_characters (
    workflow_id INTEGER,
    character_id INTEGER,
    role TEXT,                  -- 角色类型：storySummarizer, optimizer, finalChapter 等
    params TEXT,                -- JSON 参数配置
    order_index INTEGER DEFAULT 0,
    PRIMARY KEY (workflow_id, character_id, role),
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
);

-- 世界书/设定书表
CREATE TABLE worldbooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'setting',  -- 'setting' | 'state'
    content TEXT,                -- JSON 内容
    created_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 会话/章节历史表
CREATE TABLE chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id INTEGER,
    chapter_number INTEGER,
    title TEXT,
    content TEXT,
    state_snapshot TEXT,         -- JSON 状态快照
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
);

-- 资源表（图片、音频索引）
CREATE TABLE resources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,          -- 'image' | 'audio'
    filename TEXT,
    data BLOB,                   -- 实际数据
    metadata TEXT,               -- JSON 元数据
    created_at INTEGER DEFAULT (strftime('%s', 'now'))
);
```

### 2.2 核心模块设计

```
src/
├── database/
│   ├── index.ts              # 数据库入口
│   ├── schema.ts            # 数据库初始化
│   ├── connection.ts        # 数据库连接管理
│   ├── characters.ts        # 角色 CRUD 操作
│   ├── workflows.ts        # 工作流 CRUD 操作
│   ├── resources.ts        # 资源管理
│   └── migrations/         # 数据库迁移
│
├── generators/
│   ├── character-card.ts   # PNG 角色卡生成器
│   ├── workflow-config.ts  # 工作流配置生成器
│   └── worldbook.ts        # 世界书生成器
│
├── importers/
│   ├── sillys Tavern.ts     # SillyTavern 导入器
│   └── index.ts
│
└── services/
    ├── character.service.ts # 角色服务
    ├── workflow.service.ts  # 工作流服务
    └── auto-import.service.ts # 自动导入服务
```

### 2.3 角色卡 PNG 生成

```typescript
// src/generators/character-card.ts

import { readFile, writeFile } from 'fs/promises';
import { PNG } from 'pngjs';
import type { Character } from '../database/characters';

interface CharacterCardV2 {
  spec: 'chara_card_v2';
  spec_version: '2.0';
  data: {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    character_book: null;
    tags: string[];
    creator: string;
    character_version: string;
    extensions: Record<string, unknown>;
  };
}

function characterToCard(character: Character): CharacterCardV2 {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: character.name,
      description: character.description || '',
      personality: character.personality || '',
      scenario: character.scenario || '',
      first_mes: character.first_mes || '',
      mes_example: character.mes_example || '',
      creator_notes: character.creator_notes || '',
      system_prompt: character.system_prompt || '',
      post_history_instructions: character.post_history_instructions || '',
      alternate_greetings: JSON.parse(character.alternate_greetings || '[]'),
      character_book: null,
      tags: JSON.parse(character.tags || '[]'),
      creator: character.creator || 'Auto-Generated',
      character_version: character.character_version || '1.0',
      extensions: JSON.parse(character.extensions || '{}'),
    },
  };
}

function encodeCardToPNG(card: CharacterCardV2, imageBuffer?: Buffer): PNG {
  // 如果没有提供图片，创建一个空白 PNG
  const png = imageBuffer ? PNG.sync.read(imageBuffer) : new PNG(320, 512);
  
  // TODO: 嵌入 tEXt 块
  // 需要使用 png-chunks-extract 和 png-chunk-text 库
  
  return png;
}
```

### 2.4 自动导入流程

```
┌─────────────────────────────────────────────────────────────────────┐
│                       自动导入流程                                    │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  1. 数据库初始化                                                    │
│     └── 打开/创建 SQLite 数据库                                    │
│                                                                     │
│  2. 角色生成                                                        │
│     └── 从数据库读取角色 → 生成 PNG 角色卡                         │
│                                                                     │
│  3. SillyTavern 导入                                                │
│     ├── 方式 A: 调用 /api/characters/import (推荐)                │
│     └── 方式 B: 直接写入 characters 目录                           │
│                                                                     │
│  4. 工作流配置生成                                                   │
│     └── 从数据库读取配置 → 生成 JSON 工作流                        │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### 2.5 SillyTavern 导入 API

```typescript
// 方式 A: 使用 HTTP API 导入
async function importToSillyTavern(baseUrl: string, pngBuffer: Buffer): Promise<string> {
  const formData = new FormData();
  formData.append('file', new Blob([pngBuffer]), 'character.png');
  
  const response = await fetch(`${baseUrl}/api/characters/import`, {
    method: 'POST',
    body: formData,
  });
  
  if (!response.ok) {
    throw new Error(`Import failed: ${response.statusText}`);
  }
  
  const result = await response.json();
  return result.file_name;
}

// 方式 B: 直接写入文件（绕过 API）
async function writeCharacterFile(
  userDir: string,
  characterName: string,
  pngBuffer: Buffer
): Promise<string> {
  const charsDir = path.join(userDir, 'characters');
  await fs.mkdir(charsDir, { recursive: true });
  
  const filename = `${sanitizeFilename(characterName)}.png`;
  const filepath = path.join(charsDir, filename);
  
  await fs.writeFile(filepath, pngBuffer);
  return filename;
}
```

---

## 3. 实现计划

### Phase 1: 数据库层
- [ ] `database/schema.ts` — 数据库初始化脚本
- [ ] `database/connection.ts` — sql.js 连接管理
- [ ] `database/characters.ts` — 角色 CRUD
- [ ] `database/workflows.ts` — 工作流 CRUD

### Phase 2: 生成器
- [ ] `generators/character-card.ts` — PNG 角色卡生成
- [ ] `generators/workflow-config.ts` — 工作流配置生成

### Phase 3: 导入服务
- [ ] `importers/sillytavern.ts` — SillyTavern 导入器
- [ ] `services/auto-import.service.ts` — 自动导入服务

### Phase 4: 集成
- [ ] 与 v2 核心模块集成
- [ ] UI 界面
- [ ] 测试

---

## 4. 依赖库

```json
{
  "dependencies": {
    "sql.js": "^1.10.0",
    "pngjs": "^7.0.0",
    "png-chunks-extract": "^3.1.1",
    "png-chunk-text": "^1.1.0"
  }
}
```

---

## 5. 备选方案

### 方案 A: sql.js（纯 JS）
- 优点：跨平台兼容好，无需 native 编译
- 缺点：性能略低，bundle 较大
- 适合：Electron 环境

### 方案 B: better-sqlite3（Native）
- 优点：性能最佳
- 缺点：需要 native 编译，Electron 打包复杂
- 适合：纯 Node.js 环境

**推荐方案 A**（sql.js），因为 Electron 需要跨平台兼容。
