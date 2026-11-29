import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';

import {
  CHARX_SCHEMA,
  buildCharx,
  charxAssetUri,
  mimeFromName,
  readCharx,
  safeAssetName,
} from '../src/core/charx.ts';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function card(uris: string[]) {
  return {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: '苏婉婉',
      assets: uris.map((uri, index) => ({ type: 'image', uri, name: `立绘${index}`, ext: 'png' })),
    },
  };
}

/** 手搓一个 method=8 的 zip，验证第三方压缩包也能读 */
function deflateZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(encoder.encode(file.name));
    const raw = Buffer.from(encoder.encode(file.content));
    const packed = deflateRawSync(raw);
    const crc = zlibCrc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, centralBytes, end]));
}

test('CHARX 构建后可读回：card.json 在根，资源按 embeded:// 解析', async () => {
  const payload = card([charxAssetUri('su_wanwan.png'), charxAssetUri('smile.png')]);
  const bytes = buildCharx(payload, [
    { name: 'su_wanwan.png', mime: 'image/png', bytes: PNG_BYTES },
    { name: 'smile.png', mime: 'image/png', bytes: PNG_BYTES },
  ]);
  assert.ok(bytes.length > 100);
  const read = await readCharx(bytes);
  assert.equal(read.schema, CHARX_SCHEMA);
  assert.equal((read.card['data'] as Record<string, unknown>)['name'], '苏婉婉');
  assert.deepEqual(read.assets.map((item) => item.name).sort(), ['smile.png', 'su_wanwan.png']);
  assert.deepEqual(read.missing, []);
  assert.deepEqual(read.warnings, []);
  assert.deepEqual([...read.assets[0]!.bytes], [...PNG_BYTES]);
});

test('缺资源默认报错；allowMissing 时读回报 missing', async () => {
  const payload = card([charxAssetUri('a.png'), charxAssetUri('b.png')]);
  assert.throws(
    () => buildCharx(payload, [{ name: 'a.png', mime: 'image/png', bytes: PNG_BYTES }]),
    /CHARX 缺少资源/,
  );
  const lenient = buildCharx(payload, [{ name: 'a.png', mime: 'image/png', bytes: PNG_BYTES }], { allowMissing: true });
  const read = await readCharx(lenient);
  assert.deepEqual(read.missing, ['assets/b.png']);
  assert.equal(read.assets.length, 1);
});

test('能读第三方 deflate 压缩的 CHARX', async () => {
  const bytes = deflateZip([
    { name: 'card.json', content: JSON.stringify(card([charxAssetUri('x.png')])) },
    { name: 'assets/x.png', content: 'not-really-a-png' },
  ]);
  const read = await readCharx(bytes);
  assert.equal(read.assets[0]!.name, 'x.png');
  assert.equal(read.assets[0]!.mime, 'image/png');
  assert.deepEqual(read.missing, []);
});

test('无 card.json、非 zip、路径穿越都被拒绝', async () => {
  const noCard = deflateZip([{ name: 'assets/a.png', content: 'x' }]);
  await assert.rejects(() => readCharx(noCard), /缺少 card.json/);
  await assert.rejects(() => readCharx(Uint8Array.from([1, 2, 3])), /不是 ZIP/);

  const traversal = deflateZip([{ name: '../evil.txt', content: 'x' }]);
  await assert.rejects(() => readCharx(traversal), /路径不安全/);

  const notJson = deflateZip([{ name: 'card.json', content: 'oops' }]);
  await assert.rejects(() => readCharx(notJson), /JSON/);
});

test('资源名净化：去目录、去前导点、保留中文', () => {
  assert.equal(safeAssetName('../../etc/passwd'), 'passwd');
  assert.equal(safeAssetName('..\\..\\win.ini'), 'win.ini');
  assert.equal(safeAssetName('立绘 01.png'), '立绘_01.png');
  assert.equal(safeAssetName(''), 'asset.bin');
  assert.equal(mimeFromName('a.JPG'), 'image/jpeg');
  assert.equal(mimeFromName('a.unknownext'), 'application/octet-stream');
  assert.equal(charxAssetUri('dir/a.png'), 'embeded://assets/a.png');
});
