/**
 * manifest.js — 多模块加载清单
 *
 * 用途1（Electron / Node.js）：
 *   const { loadAll } = require('./manifest');
 *   loadAll(window);   // 将所有模块顺序注入到指定全局上下文
 *
 * 用途2（油猴 @require 多文件加载）：
 *   将下方 USERSCRIPT_REQUIRES 中的路径替换为实际可访问的 URL，
 *   添加到油猴脚本的 @require 头部，顺序加载。
 *
 * 用途3（Electron 主进程 preload / webContents.executeJavaScript）：
 *   参考 loadAllForElectron() 函数。
 */

'use strict';

const path = require('path');
const fs   = require('fs');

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

// manifest.js 自身就在 src/ 下，模块与它同级（旧版这里多拼了一层 src/，导致所有模块都报缺失）
const SRC_DIR = __dirname;

/**
 * 获取所有模块的绝对路径列表
 * @returns {string[]}
 */
function getModulePaths() {
    return MODULE_ORDER.map(f => path.join(SRC_DIR, f));
}

/**
 * Electron 模式：将所有模块内容顺序注入到渲染进程
 * 在主进程中调用：await loadAllForElectron(webContents)
 *
 * @param {Electron.WebContents} webContents
 */
async function loadAllForElectron(webContents) {
    // 先注入 IIFE 开始
    await webContents.executeJavaScript("(function(){'use strict';");

    for (const filePath of getModulePaths()) {
        const code = fs.readFileSync(filePath, 'utf8');
        await webContents.executeJavaScript(code);
    }

    // 关闭 IIFE
    await webContents.executeJavaScript('})();');
}

/**
 * 油猴多文件 @require 头部（将路径替换为实际 URL 后粘贴到脚本头）
 * 由于油猴要求 URL，本地开发可用 file:// 协议或起一个本地 HTTP 服务
 */
const USERSCRIPT_REQUIRES = MODULE_ORDER.map(
    f => `// @require      file://${SRC_DIR.replace(/\\/g, '/')}/${f}`
).join('\n');

// ─────────── CLI 辅助：打印 @require 列表 ───────────

if (require.main === module) {
    const args = process.argv.slice(2);
    if (args[0] === '--print-requires') {
        console.log('\n将以下 @require 行添加到油猴脚本头部（需先移除原来的整体 @require auto.js）：\n');
        console.log(USERSCRIPT_REQUIRES);
        console.log();
    } else {
        console.log('模块列表 (src/ 目录):');
        getModulePaths().forEach((p, i) => {
            const exists = fs.existsSync(p);
            const size = exists ? (fs.statSync(p).size / 1024).toFixed(1) + ' KB' : '缺失！';
            console.log(`  ${String(i + 1).padStart(2)}. ${MODULE_ORDER[i].padEnd(28)} ${size}`);
        });
        console.log('\n用法：');
        console.log('  node manifest.js --print-requires   # 打印油猴 @require 列表');
    }
}

module.exports = { MODULE_ORDER, SRC_DIR, getModulePaths, loadAllForElectron, USERSCRIPT_REQUIRES };
