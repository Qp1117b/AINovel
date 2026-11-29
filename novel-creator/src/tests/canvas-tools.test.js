'use strict';

const test = require('node:test');
// vm 沙箱里的对象来自另一个 realm，原型不同，用宽松 deepEqual 比较结构
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { CanvasTools: C } = loadModules(['canvas-tools.js']);

test('包围盒与中心点', () => {
    assert.deepEqual(C.boundsOf([]), { x: 0, y: 0, width: 0, height: 0 });
    const bounds = C.boundsOf([
        { id: 1, x: 10, y: 20 },
        { id: 2, x: 100, y: 80 },
    ], 120, 70);
    assert.equal(bounds.x, 10);
    assert.equal(bounds.y, 20);
    assert.equal(bounds.width, 210);
    assert.equal(bounds.height, 130);
    assert.deepEqual(C.centerOf({ x: 0, y: 0, width: 100, height: 40 }), { x: 50, y: 20 });
});

test('六向对齐与等距分布都是纯函数', () => {
    const nodes = [
        { id: 1, x: 0, y: 0 },
        { id: 2, x: 100, y: 50 },
        { id: 3, x: 400, y: 150 },
    ];
    const left = C.alignNodes(nodes, 'left');
    assert.equal(left.length, 2);
    assert.ok(left.every(move => move.x === 0));
    assert.deepEqual(C.alignNodes(nodes, 'unknown'), []);
    assert.deepEqual(C.alignNodes([nodes[0]], 'left'), []);

    const center = C.alignNodes(nodes.slice(0, 2), 'center');
    assert.equal(center[0].x, 50);

    const distributed = C.distributeNodes(nodes, 'x');
    assert.equal(distributed.length, 1);
    assert.equal(distributed[0].id, 2);
    assert.equal(distributed[0].x, 200);
    assert.deepEqual(C.distributeNodes(nodes.slice(0, 2), 'x'), []);
});

test('框选支持包含与相交两种模式', () => {
    const nodes = [{ id: 1, x: 0, y: 0 }, { id: 2, x: 200, y: 200 }];
    const rect = { x: -10, y: -10, width: 150, height: 100 };
    assert.deepEqual(C.nodesInRect(nodes, rect, 120, 70, 'contain'), [1]);
    assert.deepEqual(C.nodesInRect(nodes, { x: 90, y: 0, width: 50, height: 50 }, 120, 70, 'intersect'), [1]);
    assert.equal(C.snapToGrid(77, 50), 100);
    assert.equal(C.snapToGrid(77, 0), 77);
});

test('fitView 把节点装进视口并居中', () => {
    const view = C.fitView({ x: 0, y: 0, width: 1000, height: 500 }, 800, 600, 60);
    assert.equal(view.scale, 0.68);
    assert.equal(view.offsetX, 60);
    assert.equal(view.offsetY, 130);
    const tiny = C.fitView({ x: 0, y: 0, width: 100, height: 60 }, 800, 600, 60);
    assert.equal(tiny.scale, 2.5);
});

test('连线校验识别自环、重复目标、断边和死路', () => {
    const nodes = [
        { id: 1, resultMap: { a: 1, b: 2, c: 2 } },
        { id: 2, resultMap: {} },
        { id: 3, resultMap: { x: 99 } },
        { id: 4, type: 'end', resultMap: {} },
    ];
    const report = C.validateConnections(nodes);
    const codes = report.issues.map(issue => issue.code);
    assert.ok(codes.includes('SELF_LOOP'));
    assert.ok(codes.includes('DUPLICATE_TARGET'));
    assert.ok(codes.includes('MISSING_TARGET'));
    assert.ok(codes.includes('NO_EXIT'));
    assert.equal(report.ok, false);
    assert.deepEqual(C.edgeTargets({ resultMap: { a: 0, b: '', c: 2 } }), [{ key: 'c', target: 2 }]);

    const clean = C.validateConnections([
        { id: 1, resultMap: { next: 2 } },
        { id: 2, type: 'end', resultMap: {} },
    ]);
    assert.equal(clean.ok, true);
    assert.equal(clean.issues.length, 0);
});

test('撤销栈支持 redo 分支丢弃与容量限制', () => {
    const history = new C.HistoryStack(2);
    history.push({ id: 1 });
    history.push({ id: 2 });
    assert.equal(history.canUndo, true);
    assert.deepEqual(history.undo(), { id: 2 });
    history.push({ id: 3 });
    assert.equal(history.canRedo, false);
    assert.equal(history.size, 2);
    history.clear();
    assert.equal(history.canUndo, false);
});

test('选择模型支持多选、切换与全选', () => {
    const selection = new C.SelectionModel([1, 2]);
    assert.equal(selection.size, 2);
    selection.toggle(2).add(3).remove(1);
    // toggle(2) 先把 2 移除，add(3) 再 remove(1) 后只剩 3
    assert.deepEqual(selection.list().sort(), [3]);
    selection.selectAll([7, 8]);
    assert.deepEqual(selection.list(), [7, 8]);
    selection.clear();
    assert.equal(selection.empty, true);
});
