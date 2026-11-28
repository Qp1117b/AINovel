// ║  数据库模式定义                                                ║
// ║  SQLite 数据库初始化和模式管理                                   ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module database/schema
 */

export const SCHEMA_VERSION = 2;

export const CREATE_TABLES_SQL = `
-- ═════════════════════════════════════════════════════════════════════
-- 角色相关表
-- ═════════════════════════════════════════════════════════════════════

-- 角色基础信息表
CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT DEFAULT '',
    personality TEXT DEFAULT '',
    scenario TEXT DEFAULT '',
    first_mes TEXT DEFAULT '',
    mes_example TEXT DEFAULT '',
    creator_notes TEXT DEFAULT '',
    system_prompt TEXT DEFAULT '',
    post_history_instructions TEXT DEFAULT '',
    alternate_greetings TEXT DEFAULT '[]',
    tags TEXT DEFAULT '[]',
    creator TEXT DEFAULT 'Auto-Generated',
    character_version TEXT DEFAULT '1.0',
    avatar_path TEXT DEFAULT '',
    extensions TEXT DEFAULT '{}',
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 角色分类表
CREATE TABLE IF NOT EXISTS character_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT DEFAULT '',
    color TEXT DEFAULT '#808080'
);

-- 角色-分类关联表
CREATE TABLE IF NOT EXISTS character_category_map (
    character_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    PRIMARY KEY (character_id, category_id),
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES character_categories(id) ON DELETE CASCADE
);

-- ═════════════════════════════════════════════════════════════════════
-- API 配置表 (资源调配核心)
-- ═════════════════════════════════════════════════════════════════════

-- API 配置表
CREATE TABLE IF NOT EXISTS api_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL CHECK(type IN ('llm', 'image', 'audio')),
    provider TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    api_key TEXT DEFAULT '',
    model TEXT DEFAULT '',
    max_tokens INTEGER DEFAULT 4096,
    temperature REAL DEFAULT 0.7,
    top_p REAL DEFAULT 1.0,
    timeout INTEGER DEFAULT 60000,
    retry_count INTEGER DEFAULT 3,
    metadata TEXT DEFAULT '{}',
    is_active INTEGER DEFAULT 1,
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- ═════════════════════════════════════════════════════════════════════
-- 工作流相关表
-- ═════════════════════════════════════════════════════════════════════

-- 工作流配置表
CREATE TABLE IF NOT EXISTS workflows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    version TEXT DEFAULT '2.0',
    config TEXT DEFAULT '{}',
    is_active INTEGER DEFAULT 0,
    auto_import INTEGER DEFAULT 0,
    import_path TEXT DEFAULT '',
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 工作流阶段表
CREATE TABLE IF NOT EXISTS workflow_stages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    stage_order INTEGER DEFAULT 0,
    mode TEXT DEFAULT 'parallel' CHECK(mode IN ('parallel', 'sequential')),
    conditions TEXT DEFAULT '[]',
    metadata TEXT DEFAULT '{}',
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
);

-- 工作流-Agent 角色表
CREATE TABLE IF NOT EXISTS workflow_agents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id INTEGER NOT NULL,
    stage_id INTEGER,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    layer TEXT DEFAULT 'default',
    character_id INTEGER,
    api_config_id INTEGER,
    inputs TEXT DEFAULT '["user"]',
    outputs TEXT DEFAULT '["result"]',
    params TEXT DEFAULT '{}',
    order_index INTEGER DEFAULT 0,
    required INTEGER DEFAULT 1,
    parallel INTEGER DEFAULT 0,
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE SET NULL,
    FOREIGN KEY (api_config_id) REFERENCES api_configs(id) ON DELETE SET NULL
);

-- 工作流-角色关联表 (旧表，保留兼容)
CREATE TABLE IF NOT EXISTS workflow_characters (
    workflow_id INTEGER NOT NULL,
    character_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    params TEXT DEFAULT '{}',
    order_index INTEGER DEFAULT 0,
    PRIMARY KEY (workflow_id, character_id, role),
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
);

-- ═════════════════════════════════════════════════════════════════════
-- 世界书和章节
-- ═════════════════════════════════════════════════════════════════════

-- 世界书/设定书表
CREATE TABLE IF NOT EXISTS worldbooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'setting',
    content TEXT DEFAULT '{}',
    scope TEXT DEFAULT 'global',
    enabled INTEGER DEFAULT 1,
    created_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 会话/章节历史表
CREATE TABLE IF NOT EXISTS chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id INTEGER,
    chapter_number INTEGER,
    title TEXT DEFAULT '',
    content TEXT DEFAULT '',
    state_snapshot TEXT DEFAULT '{}',
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
);

-- ═════════════════════════════════════════════════════════════════════
-- 资源表
-- ═════════════════════════════════════════════════════════════════════

-- 资源表（图片、音频、角色卡文件）
CREATE TABLE IF NOT EXISTS resources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK(type IN ('image', 'audio', 'card', 'script', 'config')),
    filename TEXT,
    filepath TEXT DEFAULT '',
    size INTEGER DEFAULT 0,
    data BLOB,
    metadata TEXT DEFAULT '{}',
    checksum TEXT DEFAULT '',
    created_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- 资源分配表 (记录资源如何被使用)
CREATE TABLE IF NOT EXISTS resource_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resource_id INTEGER NOT NULL,
    alloc_type TEXT NOT NULL CHECK(alloc_type IN ('workflow', 'agent', 'api', 'system')),
    alloc_id INTEGER NOT NULL,
    alloc_params TEXT DEFAULT '{}',
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
);

-- ═════════════════════════════════════════════════════════════════════
-- 系统表
-- ═════════════════════════════════════════════════════════════════════

-- 版本表
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY
);

-- 设置表
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT '',
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- ═════════════════════════════════════════════════════════════════════
-- 索引
-- ═════════════════════════════════════════════════════════════════════

CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(name);
CREATE INDEX IF NOT EXISTS idx_workflows_active ON workflows(is_active);
CREATE INDEX IF NOT EXISTS idx_chapters_workflow ON chapters(workflow_id);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(type);
CREATE INDEX IF NOT EXISTS idx_api_configs_type ON api_configs(type);
CREATE INDEX IF NOT EXISTS idx_api_configs_active ON api_configs(is_active);
CREATE INDEX IF NOT EXISTS idx_workflow_agents_workflow ON workflow_agents(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_stages_workflow ON workflow_stages(workflow_id);
`;

export const INSERT_VERSION_SQL = `
INSERT OR REPLACE INTO schema_version (version) VALUES (?);
`;

export const CREATE_TABLE_QUERIES: Record<string, string> = {
  characters: `
    CREATE TABLE IF NOT EXISTS characters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT '',
        personality TEXT DEFAULT '',
        scenario TEXT DEFAULT '',
        first_mes TEXT DEFAULT '',
        mes_example TEXT DEFAULT '',
        creator_notes TEXT DEFAULT '',
        system_prompt TEXT DEFAULT '',
        post_history_instructions TEXT DEFAULT '',
        alternate_greetings TEXT DEFAULT '[]',
        tags TEXT DEFAULT '[]',
        creator TEXT DEFAULT 'Auto-Generated',
        character_version TEXT DEFAULT '1.0',
        extensions TEXT DEFAULT '{}',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )`,
  
  character_categories: `
    CREATE TABLE IF NOT EXISTS character_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT ''
    )`,
  
  workflow_characters: `
    CREATE TABLE IF NOT EXISTS workflow_characters (
        workflow_id INTEGER NOT NULL,
        character_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        params TEXT DEFAULT '{}',
        order_index INTEGER DEFAULT 0,
        PRIMARY KEY (workflow_id, character_id, role),
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
    )`,
  
  workflows: `
    CREATE TABLE IF NOT EXISTS workflows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        version TEXT DEFAULT '2.0',
        config TEXT DEFAULT '{}',
        is_active INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    )`,
  
  worldbooks: `
    CREATE TABLE IF NOT EXISTS worldbooks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT DEFAULT 'setting',
        content TEXT DEFAULT '{}',
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )`,
  
  chapters: `
    CREATE TABLE IF NOT EXISTS chapters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workflow_id INTEGER,
        chapter_number INTEGER,
        title TEXT DEFAULT '',
        content TEXT DEFAULT '',
        state_snapshot TEXT DEFAULT '{}',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
    )`,
  
  resources: `
    CREATE TABLE IF NOT EXISTS resources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        filename TEXT,
        data BLOB,
        metadata TEXT DEFAULT '{}',
        created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )`,
  
  schema_version: `
    CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY
    )`
};

export const DROP_ALL_TABLES_SQL = `
DROP TABLE IF EXISTS resource_allocations;
DROP TABLE IF EXISTS workflow_characters;
DROP TABLE IF EXISTS chapters;
DROP TABLE IF EXISTS resources;
DROP TABLE IF EXISTS worldbooks;
DROP TABLE IF EXISTS workflow_agents;
DROP TABLE IF EXISTS workflow_stages;
DROP TABLE IF EXISTS api_configs;
DROP TABLE IF EXISTS character_category_map;
DROP TABLE IF EXISTS character_categories;
DROP TABLE IF EXISTS characters;
DROP TABLE IF EXISTS workflows;
DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS schema_version;
`;