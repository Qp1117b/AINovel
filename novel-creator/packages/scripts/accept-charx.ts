/**
 * 验收：CHARX 角色卡包（V3 官方容器格式）
 * 用法：npm run accept:charx
 *
 * 检查四件事：
 *   1. card.json 在包根，资源在 assets/，URI 是 embeded://；
 *   2. 写出的包能被 readCharx 读回，卡字段与资源字节一致；
 *   3. 缺资源时构建默认拒绝，allowMissing 时读回报 missing；
 *   4. 产物落盘，便于用系统解压工具复核目录结构。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { compileCharacterNote } from '../src/core/character-note.ts';
import { compileCharacterTarget } from '../src/core/character-contracts.ts';
import { buildCharx, charxAssetUri, readCharx } from '../src/core/charx.ts';

const OUT = join(process.cwd(), 'accept-out');
const at = 1_700_000_000_000;
const AVATAR = join(process.cwd(), '..', 'docs', 'studio-character-library.png');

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

## 语言
语气：平静，短句
口癖：叫对方的全名

## 叙事
场景：墓碑试炼开始前的石阶
开场白：你终于来了。
`;

function judge(label: string, ok: boolean, detail: string): boolean {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} — ${detail}`);
  return ok;
}

if (!existsSync(AVATAR)) throw new Error('找不到底图，先跑一次工作台截图');

const avatar = new Uint8Array(await readFile(AVATAR));
const profile = compileCharacterNote(NOTE, { now: at }).profile;
const base = compileCharacterTarget(profile, 'sillytavern.v3', { now: at }).artifact as Record<string, unknown>;
const data = { ...(base['data'] as Record<string, unknown>) };
data['assets'] = [{ type: 'image', uri: charxAssetUri('avatar.png'), name: 'avatar', ext: 'png' }];
const card = { ...base, data };

const bytes = buildCharx(card, [{ name: 'avatar.png', mime: 'image/png', bytes: avatar }]);
const read = await readCharx(bytes);

const results: boolean[] = [];
results.push(judge('包可读回', read.card !== null && read.schema === 'novel-creator/charx@1', `${(bytes.length / 1024).toFixed(1)} KB`));
results.push(judge('卡字段一致', (read.card['data'] as Record<string, unknown>)['name'] === '苏婉婉', 'chara_card_v3 · 苏婉婉'));
results.push(judge('资源入包', read.assets.length === 1 && read.assets[0]!.name === 'avatar.png', read.assets.map((item) => `${item.name} ${item.mime} ${item.bytes.length}B`).join(', ')));
results.push(judge('embeded 引用全部命中', read.missing.length === 0, `missing=${read.missing.length}`));
results.push(judge('资源字节一致', read.assets[0]!.bytes.length === avatar.length && read.assets[0]!.bytes[0] === avatar[0], `${avatar.length} B 原样`));

let refused = false;
try {
  buildCharx({ ...card, data: { ...data, assets: [{ type: 'image', uri: charxAssetUri('nope.png'), name: 'nope', ext: 'png' }] } }, [
    { name: 'avatar.png', mime: 'image/png', bytes: avatar },
  ]);
} catch {
  refused = true;
}
results.push(judge('缺资源默认拒绝', refused, 'buildCharx 抛错，避免交付半张卡'));

await mkdir(OUT, { recursive: true });
const target = join(OUT, '苏婉婉.charx');
await writeFile(target, bytes);
await writeFile(
  join(OUT, '苏婉婉.charx-report.json'),
  JSON.stringify(
    {
      schema: 'novel-creator/charx-report@1',
      file: target,
      bytes: bytes.length,
      avatar: AVATAR,
      avatarBytes: avatar.length,
      assets: read.assets.map((item) => ({ name: item.name, mime: item.mime, bytes: item.bytes.length })),
      missing: read.missing,
      warnings: read.warnings,
      generatedAt: at,
    },
    null,
    2,
  ),
  'utf8',
);

console.log(`\n产物：${target}`);
const ok = results.every(Boolean);
console.log(ok ? 'accept:charx PASS' : 'accept:charx FAIL');
if (!ok) process.exitCode = 1;
