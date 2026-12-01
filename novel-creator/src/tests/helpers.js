'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC_DIR = path.join(__dirname, '..');

function createStorage() {
    const data = new Map();
    return {
        getItem(key) { return data.has(key) ? data.get(key) : null; },
        setItem(key, value) { data.set(key, String(value)); },
        removeItem(key) { data.delete(key); },
        clear() { data.clear(); },
    };
}

/**
 * 把共享闭包的纯模块加载进独立沙箱，暴露需要的全局对象。
 * 这些模块在 auto.js 中位于同一个 IIFE，单测里用 vm 复现同样的作用域。
 */
function loadModules(files, extra) {
    const source = files
        .map(file => fs.readFileSync(path.join(SRC_DIR, file), 'utf8').replace(/^\uFEFF/, ''))
        .join('\n');
    const sandbox = Object.assign({
        console,
        setTimeout,
        clearTimeout,
        setImmediate,
        localStorage: createStorage(),
        Blob: typeof Blob !== 'undefined' ? Blob : undefined,
        TextEncoder: typeof TextEncoder !== 'undefined' ? TextEncoder : undefined,
        TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : undefined,
        fetch: () => { throw new Error('测试必须显式注入 fetchImpl'); },
    }, extra || {});
    const context = vm.createContext(sandbox);
    vm.runInContext(`
        ${source}
        ;globalThis.__modules = {
            FormatSystem: typeof FormatSystem !== 'undefined' ? FormatSystem : null,
            ConfigCompat: typeof ConfigCompat !== 'undefined' ? ConfigCompat : null,
            ConfigParser: typeof ConfigParser !== 'undefined' ? ConfigParser : null,
            FormatMediaBridge: typeof FormatMediaBridge !== 'undefined' ? FormatMediaBridge : null,
            FormElements: typeof FormElements !== 'undefined' ? FormElements : null,
            ContextBudget: typeof ContextBudget !== 'undefined' ? ContextBudget : null,
            RuntimeStages: typeof RuntimeStages !== 'undefined' ? RuntimeStages : null,
            StageExport: typeof StageExport !== 'undefined' ? StageExport : null,
            GodotExport: typeof GodotExport !== 'undefined' ? GodotExport : null,
            VideoGenerator: typeof VideoGenerator !== 'undefined' ? VideoGenerator : null,
            AudioGenerator: typeof AudioGenerator !== 'undefined' ? AudioGenerator : null,
            GameRuntime: typeof GameRuntime !== 'undefined' ? GameRuntime : null,
            BookExport: typeof BookExport !== 'undefined' ? BookExport : null,
            ContentQuality: typeof ContentQuality !== 'undefined' ? ContentQuality : null,
            AssetRegistry: typeof AssetRegistry !== 'undefined' ? AssetRegistry : null,
            CharacterCards: typeof CharacterCards !== 'undefined' ? CharacterCards : null,
            WorkflowSpec: typeof WorkflowSpec !== 'undefined' ? WorkflowSpec : null,
            WorkflowRunner: typeof WorkflowRunner !== 'undefined' ? WorkflowRunner : null,
            StateMachine: typeof StateMachine !== 'undefined' ? StateMachine : null,
            ExecutionControl: typeof ExecutionControl !== 'undefined' ? ExecutionControl : null,
            CanvasTools: typeof CanvasTools !== 'undefined' ? CanvasTools : null,
            ResourceHub: typeof ResourceHub !== 'undefined' ? ResourceHub : null,
        };
    `, context, { filename: files.join('+') });
    return { context, sandbox, ...context.__modules };
}

module.exports = { loadModules, createStorage };
