import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 as zlibCrc32 } from 'node:zlib';

import {
  CHARACTER_CARD_PNG_SCHEMA,
  describeCharacterCardPng,
  isPng,
  readCharacterCardFromPng,
  readPngChunks,
  readPngTextChunks,
  writeCharacterCardToPng,
} from '../src/core/character-card-png.ts';

/** 1×1 透明 PNG，用来验证“原图块全部保留” */
const BASE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

function v3Card(name = '苏婉婉') {
  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name,
      description: '墓碑谷的引路人',
      personality: '冷静、克制',
      scenario: '墓碑试炼开始前',
      first_mes: '你终于来了。',
      alternate_greetings: ['钟声响了。'],
      tags: ['墓碑谷', '引路人'],
      nickname: '婉婉',
      assets: [{ type: 'image', uri: 'https://example.com/a.png', name: '立绘', ext: 'png' }],
    },
  };
}

function v2Card(name = '林风') {
  return {
    spec: 'chara_card_v2',
    spec_version: '1.0',
    data: { name, description: '执念岛上的少年', tags: ['主角'] },
  };
}

function chunkCrcPairs(png: Uint8Array): Array<{ type: string; crcOk: boolean }> {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const output: Array<{ type: string; crcOk: boolean }> = [];
  let offset = 8;
  while (offset + 12 <= png.length) {
    const length = view.getUint32(offset, false);
    const type = Buffer.from(png.slice(offset + 4, offset + 8)).toString('latin1');
    const expected = view.getUint32(offset + 8 + length, false);
    const actual = zlibCrc32(png.slice(offset + 4, offset + 8 + length));
    output.push({ type, crcOk: expected === actual });
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  return output;
}

test('写入后可以原样读回 V3 卡，且原图块完整保留', () => {
  const written = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card());
  assert.ok(isPng(written));
  assert.ok(written.length > BASE_PNG.length);

  const before = readPngChunks(new Uint8Array(BASE_PNG)).map((chunk) => chunk.type);
  const after = readPngChunks(written).map((chunk) => chunk.type);
  for (const type of before) assert.ok(after.includes(type), `缺少原块 ${type}`);
  assert.deepEqual(after.filter((type) => type === 'IHDR').length, 1);
  assert.deepEqual(after.filter((type) => type === 'IEND').length, 1);

  const read = readCharacterCardFromPng(written);
  assert.equal(read.schema, CHARACTER_CARD_PNG_SCHEMA);
  assert.equal(read.keyword, 'ccv3');
  assert.equal(read.spec, 'chara_card_v3');
  assert.equal((read.card['data'] as Record<string, unknown>)['name'], '苏婉婉');
  assert.deepEqual(read.warnings, []);
});

test('写入后每个 chunk 的 CRC 都合法', () => {
  const written = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card());
  const pairs = chunkCrcPairs(written);
  assert.ok(pairs.length >= 4);
  for (const pair of pairs) assert.ok(pair.crcOk, `${pair.type} CRC 不合法`);
});

test('可以只写 legacy chara 块，并优先读 ccv3', () => {
  const onlyChara = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v2Card(), { keyword: 'chara' });
  const read = readCharacterCardFromPng(onlyChara);
  assert.equal(read.keyword, 'chara');
  assert.equal(read.spec, 'chara_card_v2');
  assert.equal((read.card['data'] as Record<string, unknown>)['name'], '林风');

  const both = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card('苏婉婉'), { legacyCard: v2Card('林风') });
  const keywords = readPngTextChunks(both).map((chunk) => chunk.keyword);
  assert.deepEqual(keywords.sort(), ['ccv3', 'chara']);
  const preferred = readCharacterCardFromPng(both);
  assert.equal(preferred.keyword, 'ccv3');
  assert.equal((preferred.card['data'] as Record<string, unknown>)['name'], '苏婉婉');
});

test('重写会替换同名块而不是重复堆叠', () => {
  const first = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card('旧名'));
  const second = writeCharacterCardToPng(first, v3Card('新名'));
  const keywords = readPngTextChunks(second).map((chunk) => chunk.keyword);
  assert.deepEqual(keywords, ['ccv3']);
  assert.equal((readCharacterCardFromPng(second).card['data'] as Record<string, unknown>)['name'], '新名');
});

test('兼容 iTXt 明文块', () => {
  const payload = Buffer.from(JSON.stringify(v2Card('白纸')), 'utf8');
  const keyword = Buffer.from('chara');
  // keyword \0 压缩标记 0 \0 压缩方法 0 \0 语言 \0 译名 \0 正文
  const data = Buffer.concat([
    keyword,
    Buffer.from([0, 0, 0, 0, 0]),
  ]);
  const itxt = Buffer.concat([data, payload]);
  const write = (typeName: string, body: Buffer): Buffer => {
    const lengthBuf = Buffer.alloc(4);
    lengthBuf.writeUInt32BE(body.length);
    const typeBuf = Buffer.from(typeName, 'latin1');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(zlibCrc32(Buffer.concat([typeBuf, body])));
    return Buffer.concat([lengthBuf, typeBuf, body, crcBuf]);
  };
  const head = Buffer.from(BASE_PNG).subarray(0, 8);
  const chunks = readPngChunks(new Uint8Array(BASE_PNG));
  const rebuilt: Buffer[] = [head];
  for (const chunk of chunks) {
    if (chunk.type === 'IEND') rebuilt.push(write('iTXt', itxt));
    rebuilt.push(write(chunk.type, Buffer.from(chunk.data)));
  }
  const read = readCharacterCardFromPng(new Uint8Array(Buffer.concat(rebuilt)));
  assert.equal(read.keyword, 'chara');
  assert.equal((read.card['data'] as Record<string, unknown>)['name'], '白纸');
  assert.ok(!read.warnings.some((warning) => warning.includes('解析失败')));
});

test('不是 PNG、没有角色卡、以及 base64 损坏都能给出明确错误', () => {
  assert.throws(() => readCharacterCardFromPng(new Uint8Array([1, 2, 3])), /不是 PNG/);
  assert.throws(() => writeCharacterCardToPng(new Uint8Array([1, 2, 3]), v3Card()), /不是 PNG/);
  assert.throws(() => readCharacterCardFromPng(new Uint8Array(BASE_PNG)), /没有角色卡文本块/);

  const broken = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card());
  const texts = readPngChunks(broken);
  const target = texts.find((chunk) => chunk.type === 'tEXt')!;
  const nul = target.data.indexOf(0);
  const keyword = target.data.slice(0, nul);
  const body = Buffer.from('!!!not-base64!!!');
  const data = Buffer.concat([Buffer.from(keyword), Buffer.from([0]), body]);
  const write = (typeName: string, payload: Buffer): Buffer => {
    const lengthBuf = Buffer.alloc(4);
    lengthBuf.writeUInt32BE(payload.length);
    const typeBuf = Buffer.from(typeName, 'latin1');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(zlibCrc32(Buffer.concat([typeBuf, payload])));
    return Buffer.concat([lengthBuf, typeBuf, payload, crcBuf]);
  };
  const parts: Buffer[] = [Buffer.from(broken.subarray(0, 8))];
  for (const chunk of texts) {
    parts.push(write(chunk.type, chunk.type === 'tEXt' ? data : Buffer.from(chunk.data)));
  }
  assert.throws(() => readCharacterCardFromPng(new Uint8Array(Buffer.concat(parts))), /没有角色卡文本块/);
});

test('describe 输出给人看的一行摘要', () => {
  const written = writeCharacterCardToPng(new Uint8Array(BASE_PNG), v3Card());
  const summary = describeCharacterCardPng(readCharacterCardFromPng(written));
  assert.match(summary, /chara_card_v3/);
  assert.match(summary, /苏婉婉/);
  assert.match(summary, /标签 2 个/);
});
