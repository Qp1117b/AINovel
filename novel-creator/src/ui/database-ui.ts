// ║  数据库 UI 管理器                                              ║
// ║  角色和工作流的图形化管理界面                                   ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module ui/database-ui
 */

import { createCharacter, getAllCharacters, updateCharacter, deleteCharacter, searchCharacters, getAllCategories, createCategory, type Character, type CharacterCategory } from '../database/characters';
import { createWorkflow, getAllWorkflows, getActiveWorkflow, setActiveWorkflow, updateWorkflow, deleteWorkflow, addCharacterToWorkflow, getWorkflowCharacters, generateWorkflowConfig, type WorkflowWithRoles } from '../database/workflows';
import { generateCharacterCard, getCharacterCardDataURL, exportToJSON, importFromV2JSON } from '../generators/character-card';
import type { WorkflowConfig } from '../database/workflows';
import { importAllFromFiles, getImportStats, FileImporter } from '../services/file-importer';
import { exportDatabase } from '../database/connection';

export interface DatabaseUIOptions {
  container: HTMLElement;
  onWorkflowSelect?: (workflow: WorkflowWithRoles) => void;
  onCharacterSelect?: (character: Character) => void;
}

/**
 * 数据库 UI 管理器类
 */
export class DatabaseUI {
  private container: HTMLElement;
  private options: DatabaseUIOptions;
  private currentTab: 'characters' | 'workflows' | 'import' = 'characters';
  private characters: Character[] = [];
  private workflows: WorkflowWithRoles[] = [];
  private selectedCharacter: Character | null = null;
  private selectedWorkflow: WorkflowWithRoles | null = null;

  constructor(options: DatabaseUIOptions) {
    this.container = options.container;
    this.options = options;
    this.render();
    this.loadData();
  }

  private async loadData(): Promise<void> {
    try {
      this.characters = getAllCharacters();
      this.workflows = getAllWorkflows();
      this.refreshViews();
    } catch (e) {
      console.error('[DatabaseUI] Failed to load data:', e);
    }
  }

  private render(): void {
    this.container.innerHTML = `
      <div class="db-ui-container">
        <div class="db-ui-tabs">
          <button class="db-tab ${this.currentTab === 'characters' ? 'active' : ''}" data-tab="characters">
            📚 角色管理
          </button>
          <button class="db-tab ${this.currentTab === 'workflows' ? 'active' : ''}" data-tab="workflows">
            ⚙️ 工作流
          </button>
          <button class="db-tab ${this.currentTab === 'import' ? 'active' : ''}" data-tab="import">
            📥 导入/导出
          </button>
        </div>
        
        <div class="db-ui-content">
          <div class="db-panel-list" id="db-list-panel">
            <!-- 列表区域 -->
          </div>
          
          <div class="db-panel-detail" id="db-detail-panel">
            <!-- 详情区域 -->
          </div>
        </div>
      </div>
      
      <style>
        .db-ui-container {
          display: flex;
          flex-direction: column;
          height: 100%;
          background: #1a1a2e;
          color: #e0e0e0;
          font-family: 'Segoe UI', sans-serif;
        }
        
        .db-ui-tabs {
          display: flex;
          background: #16213e;
          padding: 8px;
          gap: 8px;
        }
        
        .db-tab {
          padding: 8px 16px;
          border: none;
          background: transparent;
          color: #888;
          cursor: pointer;
          border-radius: 4px;
          font-size: 14px;
          transition: all 0.2s;
        }
        
        .db-tab:hover {
          background: #1f3460;
          color: #fff;
        }
        
        .db-tab.active {
          background: #0f3460;
          color: #e94560;
        }
        
        .db-ui-content {
          display: flex;
          flex: 1;
          overflow: hidden;
        }
        
        .db-panel-list {
          width: 280px;
          border-right: 1px solid #333;
          overflow-y: auto;
          padding: 12px;
        }
        
        .db-panel-detail {
          flex: 1;
          overflow-y: auto;
          padding: 16px;
        }
        
        .db-list-item {
          padding: 12px;
          margin-bottom: 8px;
          background: #16213e;
          border-radius: 6px;
          cursor: pointer;
          transition: all 0.2s;
        }
        
        .db-list-item:hover {
          background: #1f3460;
        }
        
        .db-list-item.selected {
          background: #0f3460;
          border-left: 3px solid #e94560;
        }
        
        .db-list-item h4 {
          margin: 0 0 4px 0;
          font-size: 14px;
          color: #fff;
        }
        
        .db-list-item p {
          margin: 0;
          font-size: 12px;
          color: #888;
        }
        
        .db-form-group {
          margin-bottom: 16px;
        }
        
        .db-form-group label {
          display: block;
          margin-bottom: 6px;
          font-size: 12px;
          color: #888;
        }
        
        .db-form-group input,
        .db-form-group textarea,
        .db-form-group select {
          width: 100%;
          padding: 8px 12px;
          border: 1px solid #333;
          border-radius: 4px;
          background: #0a0a1e;
          color: #fff;
          font-size: 14px;
        }
        
        .db-form-group textarea {
          min-height: 80px;
          resize: vertical;
        }
        
        .db-btn {
          padding: 8px 16px;
          border: none;
          border-radius: 4px;
          cursor: pointer;
          font-size: 13px;
          transition: all 0.2s;
        }
        
        .db-btn-primary {
          background: #e94560;
          color: #fff;
        }
        
        .db-btn-primary:hover {
          background: #d63850;
        }
        
        .db-btn-secondary {
          background: #333;
          color: #fff;
        }
        
        .db-btn-secondary:hover {
          background: #444;
        }
        
        .db-btn-danger {
          background: #c0392b;
          color: #fff;
        }
        
        .db-card-preview {
          width: 200px;
          height: 300px;
          border-radius: 8px;
          background: #16213e;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 16px;
        }
        
        .db-card-preview img {
          max-width: 100%;
          max-height: 100%;
          border-radius: 8px;
        }
        
        .db-action-bar {
          display: flex;
          gap: 8px;
          margin-bottom: 16px;
        }
        
        .db-empty-state {
          text-align: center;
          padding: 40px;
          color: #666;
        }
        
        .db-search-input {
          width: 100%;
          padding: 10px 12px;
          border: 1px solid #333;
          border-radius: 6px;
          background: #0a0a1e;
          color: #fff;
          margin-bottom: 12px;
        }
      </style>
    `;

    this.setupEventListeners();
  }

  private setupEventListeners(): void {
    // Tab switching
    this.container.querySelectorAll('.db-tab').forEach(tab => {
      tab.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        const tab = target.dataset.tab as 'characters' | 'workflows' | 'import';
        if (tab) {
          this.currentTab = tab;
          this.updateTabs();
          this.refreshViews();
        }
      });
    });
  }

  private updateTabs(): void {
    this.container.querySelectorAll('.db-tab').forEach(tab => {
      const el = tab as HTMLElement;
      el.classList.toggle('active', el.dataset.tab === this.currentTab);
    });
  }

  private refreshViews(): void {
    const listPanel = this.container.querySelector('#db-list-panel') as HTMLElement;
    const detailPanel = this.container.querySelector('#db-detail-panel') as HTMLElement;

    switch (this.currentTab) {
      case 'characters':
        this.renderCharactersList(listPanel);
        this.renderCharacterDetail(detailPanel);
        break;
      case 'workflows':
        this.renderWorkflowsList(listPanel);
        this.renderWorkflowDetail(detailPanel);
        break;
      case 'import':
        this.renderImportExport(listPanel, detailPanel);
        break;
    }
  }

  private renderCharactersList(container: HTMLElement): void {
    container.innerHTML = `
      <input type="text" class="db-search-input" placeholder="搜索角色..." id="db-search">
      <div class="db-action-bar">
        <button class="db-btn db-btn-primary" id="db-add-char">+ 新建角色</button>
      </div>
      <div id="db-char-list">
        ${this.characters.length === 0 
          ? '<div class="db-empty-state">暂无角色<br><small>点击"新建角色"开始</small></div>'
          : this.characters.map(c => `
            <div class="db-list-item ${this.selectedCharacter?.id === c.id ? 'selected' : ''}" data-id="${c.id}">
              <h4>${this.escapeHtml(c.name)}</h4>
              <p>${this.escapeHtml((c.description || '').slice(0, 50))}...</p>
            </div>
          `).join('')
        }
      </div>
    `;

    // Event listeners
    container.querySelector('#db-add-char')?.addEventListener('click', () => {
      this.createNewCharacter();
    });

    container.querySelector('#db-search')?.addEventListener('input', (e) => {
      const keyword = (e.target as HTMLInputElement).value;
      this.characters = keyword ? searchCharacters(keyword) : getAllCharacters();
      this.renderCharactersList(container);
    });

    container.querySelectorAll('.db-list-item').forEach(item => {
      item.addEventListener('click', (e) => {
        const id = parseInt((item as HTMLElement).dataset.id || '0');
        this.selectedCharacter = this.characters.find(c => c.id === id) || null;
        this.refreshViews();
      });
    });
  }

  private renderCharacterDetail(container: HTMLElement): void {
    if (!this.selectedCharacter) {
      container.innerHTML = '<div class="db-empty-state">选择角色查看详情</div>';
      return;
    }

    const char = this.selectedCharacter;
    const previewUrl = getCharacterCardDataURL(char);

    container.innerHTML = `
      <div class="db-card-preview">
        <img src="${previewUrl}" alt="${this.escapeHtml(char.name)}">
      </div>
      
      <div class="db-form-group">
        <label>角色名称</label>
        <input type="text" id="db-char-name" value="${this.escapeHtml(char.name)}">
      </div>
      
      <div class="db-form-group">
        <label>描述 (description)</label>
        <textarea id="db-char-desc">${this.escapeHtml(char.description || '')}</textarea>
      </div>
      
      <div class="db-form-group">
        <label>性格 (personality)</label>
        <textarea id="db-char-personality">${this.escapeHtml(char.personality || '')}</textarea>
      </div>
      
      <div class="db-form-group">
        <label>场景 (scenario)</label>
        <textarea id="db-char-scenario">${this.escapeHtml(char.scenario || '')}</textarea>
      </div>
      
      <div class="db-form-group">
        <label>系统提示 (system_prompt)</label>
        <textarea id="db-char-system">${this.escapeHtml(char.system_prompt || '')}</textarea>
      </div>
      
      <div class="db-form-group">
        <label>标签 (JSON 数组)</label>
        <input type="text" id="db-char-tags" value="${this.escapeHtml(JSON.stringify(char.tags || []))}">
      </div>
      
      <div class="db-action-bar">
        <button class="db-btn db-btn-primary" id="db-save-char">💾 保存</button>
        <button class="db-btn db-btn-secondary" id="db-export-char">📤 导出 JSON</button>
        <button class="db-btn db-btn-danger" id="db-delete-char">🗑️ 删除</button>
      </div>
    `;

    this.setupCharacterDetailEvents(container);
  }

  private setupCharacterDetailEvents(container: HTMLElement): void {
    container.querySelector('#db-save-char')?.addEventListener('click', () => {
      if (!this.selectedCharacter?.id) return;

      const updates: Partial<Character> = {
        name: (container.querySelector('#db-char-name') as HTMLInputElement).value,
        description: (container.querySelector('#db-char-desc') as HTMLTextAreaElement).value,
        personality: (container.querySelector('#db-char-personality') as HTMLTextAreaElement).value,
        scenario: (container.querySelector('#db-char-scenario') as HTMLTextAreaElement).value,
        system_prompt: (container.querySelector('#db-char-system') as HTMLTextAreaElement).value,
      };

      try {
        updates.tags = JSON.parse((container.querySelector('#db-char-tags') as HTMLInputElement).value);
      } catch {}

      updateCharacter(this.selectedCharacter.id, updates);
      this.loadData();
      alert('保存成功！');
    });

    container.querySelector('#db-export-char')?.addEventListener('click', () => {
      if (!this.selectedCharacter) return;
      const json = exportToJSON(this.selectedCharacter);
      this.downloadFile(`${this.selectedCharacter.name}.json`, json);
    });

    container.querySelector('#db-delete-char')?.addEventListener('click', () => {
      if (!this.selectedCharacter?.id) return;
      if (confirm(`确定删除角色 "${this.selectedCharacter.name}" 吗？`)) {
        deleteCharacter(this.selectedCharacter.id);
        this.selectedCharacter = null;
        this.loadData();
      }
    });
  }

  private renderWorkflowsList(container: HTMLElement): void {
    container.innerHTML = `
      <div class="db-action-bar">
        <button class="db-btn db-btn-primary" id="db-add-wf">+ 新建工作流</button>
      </div>
      <div id="db-wf-list">
        ${this.workflows.length === 0 
          ? '<div class="db-empty-state">暂无工作流<br><small>点击"新建工作流"开始</small></div>'
          : this.workflows.map(w => `
            <div class="db-list-item ${this.selectedWorkflow?.id === w.id ? 'selected' : ''}" data-id="${w.id}">
              <h4>${this.escapeHtml(w.name)} ${w.is_active ? '⭐' : ''}</h4>
              <p>${this.escapeHtml((w.description || '').slice(0, 50))}...</p>
              <p>角色数: ${w.characters.length}</p>
            </div>
          `).join('')
        }
      </div>
    `;

    container.querySelector('#db-add-wf')?.addEventListener('click', () => {
      this.createNewWorkflow();
    });

    container.querySelectorAll('.db-list-item').forEach(item => {
      item.addEventListener('click', (e) => {
        const id = parseInt((item as HTMLElement).dataset.id || '0');
        this.selectedWorkflow = this.workflows.find(w => w.id === id) || null;
        this.refreshViews();
      });
    });
  }

  private renderWorkflowDetail(container: HTMLElement): void {
    if (!this.selectedWorkflow) {
      container.innerHTML = '<div class="db-empty-state">选择工作流查看详情</div>';
      return;
    }

    const wf = this.selectedWorkflow;

    container.innerHTML = `
      <h3>${this.escapeHtml(wf.name)}</h3>
      <div class="db-form-group">
        <label>工作流名称</label>
        <input type="text" id="db-wf-name" value="${this.escapeHtml(wf.name)}">
      </div>
      
      <div class="db-form-group">
        <label>描述</label>
        <textarea id="db-wf-desc">${this.escapeHtml(wf.description || '')}</textarea>
      </div>
      
      <h4>关联角色</h4>
      <div id="db-wf-chars">
        ${wf.characters.length === 0 
          ? '<div class="db-empty-state">暂无关联角色</div>'
          : wf.characters.map(wc => `
            <div class="db-list-item">
              <h4>${this.escapeHtml(wc.character.name)}</h4>
              <p>角色: ${wc.role}</p>
            </div>
          `).join('')
        }
      </div>
      
      <div class="db-action-bar">
        <button class="db-btn db-btn-primary" id="db-save-wf">💾 保存</button>
        <button class="db-btn db-btn-secondary" id="db-export-wf">📤 导出配置</button>
        ${wf.is_active 
          ? '<button class="db-btn db-btn-secondary" id="db-deactivate-wf">☆ 取消激活</button>'
          : '<button class="db-btn db-btn-primary" id="db-activate-wf">⭐ 设为激活</button>'
        }
        <button class="db-btn db-btn-danger" id="db-delete-wf">🗑️ 删除</button>
      </div>
    `;

    this.setupWorkflowDetailEvents(container);
  }

  private setupWorkflowDetailEvents(container: HTMLElement): void {
    container.querySelector('#db-save-wf')?.addEventListener('click', () => {
      if (!this.selectedWorkflow?.id) return;

      updateWorkflow(this.selectedWorkflow.id, {
        name: (container.querySelector('#db-wf-name') as HTMLInputElement).value,
        description: (container.querySelector('#db-wf-desc') as HTMLTextAreaElement).value,
      });

      this.loadData();
      alert('保存成功！');
    });

    container.querySelector('#db-export-wf')?.addEventListener('click', () => {
      if (!this.selectedWorkflow?.id) return;
      
      const workflows = require('../database/workflows') as typeof import('../database/workflows');
      const config = workflows.generateWorkflowConfig(this.selectedWorkflow.id);
      if (config) {
        this.downloadFile(`${this.selectedWorkflow.name}_config.json`, JSON.stringify(config, null, 2));
      }
    });

    container.querySelector('#db-activate-wf')?.addEventListener('click', () => {
      if (!this.selectedWorkflow?.id) return;
      setActiveWorkflow(this.selectedWorkflow.id);
      this.loadData();
    });

    container.querySelector('#db-delete-wf')?.addEventListener('click', () => {
      if (!this.selectedWorkflow?.id) return;
      if (confirm(`确定删除工作流 "${this.selectedWorkflow.name}" 吗？`)) {
        deleteWorkflow(this.selectedWorkflow.id);
        this.selectedWorkflow = null;
        this.loadData();
      }
    });
  }

  private renderImportExport(listContainer: HTMLElement, detailContainer: HTMLElement): void {
    const stats = getImportStats();
    
    listContainer.innerHTML = `
      <h4>数据库统计</h4>
      <div class="db-stats-panel">
        <div class="db-stat-item">
          <span class="db-stat-label">角色数量</span>
          <span class="db-stat-value" id="db-stat-chars">${stats.characters}</span>
        </div>
        <div class="db-stat-item">
          <span class="db-stat-label">工作流数量</span>
          <span class="db-stat-value" id="db-stat-wfs">${stats.workflows}</span>
        </div>
        <div class="db-stat-item">
          <span class="db-stat-label">API 配置</span>
          <span class="db-stat-value" id="db-stat-apis">${stats.apiConfigs}</span>
        </div>
      </div>

      <h4 style="margin-top: 20px;">批量导入</h4>
      <div class="db-form-group">
        <label>配置文件目录</label>
        <input type="text" id="db-configs-dir" value="./configs" placeholder="./configs">
      </div>
      <div class="db-form-group">
        <label>角色卡目录</label>
        <input type="text" id="db-agents-dir" value="./agents" placeholder="./agents">
      </div>
      <div class="db-form-group">
        <label>
          <input type="checkbox" id="db-skip-existing" checked> 跳过已存在的
        </label>
      </div>
      <div class="db-action-bar">
        <button class="db-btn db-btn-primary" id="db-batch-import">📥 批量导入</button>
        <button class="db-btn db-btn-secondary" id="db-refresh-stats">🔄 刷新统计</button>
      </div>

      <h4 style="margin-top: 20px;">单个文件导入</h4>
      <div class="db-form-group">
        <label>选择 JSON 文件</label>
        <input type="file" id="db-import-file" accept=".json">
      </div>
      <button class="db-btn db-btn-secondary" id="db-do-import">导入角色</button>

      <h4 style="margin-top: 20px;">危险操作</h4>
      <div class="db-action-bar" style="flex-direction: column; gap: 8px;">
        <button class="db-btn db-btn-danger" id="db-delete-all-chars">🗑️ 删除所有角色</button>
        <button class="db-btn db-btn-danger" id="db-delete-all-wfs">🗑️ 删除所有工作流</button>
        <button class="db-btn db-btn-danger" id="db-clear-db">💣 清空数据库</button>
      </div>

      <style>
        .db-stats-panel {
          background: #16213e;
          border-radius: 6px;
          padding: 12px;
          margin-bottom: 16px;
        }
        .db-stat-item {
          display: flex;
          justify-content: space-between;
          padding: 6px 0;
          border-bottom: 1px solid #333;
        }
        .db-stat-item:last-child {
          border-bottom: none;
        }
        .db-stat-label {
          color: #888;
          font-size: 13px;
        }
        .db-stat-value {
          color: #e94560;
          font-weight: bold;
          font-size: 14px;
        }
      </style>
    `;

    detailContainer.innerHTML = `
      <div class="db-empty-state">
        <h3>📥 导入/导出管理</h3>
        <hr style="border-color: #333; margin: 20px 0;">
        <h4>批量导入说明</h4>
        <p>从 <code>./configs/</code> 目录导入工作流配置文件</p>
        <p>从 <code>./agents/*/</code> 目录导入角色卡文件</p>
        <hr style="border-color: #333; margin: 20px 0;">
        <h4>数据文件</h4>
        <ul style="text-align: left; color: #888;">
          <li>5 个工作流配置文件</li>
          <li>17 个 Agent 角色卡文件</li>
        </ul>
        <hr style="border-color: #333; margin: 20px 0;">
        <h4>导出</h4>
        <button class="db-btn db-btn-secondary" id="db-export-all-chars">📤 导出所有角色</button>
        <button class="db-btn db-btn-secondary" id="db-export-all-wfs">📤 导出所有工作流</button>
        <button class="db-btn db-btn-secondary" id="db-export-full-db">📦 导出完整数据库</button>
      </div>
    `;

    this.setupImportExportEvents(listContainer, detailContainer);
  }

  private setupImportExportEvents(listContainer: HTMLElement, detailContainer: HTMLElement): void {
    listContainer.querySelector('#db-batch-import')?.addEventListener('click', async () => {
      const configsDir = (listContainer.querySelector('#db-configs-dir') as HTMLInputElement)?.value || './configs';
      const agentsDir = (listContainer.querySelector('#db-agents-dir') as HTMLInputElement)?.value || './agents';
      const skipExisting = (listContainer.querySelector('#db-skip-existing') as HTMLInputElement)?.checked ?? true;

      const btn = listContainer.querySelector('#db-batch-import') as HTMLButtonElement;
      btn.disabled = true;
      btn.textContent = '⏳ 导入中...';

      try {
        const result = await importAllFromFiles({ configsDir, agentsDir, skipExisting });
        
        let message = `导入完成！\n`;
        message += `工作流: ${result.workflowsImported} 个\n`;
        message += `角色: ${result.charactersImported} 个\n`;
        message += `API配置: ${result.apiConfigsImported} 个\n`;
        if (result.errors.length > 0) {
          message += `\n错误:\n${result.errors.slice(0, 5).join('\n')}`;
        }
        alert(message);
        this.refreshStats();
        this.loadData();
      } catch (e) {
        alert('导入失败: ' + (e instanceof Error ? e.message : 'Unknown error'));
      } finally {
        btn.disabled = false;
        btn.textContent = '📥 批量导入';
      }
    });

    listContainer.querySelector('#db-refresh-stats')?.addEventListener('click', () => {
      this.refreshStats();
    });

    listContainer.querySelector('#db-do-import')?.addEventListener('click', () => {
      const fileInput = listContainer.querySelector('#db-import-file') as HTMLInputElement;
      const file = fileInput?.files?.[0];
      if (!file) {
        alert('请选择文件');
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const json = reader.result as string;
          const char = importFromV2JSON(json);
          if (char) {
            const id = createCharacter(char);
            alert(`导入成功！角色 ID: ${id}`);
            this.loadData();
            this.refreshStats();
          } else {
            alert('无效的角色卡格式');
          }
        } catch (e) {
          alert('导入失败: ' + (e as Error).message);
        }
      };
      reader.readAsText(file);
    });

    listContainer.querySelector('#db-delete-all-chars')?.addEventListener('click', () => {
      if (confirm('确定删除所有角色吗？此操作不可恢复！')) {
        if (confirm('再次确认：删除所有角色？')) {
          const chars = getAllCharacters();
          for (const char of chars) {
            deleteCharacter(char.id);
          }
          this.loadData();
          this.refreshStats();
          alert('已删除所有角色');
        }
      }
    });

    listContainer.querySelector('#db-delete-all-wfs')?.addEventListener('click', () => {
      if (confirm('确定删除所有工作流吗？此操作不可恢复！')) {
        if (confirm('再次确认：删除所有工作流？')) {
          const wfs = getAllWorkflows();
          for (const wf of wfs) {
            deleteWorkflow(wf.id);
          }
          this.loadData();
          this.refreshStats();
          alert('已删除所有工作流');
        }
      }
    });

    listContainer.querySelector('#db-clear-db')?.addEventListener('click', () => {
      alert('清空数据库功能已禁用。如需清空，请手动删除浏览器数据。');
    });

    detailContainer.querySelector('#db-export-all-chars')?.addEventListener('click', () => {
      const allChars = getAllCharacters();
      const json = JSON.stringify(allChars.map(c => exportToJSON(c)), null, 2);
      this.downloadFile('all_characters.json', json);
    });

    detailContainer.querySelector('#db-export-all-wfs')?.addEventListener('click', () => {
      const allWfs = getAllWorkflows();
      const configs = allWfs.map((wf: WorkflowWithRoles) => generateWorkflowConfig(wf.id)).filter(Boolean);
      this.downloadFile('all_workflows.json', JSON.stringify(configs, null, 2));
    });

    detailContainer.querySelector('#db-export-full-db')?.addEventListener('click', async () => {
      try {
        const data = await exportDatabase();
        const blob = new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `novel_creator_db_${Date.now()}.bin`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (e) {
        alert('导出失败: ' + (e instanceof Error ? e.message : 'Unknown error'));
      }
    });
  }

  private refreshStats(): void {
    const stats = getImportStats();
    const statChars = document.getElementById('db-stat-chars');
    const statWfs = document.getElementById('db-stat-wfs');
    const statApis = document.getElementById('db-stat-apis');
    if (statChars) statChars.textContent = String(stats.characters);
    if (statWfs) statWfs.textContent = String(stats.workflows);
    if (statApis) statApis.textContent = String(stats.apiConfigs);
  }

  private createNewCharacter(): void {
    const name = prompt('请输入角色名称:');
    if (!name) return;

    const id = createCharacter({
      name,
      description: '',
      personality: '',
      scenario: '',
      first_mes: '',
      system_prompt: '',
      tags: []
    });

    this.loadData();
    this.selectedCharacter = this.characters.find(c => c.id === id) || null;
    this.refreshViews();
  }

  private createNewWorkflow(): void {
    const name = prompt('请输入工作流名称:');
    if (!name) return;

    const id = createWorkflow(name, '');
    this.loadData();
    this.selectedWorkflow = this.workflows.find(w => w.id === id) || null;
    this.refreshViews();
  }

  private downloadFile(filename: string, content: string): void {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  private escapeHtml(str: string): string {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
}

/**
 * 初始化数据库 UI
 */
export function initDatabaseUI(container: HTMLElement, options?: DatabaseUIOptions): DatabaseUI {
  return new DatabaseUI({ container, ...options });
}
