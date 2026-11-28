// ║  SillyTavern 导入器                                              ║
// ║  自动导入角色卡到 SillyTavern                                   ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module importers/sillytavern
 * 
 * Browser-compatible SillyTavern character importer.
 * Uses fetch API for HTTP import and download links for file export.
 * No Node.js fs/Buffer/path dependencies.
 */

import { characterToCard, generateCharacterCard, type CharacterCardV2 } from '../generators/character-card';
import type { Character } from '../database/characters';

export interface SillyTavernConfig {
  baseUrl: string;
  userHandle?: string;
  apiKey?: string;
}

export interface ImportResult {
  success: boolean;
  filename?: string;
  error?: string;
}

export async function importViaAPI(
  config: SillyTavernConfig,
  character: Character,
  imageData?: Uint8Array | ArrayBuffer | string
): Promise<ImportResult> {
  try {
    const card = characterToCard(character);
    const cardJson = JSON.stringify(card);
    
    const boundary = '----FormBoundary' + Math.random().toString(36).slice(2);
    const body = buildMultipartFormData(boundary, cardJson, imageData);
    
    const headers: Record<string, string> = {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    };

    if (config.apiKey) {
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }

    const response = await fetch(`${config.baseUrl}/api/characters/import`, {
      method: 'POST',
      headers,
      body
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      return {
        success: false,
        error: `Import failed (${response.status}): ${errorText}`
      };
    }
    
    const result = await response.json();
    return {
      success: true,
      filename: result.file_name
    };
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : 'Unknown error'
    };
  }
}

export async function importToDirectory(
  charactersDir: string,
  character: Character,
  imageData?: Uint8Array | ArrayBuffer | string
): Promise<ImportResult> {
  if (typeof window !== 'undefined' && (window as any).electronAPI) {
    try {
      const filename = sanitizeFilename(character.name) + '.png';
      const filepath = `${charactersDir}/${filename}`;
      
      await (window as any).electronAPI.invoke('fs.mkdir', charactersDir, { recursive: true });
      
      const card = characterToCard(character);
      const pngData = createCardPNG(card, imageData);
      
      await (window as any).electronAPI.invoke('fs.writeFile', filepath, pngData);
      
      return { success: true, filename };
    } catch (e) {
      return {
        success: false,
        error: e instanceof Error ? e.message : 'Unknown error'
      };
    }
  }

  const card = characterToCard(character);
  const pngData = createCardPNG(card, imageData);
  const filename = sanitizeFilename(character.name) + '.png';

  const blob = new Blob([pngData.buffer.slice(pngData.byteOffset, pngData.byteOffset + pngData.byteLength) as ArrayBuffer], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { success: true, filename };
}

export function getCharactersDirectory(userDataRoot: string, userHandle: string = 'default-user'): string {
  return `${userDataRoot}/${userHandle}/characters`;
}

export async function ping(config: SillyTavernConfig): Promise<boolean> {
  try {
    const response = await fetch(`${config.baseUrl}/api/status`, {
      method: 'GET'
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function getImportedCharacters(config: SillyTavernConfig): Promise<string[]> {
  try {
    const response = await fetch(`${config.baseUrl}/api/characters/all`, {
      method: 'POST'
    });
    
    if (!response.ok) return [];
    
    const result = await response.json();
    return result.map((c: any) => c.name);
  } catch {
    return [];
  }
}

function buildMultipartFormData(boundary: string, cardJson: string, imageData?: Uint8Array | ArrayBuffer | string): Blob {
  const parts: BlobPart[] = [];
  
  parts.push(
    new Blob([`--${boundary}\r\n`]),
    new Blob([`Content-Disposition: form-data; name="file"; filename="character.json"\r\n`]),
    new Blob([`Content-Type: application/json\r\n\r\n`]),
    new Blob([cardJson])
  );
  
  if (imageData) {
    let imageBlobData: ArrayBuffer;
    if (typeof imageData === 'string') {
      const binaryString = atob(imageData);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      imageBlobData = bytes.buffer as ArrayBuffer;
    } else if (imageData instanceof Uint8Array) {
      imageBlobData = imageData.buffer.slice(imageData.byteOffset, imageData.byteOffset + imageData.byteLength) as ArrayBuffer;
    } else {
      imageBlobData = imageData;
    }

    parts.push(
      new Blob([`\r\n--${boundary}\r\n`]),
      new Blob([`Content-Disposition: form-data; name="image"; filename="avatar.png"\r\n`]),
      new Blob([`Content-Type: image/png\r\n\r\n`]),
      new Blob([imageBlobData])
    );
  }
  
  parts.push(new Blob([`\r\n--${boundary}--\r\n`]));
  
  return new Blob(parts);
}

function createCardPNG(card: CharacterCardV2, imageData?: Uint8Array | ArrayBuffer | string): Uint8Array {
  const character: Character = {
    name: card.data.name,
    description: card.data.description,
    personality: card.data.personality,
    scenario: card.data.scenario,
    first_mes: card.data.first_mes,
    mes_example: card.data.mes_example,
    creator_notes: card.data.creator_notes,
    system_prompt: card.data.system_prompt,
    post_history_instructions: card.data.post_history_instructions,
    alternate_greetings: card.data.alternate_greetings,
    tags: card.data.tags,
    creator: card.data.creator,
    character_version: card.data.character_version,
    extensions: card.data.extensions
  };
  
  return generateCharacterCard(character, imageData);
}

function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 100);
}