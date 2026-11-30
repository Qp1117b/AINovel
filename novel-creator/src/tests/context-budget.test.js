'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { ContextBudget: B } = loadModules(['context-budget.js']);

test('token 估算对中文与 ASCII 有可解释结果', () => {
    assert.equal(B.estimateTokens(''), 0);
    assert.equal(B.estimateTokens('你好世界'), 4);
    assert.equal(B.estimateTokens('abcd'), 1);
    assert.equal(B.estimateTokens('你好abcd'), 3);
});

test('按 priority 装配并记录每段用量', () => {
    const result = B.assemble([
        { id: 'late', priority: 30, content: '低压段' },
        { id: 'first', priority: 10, content: '高压段' },
    ], 100);
    assert.ok(result.text.indexOf('高压段') < result.text.indexOf('低压段'));
    assert.equal(result.report.sections.length, 2);
    assert.equal(result.report.sections[0].id, 'first');
    assert.equal(result.report.used, B.estimateTokens(result.text));
    assert.deepEqual(result.report.dropped, []);
});

test('必保段装不下时截断而不是丢弃，并记录 truncated', () => {
    const content = '这是一段很长的必保正文'.repeat(20);
    const result = B.assemble([
        { id: 'required', priority: 1, content, required: true },
    ], 10);
    assert.equal(result.report.truncated.includes('required'), true);
    assert.equal(result.report.dropped.length, 0);
    assert.ok(result.text.length > 0);
    assert.ok(B.estimateTokens(result.text) <= 10);
});

test('非必保段超预算时被丢弃，并出现在 report.dropped', () => {
    const result = B.assemble([
        { id: 'must', priority: 1, content: '必保', required: true },
        { id: 'optional', priority: 2, content: '可选内容'.repeat(30) },
    ], 5);
    assert.ok(result.report.dropped.includes('optional'));
    assert.ok(result.text.includes('必保'));
    assert.equal(result.report.sections.find(section => section.id === 'optional').included, false);
});

test('truncateToTokens 是单调且安全的', () => {
    const text = '中文abc混合内容'.repeat(10);
    const small = B.truncateToTokens(text, 5);
    const large = B.truncateToTokens(text, 20);
    assert.ok(small.length <= large.length);
    assert.ok(B.estimateTokens(small) <= 5);
    assert.ok(B.estimateTokens(large) <= 20);
    assert.equal(B.truncateToTokens(text, 0), '');
});
