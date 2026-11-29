/**
 * core/charx —— 角色卡打包格式 CHARX（V3）
 *
 * PNG 只能装“卡 + 一张头像”；要带走多张立绘、表情差分、语音，
 * V3 官方容器是 CHARX：一个 zip，根目录 `card.json`，资源放在子目录，
 * 卡的 `assets[].uri` 用 `embeded://assets/xxx.png` 指向包内文件。
 *
 * 这里做构建与读取两端：写入走 core/zip 的 store 模式；
 * 读取兼容 deflate（第三方工具打的包通常是压缩的），用 DecompressionStream。
 */

import { buildZip, type ZipEntry } from './zip.ts';

export const CHARX_SCHEMA = 'novel-creator/charx@1';
export const CHARX_CARD_FILE = 'card.json';
export const CHARX_ASSET_DIR = 'assets';
const MAX_ENTRIES = 256;
const MAX_BYTES = 64 * 1024 * 1024;

export interface CharxAsset {
  /** 包内文件名（不含目录），例如 su_wanwan.png */
  name: string;
  mime: string;
  bytes: Uint8Array;
}

export interface CharxPackage {
  schema: typeof CHARX_SCHEMA;
  card: Record<string, unknown>;
  assets: CharxAsset[];
  /** 卡里引用但包里没有的资源 */
  missing: string[];
  warnings: string[];
  bytes: number;
}

export interface BuildCharxOptions {
  now?: Date;
  /** 允许卡里出现未提供的 embeded 资源；默认抛错，避免交付半张卡 */
  allowMissing?: boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  json: 'application/json',
  txt: 'text/plain',
};

export function mimeFromName(name: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** 只允许单层文件名：去目录、去 `..`、去控制字符 */
export function safeAssetName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = base.replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned.includes('..')) return 'asset.bin';
  return cleaned;
}

export function charxAssetUri(name: string): string {
  return `embeded://${CHARX_ASSET_DIR}/${safeAssetName(name)}`;
}

function collectEmbededUris(card: Record<string, unknown>): string[] {
  const data = (card['data'] ?? card) as Record<string, unknown>;
  const assets = Array.isArray(data['assets']) ? data['assets'] : [];
  const uris: string[] = [];
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue;
    const uri = (asset as Record<string, unknown>)['uri'];
    if (typeof uri === 'string' && uri.startsWith('embeded://')) uris.push(uri);
  }
  return uris;
}

function uriToEntryName(uri: string): string {
  return uri.replace(/^embeded:\/\//, '').replace(/^\/+/, '');
}

export function buildCharx(
  card: Record<string, unknown>,
  assets: CharxAsset[],
  options: BuildCharxOptions = {},
): Uint8Array<ArrayBuffer> {
  const used = new Set<string>();
  const entries: ZipEntry[] = [];
  for (const asset of assets) {
    const name = safeAssetName(asset.name);
    if (used.has(name)) throw new Error(`CHARX 资源重名：${name}`);
    used.add(name);
    entries.push({ name: `${CHARX_ASSET_DIR}/${name}`, content: asset.bytes });
  }

  const missing = collectEmbededUris(card)
    .map(uriToEntryName)
    .filter((entry) => !used.has(entry.replace(`${CHARX_ASSET_DIR}/`, '')));
  if (missing.length > 0 && !options.allowMissing) {
    throw new Error(`CHARX 缺少资源：${missing.join(', ')}`);
  }

  const payload = JSON.stringify(card, null, 2);
  return buildZip([{ name: CHARX_CARD_FILE, content: payload }, ...entries], options.now ?? new Date());
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const min = Math.max(0, bytes.length - 0xffff - 22);
  for (let offset = bytes.length - 22; offset >= min; offset -= 1) {
    if (bytes[offset] === 0x50 && bytes[offset + 1] === 0x4b && bytes[offset + 2] === 0x05 && bytes[offset + 3] === 0x06) {
      return offset;
    }
  }
  return -1;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境没有 DecompressionStream，无法解压 deflate 压缩的 CHARX');
  }
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readCharx(bytes: Uint8Array): Promise<CharxPackage> {
  if (bytes.length < 22) throw new Error('不是 ZIP：文件太短');
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) throw new Error('不是 ZIP：找不到中央目录结束标记');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (count === 0) throw new Error('CHARX 是空的');
  if (count > MAX_ENTRIES) throw new Error(`CHARX 条目过多：${count} > ${MAX_ENTRIES}`);

  const decoder = new TextDecoder('utf-8');
  const warnings: string[] = [];
  const files = new Map<string, Uint8Array>();
  let total = 0;
  let cursor = centralOffset;

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('中央目录损坏：签名不匹配');
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith('/')) continue;
    if (name.includes('..') || name.startsWith('/') || /^[a-z]:/i.test(name)) {
      throw new Error(`CHARX 路径不安全：${name}`);
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`本地头损坏：${name}`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = bytes.slice(dataStart, dataStart + compressedSize);
    let content: Uint8Array;
    if (method === 0) content = raw;
    else if (method === 8) content = await inflateRaw(raw);
    else throw new Error(`不支持的压缩方式 ${method}：${name}`);
    total += content.length;
    if (total > MAX_BYTES) throw new Error('CHARX 解压后超过 64MB，拒绝继续');
    files.set(name, content);
  }

  const cardBytes = files.get(CHARX_CARD_FILE);
  if (!cardBytes) throw new Error('CHARX 根目录缺少 card.json');
  const parsed: unknown = JSON.parse(decoder.decode(cardBytes));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('card.json 不是对象');
  const card = parsed as Record<string, unknown>;

  const assets: CharxAsset[] = [];
  const names = new Set<string>();
  for (const [name, content] of files) {
    if (!name.startsWith(`${CHARX_ASSET_DIR}/`)) {
      if (name !== CHARX_CARD_FILE) warnings.push(`包内多余文件已忽略：${name}`);
      continue;
    }
    const short = name.slice(CHARX_ASSET_DIR.length + 1);
    names.add(name);
    assets.push({ name: short, mime: mimeFromName(short), bytes: content });
  }

  const missing = collectEmbededUris(card)
    .map(uriToEntryName)
    .filter((entry) => !names.has(entry));

  return { schema: CHARX_SCHEMA, card, assets, missing, warnings, bytes: bytes.length };
}
