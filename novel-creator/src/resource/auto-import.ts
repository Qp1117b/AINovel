// ║  自动导入服务                                                  ║
// ║  监控数据库变化，自动生成角色卡并导入 SillyTavern               ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module resource/auto-import
 * 
 * Browser-compatible auto-import service.
 * Uses MutationObserver for DOM change detection, IndexedDB/locals for persistence,
 * and download links for file export. No Node.js fs/Buffer/path dependencies.
 */

import { generateCharacterCard, readCharacterFromPNG, characterToCard } from '../generators/character-card';
import type { Character } from '../database/characters';
import type { AgentRole, AutoImportConfig } from './types';
import { resourceManager } from './manager';
import { run, query, queryOne } from '../database/connection';

interface CharacterRow {
  id: number;
  name: string;
  avatar_path: string;
}

interface ImportStatus {
  characterId: number;
  characterName: string;
  imported: boolean;
  filename?: string;
  error?: string;
  timestamp: number;
}

export class AutoImportService {
  private config: AutoImportConfig = {
    enabled: false,
    importPath: '',
    watchChanges: true,
    autoGenerateCard: true,
    conflictStrategy: 'skip'
  };

  private importHistory: ImportStatus[] = [];
  private listeners: Set<(event: ImportEvent) => void> = new Set();
  private changeObserver: MutationObserver | null = null;
  private observationTarget: Element | null = null;

  configure(config: Partial<AutoImportConfig>): void {
    this.config = { ...this.config, ...config };
    console.log('[AutoImport] 配置已更新:', this.config);
  }

  async enable(): Promise<void> {
    if (this.config.enabled) {
      console.log('[AutoImport] 自动导入已启用');
      return;
    }

    this.config.enabled = true;
    
    if (this.config.watchChanges) {
      this.startWatching();
    }

    console.log('[AutoImport] 自动导入服务已启用');
    this.emit('enabled', {});
  }

  disable(): void {
    this.config.enabled = false;
    this.stopWatching();
    console.log('[AutoImport] 自动导入服务已禁用');
    this.emit('disabled', {});
  }

  async importCharacter(characterId: number): Promise<ImportStatus> {
    const status: ImportStatus = {
      characterId,
      characterName: '',
      imported: false,
      timestamp: Date.now()
    };

    try {
      const charRow = queryOne<CharacterRow>(
        'SELECT id, name, avatar_path FROM characters WHERE id = ?',
        [characterId]
      );

      if (!charRow) {
        status.error = '角色不存在';
        return status;
      }

      status.characterName = charRow.name;

      const charResource = resourceManager.get(`fcrd_${charRow.name}_char`);
      let character: Character;

      if (charResource) {
        character = charResource.data as Character;
      } else {
        character = this.loadCharacterFromDB(characterId);
        if (!character) {
          status.error = '无法加载角色数据';
          return status;
        }
      }

      const pngData = generateCharacterCard(character);
      
      const filename = `${this.sanitizeFilename(character.name)}.png`;

      if (this.config.conflictStrategy !== 'overwrite') {
        const exists = await this.checkFileExists(filename);
        if (exists) {
          if (this.config.conflictStrategy === 'skip') {
            status.imported = false;
            status.filename = filename;
            status.error = '文件已存在（跳过）';
            this.importHistory.push(status);
            this.emit('skipped', { status });
            return status;
          } else if (this.config.conflictStrategy === 'rename') {
            status.filename = await this.getUniqueFilename(character.name);
          }
        }
      }

      await this.writeFile(status.filename || filename, pngData);

      status.imported = true;
      status.filename = status.filename || filename;
      
      console.log(`[AutoImport] 角色已导入: ${status.characterName} -> ${status.filename}`);
      
    } catch (e) {
      status.error = e instanceof Error ? e.message : '未知错误';
      console.error(`[AutoImport] 导入失败: ${status.characterName}`, e);
    }

    this.importHistory.push(status);
    this.emit(status.imported ? 'imported' : 'error', { status });
    
    return status;
  }

  async importWorkflowCharacters(agents: AgentRole[]): Promise<ImportStatus[]> {
    const results: ImportStatus[] = [];

    for (const agent of agents) {
      if (agent.characterId) {
        const status = await this.importCharacter(agent.characterId);
        results.push(status);
      }
    }

    const successCount = results.filter(r => r.imported).length;
    console.log(`[AutoImport] 工作流角色导入完成: ${successCount}/${results.length} 成功`);

    this.emit('batchComplete', { results });

    return results;
  }

  async importAllCharacters(): Promise<ImportStatus[]> {
    const characters = query<{ id: number }>('SELECT id FROM characters');
    const results: ImportStatus[] = [];

    for (const char of characters) {
      const status = await this.importCharacter(char.id);
      results.push(status);
    }

    return results;
  }

  async syncImportedCharacters(): Promise<void> {
    if (!this.config.importPath) return;

    try {
      const files = await this.listImportedFiles();
      
      for (const file of files) {
        const pngData = await this.readFile(file);
        const card = readCharacterFromPNG(pngData.buffer as ArrayBuffer);
        
        if (card) {
          const charName = card.data.name;
          
          run(
            'UPDATE characters SET avatar_path = ? WHERE name = ?',
            [`${this.config.importPath}/${file}`, charName]
          );
          
          console.log(`[AutoImport] 同步角色: ${charName}`);
        }
      }
    } catch (e) {
      console.error('[AutoImport] 同步失败:', e);
    }
  }

  private startWatching(): void {
    console.log('[AutoImport] 开始监听数据库变化...');
    
    if (typeof window !== 'undefined') {
      this.changeObserver = new MutationObserver((mutations) => {
        this.emit('databaseChanged', { mutations });
      });

      const target = document.querySelector('#character-list') || document.body;
      if (target) {
        this.changeObserver.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true
        });
        this.observationTarget = target;
        console.log('[AutoImport] MutationObserver 已绑定到 DOM 元素');
      } else {
        console.warn('[AutoImport] 未找到监听目标，DOM 变化监控不可用');
      }
    }
  }

  private stopWatching(): void {
    if (this.changeObserver) {
      this.changeObserver.disconnect();
      this.changeObserver = null;
      this.observationTarget = null;
    }
  }

  private loadCharacterFromDB(characterId: number): Character | null {
    const row = queryOne<Record<string, unknown>>(
      'SELECT * FROM characters WHERE id = ?',
      [characterId]
    );

    if (!row) return null;

    return {
      id: row.id as number,
      name: row.name as string,
      description: row.description as string || '',
      personality: row.personality as string || '',
      scenario: row.scenario as string || '',
      first_mes: row.first_mes as string || '',
      mes_example: row.mes_example as string || '',
      creator_notes: row.creator_notes as string || '',
      system_prompt: row.system_prompt as string || '',
      post_history_instructions: row.post_history_instructions as string || '',
      alternate_greetings: JSON.parse((row.alternate_greetings as string) || '[]'),
      tags: JSON.parse((row.tags as string) || '[]'),
      creator: row.creator as string || 'Auto-Generated',
      character_version: row.character_version as string || '1.0',
      extensions: JSON.parse((row.extensions as string) || '{}')
    };
  }

  private sanitizeFilename(name: string): string {
    return name
      .replace(/[<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 100);
  }

  private async getUniqueFilename(name: string): Promise<string> {
    const baseName = this.sanitizeFilename(name);
    let counter = 1;
    let filename = `${baseName}.png`;

    while (await this.checkFileExists(filename)) {
      filename = `${baseName}_${counter}.png`;
      counter++;
    }

    return filename;
  }

  private async checkFileExists(filename: string): Promise<boolean> {
    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI) {
        const result = await (window as any).electronAPI.invoke('fs.exists', `${this.config.importPath}/${filename}`);
        return result;
      }

      if (typeof localStorage !== 'undefined') {
        const key = `autoimport_files_${this.sanitizeFilename(filename)}`;
        return localStorage.getItem(key) !== null;
      }

      return false;
    } catch {
      return false;
    }
  }

  private async writeFile(filename: string, data: Uint8Array): Promise<void> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      await (window as any).electronAPI.invoke('fs.writeFile', `${this.config.importPath}/${filename}`, Array.from(data));
    } else {
      const blob = new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], { type: 'image/png' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);

      if (typeof localStorage !== 'undefined') {
        const key = `autoimport_files_${this.sanitizeFilename(filename)}`;
        localStorage.setItem(key, JSON.stringify({
          name: filename,
          size: data.length,
          timestamp: Date.now()
        }));
      }
    }
  }

  private async readFile(filename: string): Promise<Uint8Array> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      const data = await (window as any).electronAPI.invoke('fs.readFile', `${this.config.importPath}/${filename}`);
      return new Uint8Array(data);
    }

    try {
      const response = await fetch(filename);
      if (!response.ok) throw new Error(`Failed to read file: ${filename}`);
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      throw new Error('浏览器环境不支持直接读取本地文件');
    }
  }

  private async listImportedFiles(): Promise<string[]> {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      const files = await (window as any).electronAPI.invoke('fs.readdir', this.config.importPath);
      return files.filter((f: string) => f.endsWith('.png'));
    }

    if (typeof localStorage !== 'undefined') {
      const files: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('autoimport_files_')) {
          try {
            const entry = JSON.parse(localStorage.getItem(key) || '{}');
            if (entry.name && entry.name.endsWith('.png')) {
              files.push(entry.name);
            }
          } catch {
            // skip malformed entries
          }
        }
      }
      return files;
    }

    return [];
  }

  getHistory(): ImportStatus[] {
    return [...this.importHistory];
  }

  getStats(): { total: number; success: number; failed: number; skipped: number } {
    return {
      total: this.importHistory.length,
      success: this.importHistory.filter(s => s.imported).length,
      failed: this.importHistory.filter(s => s.error && !s.imported).length,
      skipped: this.importHistory.filter(s => s.error === '文件已存在（跳过）').length
    };
  }

  addListener(listener: (event: ImportEvent) => void): void {
    this.listeners.add(listener);
  }

  removeListener(listener: (event: ImportEvent) => void): void {
    this.listeners.delete(listener);
  }

  private emit(type: string, data: Record<string, unknown>): void {
    const event: ImportEvent = { type, ...data, timestamp: Date.now() };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (e) {
        console.error('[AutoImport] 事件监听器错误:', e);
      }
    }
  }
}

interface ImportEvent {
  type: string;
  timestamp: number;
  [key: string]: unknown;
}

export const autoImportService = new AutoImportService();

export async function importCharacter(characterId: number): Promise<ImportStatus> {
  return autoImportService.importCharacter(characterId);
}

export async function importWorkflow(agents: AgentRole[]): Promise<ImportStatus[]> {
  return autoImportService.importWorkflowCharacters(agents);
}

export function configureAutoImport(config: Partial<AutoImportConfig>): void {
  autoImportService.configure(config);
}

export async function enableAutoImport(): Promise<void> {
  return autoImportService.enable();
}

export function disableAutoImport(): void {
  autoImportService.disable();
}