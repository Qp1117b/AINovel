/**
 * 验收：角色卡 PNG 容器（chara / ccv3 文本块）
 * 用法：npm run accept:card
 *
 * 检查四件事：
 *   1. 真实 PNG（docs 里的界面截图）能原样嵌入角色卡，块数量只增不减；
 *   2. 写入后所有 chunk 的 CRC 合法，IHDR/IDAT 字节不变；
 *   3. 读回的 spec / 姓名 / 标签与编译结果一致，ccv3 优先于 chara；
 *   4. 产物落盘，字节数可复查。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

import {
  compileCharacterNote,
} from '../src/core/character-note.ts';
import { compileCharacterTarget } from '../src/core/character-contracts.ts';
import { noteFromCharacterCard } from '../src/core/character-card-import.ts';
import {
  describeCharacterCardPng,
  readCharacterCardFromPng,
  readPngChunks,
  readPngTextChunks,
  writeCharacterCardToPng,
} from '../src/core/character-card-png.ts';

const OUT = join(process.cwd(), 'accept-out');
const at = 1_700_000_000_000;
const CANDIDATES = [
  join(process.cwd(), '..', 'docs', 'studio-character-library.png'),
  join(process.cwd(), '..', 'docs', 'studio-preview-text.png'),
];

const NOTE = `---
name: 苏婉婉
kind: character
status: active
tags: 墓碑谷, 引路人
---

# 苏婉婉

## 身份
姓名：苏婉婉
年龄：24
性别：女
身份：墓碑谷引路人
概述：在墓碑试炼前为生者指路，记得每一个没能走出去的名字。

## 性格
- 克制到近乎冷淡
- 对名字有执念
价值观：死者应当被记住
恐惧：忘记自己引过的人
禁忌：不谈自己的墓碑

## 语言
语气：平静，短句
口癖：叫对方的全名
语域：书面

## 叙事
场景：墓碑试炼开始前的石阶
开场白：你终于来了。
`;

function judge(label: string, ok: boolean, detail: string): boolean {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} — ${detail}`);
  return ok;
}

const basePath = CANDIDATES.find((path) => existsSync(path));
if (!basePath) throw new Error('找不到可用的底图 PNG，先跑一次工作台截图');

const note = compileCharacterNote(NOTE, { now: at });
const profile = note.profile;
const v3 = compileCharacterTarget(profile, 'sillytavern.v3', { now: at }).artifact;
const v2 = compileCharacterTarget(profile, 'sillytavern.v2', { now: at }).artifact;

const base = new Uint8Array(await readFile(basePath));
const output = writeCharacterCardToPng(base, v3, { legacyCard: v2 });

const before = readPngChunks(base);
const after = readPngChunks(output);
const read = readCharacterCardFromPng(output);
const textKeywords = readPngTextChunks(output).map((chunk) => chunk.keyword);

const results: boolean[] = [];
results.push(judge('原图块全部保留', before.every((chunk) => after.some((item) => item.type === chunk.type && item.data.length === chunk.data.length)), `${before.length} 块 → ${after.length} 块`));
results.push(judge('IHDR/IDAT 字节不变', JSON.stringify(before.filter((chunk) => chunk.type !== 'IEND')) === JSON.stringify(after.filter((chunk) => chunk.type !== 'IEND' && chunk.type !== 'tEXt')), '像素数据未被改写'));
results.push(judge('文本块就位', textKeywords.includes('ccv3') && textKeywords.includes('chara'), textKeywords.join(' + ')));

const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
let offset = 8;
let crcOk = true;
while (offset + 12 <= output.length) {
  const length = view.getUint32(offset, false);
  const typeEnd = offset + 8 + length;
  const expected = view.getUint32(typeEnd, false);
  if (crc32(output.slice(offset + 4, typeEnd)) !== expected) crcOk = false;
  const type = new TextDecoder().decode(output.slice(offset + 4, offset + 8));
  offset = typeEnd + 4;
  if (type === 'IEND') break;
}
results.push(judge('全部 chunk CRC 合法', crcOk, `${after.length} 个块逐个重算`));

const data = read.card['data'] as Record<string, unknown>;
results.push(judge('读回字段一致', read.spec === 'chara_card_v3' && data['name'] === '苏婉婉' && Array.isArray(data['tags']), describeCharacterCardPng(read)));
results.push(judge('体积只增文本块', output.length > base.length, `${base.length} B → ${output.length} B（+${output.length - base.length} B）`));

const imported = noteFromCharacterCard(read.card);
const recompiled = compileCharacterNote(imported.note, { now: at });
results.push(judge(
  '卡回纪要可再编译',
  recompiled.profile.identity.name === '苏婉婉' && imported.tags.length === 2 && imported.unmapped.length > 0 && imported.note.includes('## 扩展'),
  `${imported.name} · 标签 ${imported.tags.join('/')} · 映射 ${imported.mapped.length} 字段 · 未映射 ${imported.unmapped.length}`,
));

await mkdir(OUT, { recursive: true });
const pngPath = join(OUT, '苏婉婉.card.png');
await writeFile(pngPath, output);
await writeFile(join(OUT, '苏婉婉.imported.md'), imported.note, 'utf8');
await writeFile(
  join(OUT, '苏婉婉.card-report.json'),
  JSON.stringify(
    {
      schema: 'novel-creator/character-card-png-report@1',
      base: basePath,
      png: pngPath,
      baseBytes: base.length,
      cardBytes: output.length,
      keywords: textKeywords,
      spec: read.spec,
      summary: describeCharacterCardPng(read),
      chunks: after.map((chunk) => ({ type: chunk.type, bytes: chunk.data.length })),
      generatedAt: at,
    },
    null,
    2,
  ),
  'utf8',
);

const ok = results.every(Boolean);
console.log(`\n产物：${pngPath}`);
console.log(`底图：${basePath}`);
console.log(ok ? 'accept:card PASS' : 'accept:card FAIL');
if (!ok) process.exitCode = 1;
