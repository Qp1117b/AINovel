'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const manifest = require('../manifest');

test('加载清单里的每个模块都存在且顺序无重复', () => {
    assert.equal(manifest.SRC_DIR, path.join(__dirname, '..'));
    assert.equal(new Set(manifest.MODULE_ORDER).size, manifest.MODULE_ORDER.length);
    for (const file of manifest.MODULE_ORDER) {
        const target = path.join(manifest.SRC_DIR, file);
        assert.ok(fs.existsSync(target), `缺少模块: ${file}`);
    }
    // 新模块与画布工具必须在 galgame.js 之前
    assert.ok(manifest.MODULE_ORDER.indexOf('canvas-tools.js') < manifest.MODULE_ORDER.indexOf('galgame.js'));
    assert.ok(manifest.MODULE_ORDER.indexOf('formats.js') < manifest.MODULE_ORDER.indexOf('init.js'));
    assert.ok(manifest.MODULE_ORDER.indexOf('model-router.js') < manifest.MODULE_ORDER.indexOf('studio.js'));
});

test('@require 列表覆盖全部模块', () => {
    const lines = manifest.USERSCRIPT_REQUIRES.split('\n');
    assert.equal(lines.length, manifest.MODULE_ORDER.length);
    assert.ok(lines.every(line => line.startsWith('// @require')));
});
