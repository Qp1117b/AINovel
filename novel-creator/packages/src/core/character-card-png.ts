/**
 * core/character-card-png —— 角色卡的 PNG 容器
 *
 * 酒馆生态的角色卡是“一张 PNG + 文本块”：`tEXt`/`iTXt` 里放 base64 的
 * JSON（`chara` 放 V2、`ccv3` 放 V3）。这里做两件事：
 *   1. 从 PNG 里读出角色卡 JSON（大小写、压缩、旧字段都能兼容）；
 *   2. 把角色卡写回 PNG（保留原图所有块，重算 CRC，先删同名字段再插）。
 *
 * 纯字节实现，不依赖 Buffer / btoa，浏览器与 Node 共用。
 */

export const CHARACTER_CARD_PNG_SCHEMA = 'novel-creator/character-card-png@1';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CARD_KEYWORDS = new Set(['ccv3', 'chara']);
const TEXT_CHUNKS = new Set(['tEXt', 'iTXt', 'zTXt']);

export interface PngChunk {
  type: string;
  data: Uint8Array;
}

export interface PngTextChunk {
  keyword: string;
  text: string;
  kind: 'tEXt' | 'iTXt';
}

export interface CharacterCardPngRead {
  schema: typeof CHARACTER_CARD_PNG_SCHEMA;
  /** 命中的文本块名：优先 ccv3，其次 chara */
  keyword: string;
  /** 角色卡 spec：chara_card_v2 / chara_card_v3 */
  spec: string;
  card: Record<string, unknown>;
  keywords: string[];
  warnings: string[];
}

export interface WriteCharacterCardPngOptions {
  /** 写哪个字段，默认 ccv3 */
  keyword?: 'ccv3' | 'chara';
  /** 同时写一份 V2 兼容块（chara） */
  legacyCard?: unknown;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64.length; index += 1) table[BASE64.charCodeAt(index)] = index;
  return table;
})();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    output += BASE64[(triple >> 18) & 0x3f];
    output += BASE64[(triple >> 12) & 0x3f];
    output += index + 1 < bytes.length ? BASE64[(triple >> 6) & 0x3f] : '=';
    output += index + 2 < bytes.length ? BASE64[triple & 0x3f] : '=';
  }
  return output;
}

function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    if (character === '=') break;
    const value = BASE64_LOOKUP[character.charCodeAt(0)];
    if (value === undefined || value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(output);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export function readPngChunks(bytes: Uint8Array): PngChunk[] {
  if (!isPng(bytes)) throw new Error('不是 PNG：文件头不匹配');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: PngChunk[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = decoder.decode(bytes.slice(offset + 4, offset + 8));
    const data = bytes.slice(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  return chunks;
}

function readTextChunk(chunk: PngChunk): PngTextChunk | null {
  if (chunk.type === 'tEXt') {
    const nul = chunk.data.indexOf(0);
    if (nul < 0) return null;
    return {
      keyword: decoder.decode(chunk.data.slice(0, nul)),
      text: decoder.decode(chunk.data.slice(nul + 1)),
      kind: 'tEXt',
    };
  }
  if (chunk.type === 'iTXt') {
    const nul = chunk.data.indexOf(0);
    if (nul < 0) return null;
    const keyword = decoder.decode(chunk.data.slice(0, nul));
    const compressed = chunk.data[nul + 1] === 1;
    if (compressed) return null; // 压缩 iTXt 极罕见，交给上层记 warning
    let cursor = nul + 3;
    const languageEnd = chunk.data.indexOf(0, cursor);
    if (languageEnd < 0) return null;
    cursor = languageEnd + 1;
    const translatedEnd = chunk.data.indexOf(0, cursor);
    if (translatedEnd < 0) return null;
    cursor = translatedEnd + 1;
    return { keyword, text: decoder.decode(chunk.data.slice(cursor)), kind: 'iTXt' };
  }
  return null;
}

export function readPngTextChunks(bytes: Uint8Array): PngTextChunk[] {
  return readPngChunks(bytes)
    .map(readTextChunk)
    .filter((chunk): chunk is PngTextChunk => chunk !== null);
}

function parseCardJson(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const candidates = [trimmed];
  if (trimmed.startsWith('{')) candidates.push(trimmed);
  else candidates.push(new TextDecoder('utf-8').decode(base64ToBytes(trimmed)));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // 继续尝试另一种编码
    }
  }
  throw new Error('角色卡 JSON 解析失败：既不是明文 JSON，也不是合法的 base64 JSON');
}

/**
 * 从 PNG 读角色卡。优先级 ccv3 > chara；大小写不敏感。
 * 返回原始 JSON（{ spec, data }），不在此处做字段迁移。
 */
export function readCharacterCardFromPng(bytes: Uint8Array): CharacterCardPngRead {
  const warnings: string[] = [];
  const texts = readPngTextChunks(bytes);
  const keywords = texts.map((chunk) => chunk.keyword);
  if (bytes.length > 8 && readPngChunks(bytes).some((chunk) => chunk.type === 'zTXt')) {
    warnings.push('存在 zTXt 压缩文本块，未解压；若角色卡在其中需要先解压。');
  }
  const ordered = [...texts].sort((a, b) => {
    const rank = (keyword: string): number => (keyword.toLowerCase() === 'ccv3' ? 0 : keyword.toLowerCase() === 'chara' ? 1 : 2);
    return rank(a.keyword) - rank(b.keyword);
  });
  for (const chunk of ordered) {
    if (!CARD_KEYWORDS.has(chunk.keyword.toLowerCase())) continue;
    let card: Record<string, unknown>;
    try {
      card = parseCardJson(chunk.text);
    } catch (error) {
      warnings.push(`${chunk.keyword} 解析失败：${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const spec = typeof card['spec'] === 'string' ? card['spec'] : 'chara_card_v2';
    if (!card['data'] || typeof card['data'] !== 'object') {
      warnings.push(`${chunk.keyword} 缺少 data 字段，按 V2 裸字段处理`);
    }
    return {
      schema: CHARACTER_CARD_PNG_SCHEMA,
      keyword: chunk.keyword.toLowerCase(),
      spec,
      card: card['data'] && typeof card['data'] === 'object' ? card : { spec: 'chara_card_v2', spec_version: '1.0', data: card },
      keywords,
      warnings,
    };
  }
  throw new Error(`PNG 里没有角色卡文本块（找到：${keywords.join(', ') || '无'}）`);
}

function chunkBytes(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(12 + data.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, data.length, false);
  output.set(encoder.encode(type), 4);
  output.set(data, 8);
  const crcInput = output.slice(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return output;
}

function textChunkData(keyword: string, text: string): Uint8Array {
  const head = encoder.encode(keyword);
  const body = encoder.encode(text);
  const data = new Uint8Array(head.length + 1 + body.length);
  data.set(head, 0);
  data[head.length] = 0;
  data.set(body, head.length + 1);
  return data;
}

export function writeCharacterCardToPng(
  png: Uint8Array,
  card: unknown,
  options: WriteCharacterCardPngOptions = {},
): Uint8Array {
  if (!isPng(png)) throw new Error('不是 PNG：文件头不匹配');
  const keyword = options.keyword ?? 'ccv3';
  const payload = bytesToBase64(encoder.encode(JSON.stringify(card)));
  const legacyPayload = options.legacyCard
    ? bytesToBase64(encoder.encode(JSON.stringify(options.legacyCard)))
    : undefined;

  const chunks = readPngChunks(png);
  const kept = chunks.filter((chunk) => {
    if (chunk.type !== 'tEXt' && chunk.type !== 'iTXt') return true;
    const parsed = readTextChunk(chunk);
    const name = parsed?.keyword.toLowerCase() ?? '';
    if (name === keyword.toLowerCase()) return false;
    if (legacyPayload && name === 'chara' && keyword.toLowerCase() !== 'chara') return false;
    return true;
  });

  const insertAt = Math.max(0, kept.findIndex((chunk) => chunk.type === 'IEND'));
  const additions: PngChunk[] = [{ type: 'tEXt', data: textChunkData(keyword, payload) }];
  if (legacyPayload) additions.push({ type: 'tEXt', data: textChunkData('chara', legacyPayload) });
  const merged = [...kept.slice(0, insertAt), ...additions, ...kept.slice(insertAt)];

  const parts: Uint8Array[] = [Uint8Array.from(PNG_SIGNATURE)];
  for (const chunk of merged) parts.push(chunkBytes(chunk.type, chunk.data));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function describeCharacterCardPng(read: CharacterCardPngRead): string {
  const data = (read.card['data'] ?? {}) as Record<string, unknown>;
  const name = typeof data['name'] === 'string' ? data['name'] : '未命名';
  const tags = Array.isArray(data['tags']) ? data['tags'].length : 0;
  return `${read.spec} · ${name} · 字段块 ${read.keyword} · 标签 ${tags} 个${read.warnings.length > 0 ? ` · ${read.warnings.length} 条提示` : ''}`;
}

/** 判断一块文本是否像角色卡，供批量导入时预筛。 */
export function looksLikeCardKeyword(keyword: string): boolean {
  return CARD_KEYWORDS.has(keyword.toLowerCase());
}

export function isPngTextChunkType(type: string): boolean {
  return TEXT_CHUNKS.has(type);
}
