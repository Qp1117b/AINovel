// ║  角色卡 PNG 生成器                                              ║
// ║  完整实现，支持嵌入 tEXt chunk                                 ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module generators/character-card
 * 
 * Browser-compatible PNG character card generator.
 * Uses pako for DEFLATE compression (replaces Node.js zlib).
 * All Buffer usage replaced with Uint8Array.
 * atob/btoa handled with universal fallback.
 */

import type { Character } from '../database/characters';
import { deflate } from 'pako';

export interface CharacterCardV2 {
  spec: 'chara_card_v2';
  spec_version: '2.0';
  data: {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    character_book: null;
    tags: string[];
    creator: string;
    character_version: string;
    extensions: Record<string, unknown>;
  };
}

// ==================== PNG 编码相关 ====================

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(data: Uint8Array, seed: number = 0xFFFFFFFF): number {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c;
  }
  
  let crc = seed;
  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createChunk(name: string, data: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const crcData = new Uint8Array(nameBytes.length + data.length);
  crcData.set(nameBytes, 0);
  crcData.set(data, nameBytes.length);
  
  const crc = crc32(crcData);
  
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  
  view.setUint32(0, data.length, false);
  chunk.set(nameBytes, 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc, false);
  
  return chunk;
}

function createTextChunk(keyword: string, text: string): Uint8Array {
  const keywordBytes = new TextEncoder().encode(keyword);
  const textBytes = new TextEncoder().encode(text);
  
  const data = new Uint8Array(keywordBytes.length + 1 + textBytes.length);
  data.set(keywordBytes, 0);
  data[keywordBytes.length] = 0;
  data.set(textBytes, keywordBytes.length + 1);
  
  return createChunk('tEXt', data);
}

// ==================== Base64 编码 (Universal) ====================

function base64Encode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    
    const triplet = (a << 16) | (b << 8) | c;
    
    result += chars[(triplet >> 18) & 0x3F];
    result += chars[(triplet >> 12) & 0x3F];
    result += i + 1 < bytes.length ? chars[(triplet >> 6) & 0x3F] : '=';
    result += i + 2 < bytes.length ? chars[triplet & 0x3F] : '=';
  }
  
  return result;
}

function base64DecodeToArray(base64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) {
    lookup[chars.charCodeAt(i)] = i;
  }
  lookup[chars.indexOf('=')] = 0;
  
  const cleanBase64 = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = cleanBase64.length;
  let outputLen = len * 3 / 4;
  if (cleanBase64[len - 1] === '=') outputLen--;
  if (cleanBase64[len - 2] === '=') outputLen--;
  
  const bytes = new Uint8Array(outputLen);
  let bytePos = 0;
  
  for (let i = 0; i < len; i += 4) {
    const a = lookup[cleanBase64.charCodeAt(i)];
    const b = lookup[cleanBase64.charCodeAt(i + 1)];
    const c = lookup[cleanBase64.charCodeAt(i + 2)];
    const d = lookup[cleanBase64.charCodeAt(i + 3)];
    
    const triplet = (a << 18) | (b << 12) | (c << 6) | d;
    
    bytes[bytePos++] = (triplet >> 16) & 0xFF;
    if (cleanBase64[i + 2] !== '=') bytes[bytePos++] = (triplet >> 8) & 0xFF;
    if (cleanBase64[i + 3] !== '=') bytes[bytePos++] = triplet & 0xFF;
  }
  
  return bytes;
}

// ==================== PNG chunk utilities ====================

interface PngChunk {
  type: string;
  data: Uint8Array;
  offset: number;
  length: number;
}

function parsePngChunks(pngBuffer: Uint8Array): PngChunk[] {
  const chunks: PngChunk[] = [];
  let offset = 8;
  
  while (offset < pngBuffer.length) {
    const view = new DataView(pngBuffer.buffer, pngBuffer.byteOffset + offset, pngBuffer.length - offset);
    if (offset + 12 > pngBuffer.length) break;
    
    const length = view.getUint32(0, false);
    const type = String.fromCharCode(
      view.getUint8(4), view.getUint8(5), view.getUint8(6), view.getUint8(7)
    );
    
    const data = pngBuffer.slice(offset + 8, offset + 8 + length);
    chunks.push({ type, data, offset, length });
    
    offset += 12 + length;
  }
  
  return chunks;
}

function buildPngFromChunks(chunks: PngChunk[]): Uint8Array {
  const parts: Uint8Array[] = [PNG_SIGNATURE];
  
  for (const chunk of chunks) {
    parts.push(createChunk(chunk.type, chunk.data));
  }
  
  let totalSize = 0;
  for (const part of parts) totalSize += part.length;
  
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  
  return result;
}

function insertTextChunkIntoPng(pngBuffer: Uint8Array, keyword: string, text: string): Uint8Array {
  const chunks = parsePngChunks(pngBuffer);
  
  const textChunkData = new Uint8Array(0);
  const newTextChunk: PngChunk = {
    type: 'tEXt',
    data: (() => {
      const keywordBytes = new TextEncoder().encode(keyword);
      const textBytes = new TextEncoder().encode(text);
      const data = new Uint8Array(keywordBytes.length + 1 + textBytes.length);
      data.set(keywordBytes, 0);
      data[keywordBytes.length] = 0;
      data.set(textBytes, keywordBytes.length + 1);
      return data;
    })(),
    offset: -1,
    length: 0
  };
  
  const newChunks: PngChunk[] = [];
  let ihdrAdded = false;
  
  for (const chunk of chunks) {
    newChunks.push(chunk);
    if (chunk.type === 'IHDR' && !ihdrAdded) {
      newChunks.push(newTextChunk);
      ihdrAdded = true;
    }
  }
  
  return buildPngFromChunks(newChunks);
}

// ==================== 核心功能 ====================

export function characterToCard(character: Character): CharacterCardV2 {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: character.name,
      description: character.description || '',
      personality: character.personality || '',
      scenario: character.scenario || '',
      first_mes: character.first_mes || '',
      mes_example: character.mes_example || '',
      creator_notes: character.creator_notes || '',
      system_prompt: character.system_prompt || '',
      post_history_instructions: character.post_history_instructions || '',
      alternate_greetings: character.alternate_greetings || [],
      character_book: null,
      tags: character.tags || [],
      creator: character.creator || 'Auto-Generated',
      character_version: character.character_version || '1.0',
      extensions: character.extensions || {}
    }
  };
}

export function generateCharacterCardPNG(
  character: Character,
  imageData?: ArrayBuffer | Uint8Array | string
): ArrayBuffer {
  const card = characterToCard(character);
  const cardJson = JSON.stringify(card);
  const base64Data = base64Encode(cardJson);
  
  if (imageData) {
    let pngBuffer: Uint8Array;
    
    if (typeof imageData === 'string') {
      pngBuffer = base64DecodeToArray(imageData);
    } else if (imageData instanceof Uint8Array) {
      pngBuffer = new Uint8Array(imageData.buffer, imageData.byteOffset, imageData.byteLength);
    } else {
      pngBuffer = new Uint8Array(imageData);
    }
    
    let valid = true;
    for (let i = 0; i < 8; i++) {
      if (pngBuffer[i] !== PNG_SIGNATURE[i]) {
        valid = false;
        break;
      }
    }
    
    if (valid && pngBuffer.length > 8) {
      const result = insertTextChunkIntoPng(pngBuffer, 'chara', base64Data);
      return result.buffer as ArrayBuffer;
    }
  }
  
  const width = 1;
  const height = 1;
  
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  
  const rawData = new Uint8Array([
    0,
    128,
    128,
    128,
  ]);
  
  const compressedData = deflate(rawData, { level: 9 });
  const idatData = new Uint8Array(compressedData.buffer, compressedData.byteOffset, compressedData.byteLength);
  
  const iendData = new Uint8Array(0);
  
  const chunks: Uint8Array[] = [];
  
  chunks.push(PNG_SIGNATURE);
  chunks.push(createChunk('IHDR', ihdrData));
  chunks.push(createTextChunk('chara', base64Data));
  chunks.push(createChunk('IDAT', idatData));
  chunks.push(createChunk('IEND', iendData));
  
  let totalSize = 0;
  for (const chunk of chunks) totalSize += chunk.length;
  
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  
  return result.buffer as ArrayBuffer;
}

export function generateCharacterCard(
  character: Character,
  imageData?: ArrayBuffer | Uint8Array | string
): Uint8Array {
  const buffer = generateCharacterCardPNG(character, imageData);
  return new Uint8Array(buffer);
}

export function readCharacterFromPNG(pngData: ArrayBuffer | Uint8Array): CharacterCardV2 | null {
  let data: Uint8Array;
  if (pngData instanceof ArrayBuffer) {
    data = new Uint8Array(pngData);
  } else {
    data = new Uint8Array(pngData.buffer, pngData.byteOffset, pngData.byteLength);
  }
  
  for (let i = 0; i < 8; i++) {
    if (data[i] !== PNG_SIGNATURE[i]) {
      return null;
    }
  }
  
  const view = new DataView(data.buffer, data.byteOffset);
  let offset = 8;
  let charaBase64: string | null = null;
  
  while (offset + 12 <= data.length) {
    const length = view.getUint32(offset, false);
    const name = String.fromCharCode(
      data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]
    );
    
    if (name === 'tEXt') {
      const textData = data.slice(offset + 8, offset + 8 + length);
      
      let nullIndex = -1;
      for (let i = 0; i < textData.length; i++) {
        if (textData[i] === 0) {
          nullIndex = i;
          break;
        }
      }
      
      if (nullIndex > 0) {
        const keywordBytes = textData.slice(0, nullIndex);
        const keyword = String.fromCharCode(...keywordBytes);
        if (keyword.toLowerCase() === 'chara') {
          const textBytes = textData.slice(nullIndex + 1);
          const textChars = new Uint8Array(textBytes.length);
          textChars.set(textBytes);
          charaBase64 = new TextDecoder().decode(textChars);
          break;
        }
      }
    }
    
    offset += 12 + length;
  }
  
  if (!charaBase64) {
    return null;
  }
  
  try {
    const jsonBytes = base64DecodeToArray(charaBase64);
    const json = new TextDecoder().decode(jsonBytes);
    const card = JSON.parse(json);
    if (card.spec === 'chara_card_v2' || card.spec === 'chara_card_v3') {
      return card;
    }
    return null;
  } catch {
    return null;
  }
}

export function importFromV2JSON(json: string): Character | null {
  try {
    const card = JSON.parse(json);
    if (card.spec !== 'chara_card_v2' && card.spec !== 'chara_card_v3') {
      return null;
    }
    
    const data = card.data;
    return {
      name: data.name,
      description: data.description || '',
      personality: data.personality || '',
      scenario: data.scenario || '',
      first_mes: data.first_mes || '',
      mes_example: data.mes_example || '',
      creator_notes: data.creator_notes || '',
      system_prompt: data.system_prompt || '',
      post_history_instructions: data.post_history_instructions || '',
      alternate_greetings: data.alternate_greetings || [],
      tags: data.tags || [],
      creator: data.creator || 'Imported',
      character_version: data.character_version || '1.0',
      extensions: data.extensions || {}
    };
  } catch {
    return null;
  }
}

export function exportToJSON(character: Character, format: 'v2' | 'v1' = 'v2'): string {
  if (format === 'v1') {
    return JSON.stringify({
      name: character.name,
      description: character.description,
      personality: character.personality,
      scenario: character.scenario,
      first_mes: character.first_mes,
      mes_example: character.mes_example,
      creator_notes: character.creator_notes,
      system_prompt: character.system_prompt,
      post_history_instructions: character.post_history_instructions,
      alternate_greetings: character.alternate_greetings,
      tags: character.tags,
      creator: character.creator
    }, null, 2);
  }
  
  const card = characterToCard(character);
  return JSON.stringify(card, null, 2);
}

export function getCharacterCardDataURL(character: Character): string {
  const buffer = generateCharacterCard(character);
  let binary = '';
  for (let i = 0; i < buffer.length; i++) {
    binary += String.fromCharCode(buffer[i]);
  }
  const base64 = (typeof btoa === 'function')
    ? btoa(binary)
    : base64Encode(binary);
  return `data:image/png;base64,${base64}`;
}