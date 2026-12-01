/**
 * build.js — 自动化小说创作系统构建脚本
 *
 * 功能：将 src/ 下的24个模块拼接打包为单文件 auto.js
 * 策略：直接文本拼接（非 ESM bundle），保持原始闭包共享作用域
 * 用法：node build.js
 *       node build.js --watch    (监听变化自动重建)
 *       node build.js --minify   (压缩输出)
 */

const fs   = require('fs');
const path = require('path');

// ─────────── 配置 ───────────

const SRC_DIR  = __dirname;  // 模块文件直接在此目录
const OUT_FILE = path.join(__dirname, 'auto.js');

/** 模块加载顺序（严格保持，共享闭包作用域） */
const MODULE_ORDER = [
    'config.js',
    'errors.js',
    'state.js',
    'utils.js',
    'config-parser.js',
    'config-compat.js',    // 配置兼容层：类型/mode 推断、重复源去重、坏配置隔离
    'indexeddb.js',
    'storage.js',
    'formats.js',           // 六形态规格 / 质量审计 / 发布门禁 / 编排式补齐
    'format-media-bridge.js', // 形态初始属性 → 图像/视频/音频 API 参数
    'form-elements.js',     // 六形态要素对齐 / 内容质量 / 补齐清单
    'context-budget.js',    // 长上下文预算装配 / 必保段截断 / 可解释报告
    'runtime-stages.js',    // Galgame 舞台时间线 / 视频分镜调度 / 字幕 cue
    'stage-export.js',      // Galgame 独立播放器 / 视频分镜清单 + FFmpeg 脚本
    'video-generator.js',   // 视频 API 提交/轮询/下载与并发池
    'game-runtime.js',      // 互动小说/游戏：选项条件 / 可达性 / 路径模拟 / 独立 HTML
    'godot-export.js',      // 游戏形态：Godot 4 场景骨架 / GDScript 状态机导出
    'book-export.js',       // 成书导出：TXT / Markdown / 独立 HTML / EPUB 3
    'asset-registry.js',    // 生成资产登记：把 IndexedDB 产物回灌到质量审计
    'content-quality.js',   // 形态内容质量：真实媒体/演出/游戏结构还原与评分
    'character-cards.js',   // 角色卡 chara_card_v2 / 自定义函数 / 接口契约
    'mapping-manager.js',
    'worldbook.js',
    'branch.js',
    'agent-state.js',
    'api.js',
    'model-router.js',      // 统一资源目录 / 多模型回退 / 冷却 / 并发池
    'preflight.js',
    'notify.js',
    'modal.js',
    'snapshot.js',
    'media-store.js',
    'audio-generator.js',   // TTS：MiniMax Speech / OpenAI 兼容 + 角色卡音色桥接
    'styles.js',
    'ui.js',
    'config-editor.js',
    'agent-workshop.js',    // AI Agent 工坊（通用生成器 + 主/子AI协作）
    'canvas-tools.js',      // 画布几何 / 历史栈 / 连线校验
    'galgame.js',
    'history-ui.js',
    'workflow.js',
    'workflow-spec.js',     // 工作流 DAG / 串并行 / map-reduce / 复用模板
    'workflow-runner.js',   // 按 spec 执行：重试 / 超时 / 并发池 / 分支 / 续跑
    'state-machine.js',     // 脱离酒馆的轻量状态机（XState 风格）
    'execution-control.js', // 状态机桥接 / 阶段事件 / 暂停门 / 断点续跑
    'studio.js',            // 专业工作室面板（六形态 / 要素 / 角色卡 / 资源 / 画布 / 工作流 / 状态机 / 体检）
    'init.js',
];

const USERSCRIPT_HEADER = `\
// ==UserScript==
// @name         自动化小说创作系统
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  SillyTavern 自动化小说创作系统，支持多Agent协作、分层分类型预选、状态快照、历史管理
// @author       nosay137
// @run-at       document-idle
// @match        http://127.0.0.1:8000/
// @match        http://localhost:8000/
// @icon         NULL
// @require      https://cdn.jsdelivr.net/npm/marked/marked.min.js
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @require      https://unpkg.com/gpt-tokenizer
// @grant        none
// ==/UserScript==
`;

// ─────────── 构建函数 ───────────

function build(options = {}) {
    const startTime = Date.now();
    const chunks = [USERSCRIPT_HEADER, '', '(function () {', "    'use strict';", ''];

    let totalLines = 0;

    for (const file of MODULE_ORDER) {
        const filePath = path.join(SRC_DIR, file);
        if (!fs.existsSync(filePath)) {
            console.error(`[build] ✗ 缺少模块文件: ${file}`);
            process.exit(1);
        }
        // 去掉 utf8 BOM：单个模块带 BOM 时，拼进 auto.js 会变成文件中间的乱码字符
        const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
        const lines = content.split('\n').length;
        totalLines += lines;
        chunks.push(content);
        chunks.push('');  // 模块间空行
        console.log(`  + ${file.padEnd(28)} (${lines} 行)`);
    }

    chunks.push('})();');

    let output = chunks.join('\n');

    if (options.minify) {
        // 简单压缩：移除纯注释行和多余空行（不破坏字符串内容）
        // 注：如需深度压缩请用 terser，此处仅做轻量处理
        output = output
            .replace(/^[ \t]*\/\/(?![ \t]*@|[ \t]*=).*$/gm, '')   // 移除纯注释行（保留 @UserScript 头）
            .replace(/\n{3,}/g, '\n\n');                            // 折叠3+连续空行为2行
        console.log('[build] 已启用轻量压缩');
    }

    fs.writeFileSync(OUT_FILE, output, 'utf8');

    const outSize  = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
    const elapsed  = Date.now() - startTime;
    console.log(`\n✓ 构建成功：auto.js  (${outSize} KB | ${totalLines} 行 | ${elapsed}ms)\n`);
}

// ─────────── CLI ───────────

const args    = process.argv.slice(2);
const watch   = args.includes('--watch');
const minify  = args.includes('--minify');

console.log('\n=== 自动化小说创作系统 - 构建器 ===\n');
build({ minify });

if (watch) {
    console.log('👀 监听 src/ 目录变化...\n');
    let debounceTimer = null;
    fs.watch(SRC_DIR, { recursive: true }, (event, filename) => {
        if (!filename || !filename.endsWith('.js')) return;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            console.log(`[watch] 检测到变更: ${filename}`);
            try {
                build({ minify });
            } catch (e) {
                console.error('[watch] 构建失败:', e.message);
            }
        }, 300);
    });
}
