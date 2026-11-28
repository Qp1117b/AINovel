// ║  NovelCraft - ComfyUI风格可视化工作流编辑器                        ║
// ║  Professional node-based workflow editor with resource management       ║
// ╚═══════════════════════════════════════════════════════════════════════ ╝

import { EventBus } from '../core/event-bus';
import { getAllNodeSpecs, getNodeSpec, type NodeSpec } from '../core/node-registry';
import type { Workflow, NodeInstance, Connection, NodeStatus, Port, NodeCategory } from '../core/types';
import { VisualWorkflowExecutor, type VisualExecutionResult } from './visual-executor';
import { WORKFLOW_TEMPLATES, getTemplatesByCategory, type WorkflowTemplate } from './workflow-templates';

export interface WorkflowEditorOptions {
  container: HTMLElement;
  workflow?: Workflow;
  onSave?: (workflow: Workflow) => void;
  onExecute?: (workflow: Workflow) => Promise<VisualExecutionResult>;
  apiConfigs?: Record<string, { name: string; type: string; configured: boolean; error?: string }>;
}

interface HistoryEntry {
  nodes: NodeInstance[];
  connections: Connection[];
}

interface NodeOutput {
  [key: string]: unknown;
}

interface ResourceStatus {
  id: string;
  name: string;
  type: 'api' | 'database' | 'file';
  available: boolean;
  error?: string;
  lastCheck: number;
}

const CATEGORY_COLORS: Record<NodeCategory, string> = {
  llm: '#4CAF50',
  image: '#2196F3',
  audio: '#9C27B0',
  control: '#FF9800',
  io: '#00BCD4',
  utility: '#607D8B'
};

const CATEGORY_ICONS: Record<NodeCategory, string> = {
  llm: '💬',
  image: '🖼',
  audio: '🎵',
  control: '🔀',
  io: '📤',
  utility: '🔧'
};

const STATUS_COLORS: Record<NodeStatus, string> = {
  idle: '#4a4a5a',
  pending: '#f59e0b',
  running: '#3b82f6',
  completed: '#22c55e',
  error: '#ef4444'
};

const STATUS_TEXT: Record<NodeStatus, string> = {
  idle: '空闲',
  pending: '等待',
  running: '运行中',
  completed: '已完成',
  error: '错误'
};

const CATEGORY_NAMES: Record<NodeCategory, string> = {
  llm: '语言模型',
  image: '图像生成',
  audio: '音频处理',
  control: '流程控制',
  io: '输入输出',
  utility: '工具'
};

export class WorkflowEditor extends EventBus {
  private container: HTMLElement;
  private workflow: Workflow;
  private nodes: Map<string, HTMLElement> = new Map();
  private connections: Map<string, SVGPathElement> = new Map();
  private selectedNodes: Set<string> = new Set();
  private draggingNode: HTMLElement | null = null;
  private draggingWire: { from: HTMLElement; tempPath: SVGPathElement; portType: string } | null = null;
  private dragOffset = { x: 0, y: 0 };
  private panning = false;
  private panStart = { x: 0, y: 0 };
  private scale = 1;
  private offset = { x: 50, y: 50 };
  private executing = false;
  private visualExecutor: VisualWorkflowExecutor | null = null;
  private apiConfigs: Map<string, { name: string; type: string; configured: boolean; error?: string }> = new Map();

  private sidebar: HTMLElement | null = null;
  private canvasContainer: HTMLElement | null = null;
  private svgLayer: SVGSVGElement | null = null;
  private propertiesPanel: HTMLElement | null = null;
  private contextMenu: HTMLElement | null = null;
  private toastContainer: HTMLElement | null = null;
  private minimap: HTMLElement | null = null;
  private nodePicker: HTMLElement | null = null;
  private statusBar: HTMLElement | null = null;
  private helpModal: HTMLElement | null = null;
  private resourceStatus: Map<string, ResourceStatus> = new Map();

  private history: HistoryEntry[] = [];
  private historyIndex = -1;
  private maxHistorySize = 50;
  private isRecordingHistory = true;

  private clipboardNode: NodeInstance | null = null;
  private nodeOutputs: Map<string, NodeOutput> = new Map();
  private snapToGrid = true;
  private gridSize = 20;
  private autoSaveInterval: number | null = null;
  private firstVisit = false;
  private executionProgressPanel: HTMLElement | null = null;
  private executionStartTime = 0;
  private selectionBox: HTMLElement | null = null;
  private isSelecting = false;
  private selectionStart = { x: 0, y: 0 };
  private lastMousePos = { x: 0, y: 0 };

  constructor(options: WorkflowEditorOptions) {
    super();
    this.container = options.container;
    this.workflow = options.workflow || this.createEmptyWorkflow();
    
    if (options.apiConfigs) {
      for (const [id, config] of Object.entries(options.apiConfigs)) {
        this.apiConfigs.set(id, config);
      }
    } else {
      this.initDefaultApiConfigs();
    }

    this.render();
    this.bindEvents();
    this.pushHistory();
    this.startAutoSave();
    this.checkResources();
    this.showWelcomeIfNeeded();

    if (options.workflow) {
      this.loadWorkflow(options.workflow);
    }
  }

  private initDefaultApiConfigs(): void {
    this.apiConfigs.set('openai', {
      name: 'OpenAI API',
      type: 'llm',
      configured: false,
      error: '未配置API密钥'
    });
    this.apiConfigs.set('stability', {
      name: 'Stability AI',
      type: 'image',
      configured: false,
      error: '未配置API密钥'
    });
    this.apiConfigs.set('elevenlabs', {
      name: 'ElevenLabs',
      type: 'audio',
      configured: false,
      error: '未配置API密钥'
    });
  }

  private createEmptyWorkflow(): Workflow {
    return {
      id: `wf-${Date.now()}`,
      name: '新工作流',
      version: '2.0',
      nodes: [],
      connections: [],
      metadata: {
        created: Date.now(),
        modified: Date.now(),
        author: ''
      }
    };
  }

  private render(): void {
    this.container.innerHTML = '';
    
    const globalStyle = document.createElement('style');
    globalStyle.textContent = `
      @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
      @keyframes slideOut { from { transform: translateX(0); opacity: 1; } to { transform: translateX(100%); opacity: 0; } }
      @keyframes fadeIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
      @keyframes fadeInUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
      @keyframes borderPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(99,102,241,0.4); } 50% { box-shadow: 0 0 0 4px rgba(99,102,241,0.2); } }
      @keyframes wireFlow { 0% { stroke-dashoffset: 20; } 100% { stroke-dashoffset: 0; } }
      @keyframes executionGlow { 0%, 100% { filter: drop-shadow(0 0 3px #3b82f6); } 50% { filter: drop-shadow(0 0 8px #3b82f6); } }
      .nc-toast { animation: slideIn 0.3s ease; }
      .nc-toast-out { animation: slideOut 0.3s ease forwards; }
      .nc-context-menu { animation: fadeIn 0.15s ease; }
      .nc-node-picker { animation: fadeIn 0.2s ease; }
      .nc-help-modal { animation: fadeInUp 0.3s ease; }
      .nc-menu-item:hover { background: rgba(255,255,255,0.08); }
      .nc-node:hover { filter: brightness(1.1); }
      .nc-node-selected { animation: borderPulse 2s infinite; }
      .nc-port-highlight { animation: pulse 0.8s infinite; }
      .nc-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
      .nc-scroll::-webkit-scrollbar-track { background: transparent; }
      .nc-scroll::-webkit-scrollbar-thumb { background: #444; border-radius: 3px; }
      .nc-scroll::-webkit-scrollbar-thumb:hover { background: #555; }
      .nc-tooltip { position: relative; }
      .nc-tooltip::after { content: attr(data-tip); position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); background: #333; color: #fff; padding: 4px 8px; border-radius: 4px; font-size: 11px; white-space: nowrap; opacity: 0; pointer-events: none; transition: opacity 0.2s; }
      .nc-tooltip:hover::after { opacity: 1; }
      .nc-wire-animated { stroke-dasharray: 10, 10; animation: wireFlow 0.5s linear infinite; }
      .nc-wire-running { animation: executionGlow 1s ease-in-out infinite; }
    `;
    this.container.appendChild(globalStyle);

    this.container.style.cssText = `
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      background: #111;
      color: #e0e0e0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 13px;
      overflow: hidden;
      --primary: #6366f1;
      --primary-hover: #818cf8;
      --success: #22c55e;
      --warning: #f59e0b;
      --danger: #ef4444;
      --sidebar-w: 260px;
      --props-w: 300px;
      --header-h: 48px;
      --status-h: 28px;
    `;

    this.renderHeader();
    this.renderBody();
    this.renderStatusBar();
    this.createToastContainer();
  }

  private renderHeader(): void {
    const header = document.createElement('div');
    header.style.cssText = `
      display: flex;
      align-items: center;
      height: var(--header-h);
      background: linear-gradient(180deg, #1a1a1a 0%, #161616 100%);
      border-bottom: 1px solid #2a2a2a;
      padding: 0 16px;
      gap: 12px;
      flex-shrink: 0;
    `;

    header.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:24px;">🎭</span>
        <div>
          <div style="font-weight:700;font-size:14px;background:linear-gradient(90deg,#6366f1,#a855f7);-webkit-background-clip:text;-webkit-text-fill-color:transparent;">NovelCraft</div>
          <div style="font-size:10px;color:#555;">可视化工作流编辑器</div>
        </div>
      </div>
      
      <div style="flex:1;display:flex;align-items:center;gap:8px;margin-left:24px;">
        <input type="text" id="wf-name" value="${this.workflow.name}" style="
          background:#0d0d0d;
          border:1px solid #333;
          color:#fff;
          padding:6px 12px;
          border-radius:6px;
          font-size:13px;
          width:160px;
        "/>
        <span id="save-status" style="font-size:11px;color:#555;min-width:50px;"></span>
      </div>
      
      <div style="display:flex;align-items:center;gap:6px;">
        <button id="btn-template" title="从模板创建" style="background:#1f1f1f;border:1px solid #22c55e;color:#22c55e;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📋 模板</button>
        
        <div style="width:1px;height:20px;background:#333;margin:0 6px;"></div>
        
        <button id="btn-help" title="使用帮助" class="nc-tooltip" data-tip="使用帮助" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:14px;">❓</button>
        
        <div style="width:1px;height:20px;background:#333;margin:0 6px;"></div>
        
        <button id="btn-undo" title="撤销 (Ctrl+Z)" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:13px;">↩</button>
        <button id="btn-redo" title="重做 (Ctrl+Y)" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:13px;">↪</button>
        
        <div style="width:1px;height:20px;background:#333;margin:0 6px;"></div>
        
        <button id="btn-autolayout" title="自动布局 (L)" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:12px;">⊞</button>
        <button id="btn-grid" title="网格吸附 (G)" style="background:#1f1f1f;border:1px solid #6366f1;color:#6366f1;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:12px;">▦</button>
        
        <div style="width:1px;height:20px;background:#333;margin:0 6px;"></div>
        
        <button id="btn-clear" title="清空画布" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">🗑</button>
        
        <div style="width:1px;height:20px;background:#333;margin:0 6px;"></div>
        
        <button id="btn-load" title="加载工作流" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📂</button>
        <button id="btn-save" title="保存 (Ctrl+S)" style="background:var(--primary);border:none;color:#fff;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:500;">💾</button>
        <button id="btn-export" title="导出JSON" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📤</button>
        <button id="btn-import" title="导入JSON" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;">📥</button>
      </div>
    `;

    this.container.appendChild(header);

    header.querySelector('#wf-name')?.addEventListener('change', (e: any) => {
      this.workflow.name = e.target.value;
      this.workflow.metadata.modified = Date.now();
    });

    header.querySelector('#btn-template')?.addEventListener('click', () => this.showTemplateDialog());
    header.querySelector('#btn-autolayout')?.addEventListener('click', () => this.autoLayout());
    header.querySelector('#btn-undo')?.addEventListener('click', () => this.undo());
    header.querySelector('#btn-redo')?.addEventListener('click', () => this.redo());
    header.querySelector('#btn-clear')?.addEventListener('click', () => this.confirmClear());
    header.querySelector('#btn-save')?.addEventListener('click', () => this.saveWorkflow());
    header.querySelector('#btn-load')?.addEventListener('click', () => this.showLoadDialog());
    header.querySelector('#btn-export')?.addEventListener('click', () => this.exportWorkflowJson());
    header.querySelector('#btn-import')?.addEventListener('click', () => this.importWorkflowJson());
    header.querySelector('#btn-help')?.addEventListener('click', () => this.showHelp());
    
    const gridBtn = header.querySelector('#btn-grid') as HTMLButtonElement;
    gridBtn.addEventListener('click', () => {
      this.snapToGrid = !this.snapToGrid;
      gridBtn.style.color = this.snapToGrid ? '#6366f1' : '#888';
      gridBtn.style.borderColor = this.snapToGrid ? '#6366f1' : '#333';
      this.showToast(`网格吸附: ${this.snapToGrid ? '开' : '关'}`, 'info');
    });
  }

  private renderBody(): void {
    const body = document.createElement('div');
    body.style.cssText = 'display:flex;flex:1;overflow:hidden;';

    this.renderSidebar(body);
    this.renderCanvas(body);
    this.renderPropertiesPanel(body);

    this.container.appendChild(body);
  }

  private renderSidebar(parent: HTMLElement): void {
    this.sidebar = document.createElement('div');
    this.sidebar.style.cssText = `
      width: var(--sidebar-w);
      background: #141414;
      border-right: 1px solid #222;
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
    `;

    const searchBox = document.createElement('div');
    searchBox.style.cssText = 'padding:12px;border-bottom:1px solid #222;';
    searchBox.innerHTML = `
      <div style="position:relative;">
        <span style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#555;font-size:12px;">🔍</span>
        <input type="text" id="node-search" placeholder="搜索节点..." style="
          width:100%;
          background:#0d0d0d;
          border:1px solid #2a2a2a;
          color:#fff;
          padding:8px 12px 8px 32px;
          border-radius:6px;
          font-size:12px;
          box-sizing:border-box;
        "/>
      </div>
    `;
    this.sidebar.appendChild(searchBox);

    const resourceSection = this.createResourceSection();
    this.sidebar.appendChild(resourceSection);

    const nodeList = document.createElement('div');
    nodeList.id = 'node-list';
    nodeList.className = 'nc-scroll';
    nodeList.style.cssText = 'flex:1;overflow-y:auto;padding:8px 0;';

    const specs = getAllNodeSpecs();
    const categories = [...new Set(specs.map(s => s.category))] as NodeCategory[];

    for (const category of categories) {
      const categorySpecs = specs.filter(s => s.category === category);
      if (categorySpecs.length === 0) continue;

      const catDiv = document.createElement('div');
      catDiv.style.cssText = 'margin-bottom:2px;';

      const catHeader = document.createElement('div');
      catHeader.className = 'cat-header';
      catHeader.style.cssText = `
        display:flex;
        align-items:center;
        gap:8px;
        padding:8px 12px;
        cursor:pointer;
        font-size:10px;
        font-weight:700;
        text-transform:uppercase;
        letter-spacing:0.5px;
        color:${CATEGORY_COLORS[category]};
      `;
      catHeader.innerHTML = `
        <span style="font-size:9px;transition:transform 0.2s;color:#555;">▼</span>
        <span>${CATEGORY_ICONS[category]} ${CATEGORY_NAMES[category] || category.toUpperCase()}</span>
        <span style="margin-left:auto;font-size:9px;color:#444;font-weight:400;">${categorySpecs.length}</span>
      `;

      const catContent = document.createElement('div');
      catContent.className = 'cat-items';

      for (const spec of categorySpecs) {
        const item = this.createSidebarNodeItem(spec, category);
        catContent.appendChild(item);
      }

      catHeader.addEventListener('click', () => {
        const isCollapsed = catContent.style.display === 'none';
        catContent.style.display = isCollapsed ? 'block' : 'none';
        catHeader.querySelector('span')!.textContent = isCollapsed ? '▼' : '▶';
      });

      catDiv.append(catHeader, catContent);
      nodeList.appendChild(catDiv);
    }

    this.sidebar.appendChild(nodeList);
    parent.appendChild(this.sidebar);

    searchBox.querySelector('#node-search')?.addEventListener('input', (e: any) => {
      const q = e.target.value.toLowerCase().trim();
      nodeList.querySelectorAll('.cat-header').forEach((header: any) => {
        const content = header.nextElementSibling;
        if (!content) return;
        let visibleCount = 0;
        content.querySelectorAll('.sidebar-item').forEach((item: any) => {
          const specType = item.getAttribute('data-type') || '';
          const specName = item.querySelector('span:last-child')?.textContent || '';
          const match = q === '' || this.fuzzyMatch(q, specType.toLowerCase()) || this.fuzzyMatch(q, specName.toLowerCase());
          item.style.display = match ? 'flex' : 'none';
          if (match) visibleCount++;
        });
        header.style.display = visibleCount > 0 || q === '' ? 'flex' : 'none';
      });
    });
  }

  private fuzzyMatch(query: string, text: string): boolean {
    if (query.length === 0) return true;
    let qi = 0;
    for (let i = 0; i < text.length && qi < query.length; i++) {
      if (text[i] === query[qi]) qi++;
    }
    return qi === query.length;
  }

  private createResourceSection(): HTMLElement {
    const section = document.createElement('div');
    section.style.cssText = 'padding:12px;border-bottom:1px solid #222;';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;';
    header.innerHTML = `
      <span style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#666;">资源状态</span>
      <button id="check-resources" style="background:transparent;border:none;color:#6366f1;font-size:10px;cursor:pointer;">刷新</button>
    `;

    const list = document.createElement('div');
    list.id = 'resource-list';
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px;';

    this.updateResourceList(list);

    header.querySelector('#check-resources')?.addEventListener('click', () => {
      this.checkResources();
      this.showToast('正在检查资源...', 'info');
    });

    section.append(header, list);
    return section;
  }

  private updateResourceList(container: HTMLElement): void {
    container.innerHTML = '';
    
    for (const [id, config] of this.apiConfigs) {
      const status = this.resourceStatus.get(id);
      const available = status?.available ?? false;
      const error = status?.error || config.error || (!config.configured ? '未配置' : '未知');
      
      const item = document.createElement('div');
      item.style.cssText = `
        display:flex;
        align-items:center;
        gap:8px;
        padding:6px 8px;
        background:${available ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)'};
        border-radius:4px;
        font-size:11px;
        border-left:2px solid ${available ? '#22c55e' : '#ef4444'};
      `;
      
      item.innerHTML = `
        <span style="color:${available ? '#22c55e' : '#ef4444'};">${available ? '●' : '○'}</span>
        <span style="flex:1;color:#aaa;">${config.name}</span>
        ${!available ? `<span style="color:#666;font-size:10px;" title="${error}">${error.slice(0, 8)}</span>` : ''}
      `;
      
      item.addEventListener('click', () => {
        this.showResourceConfig(id, config, error);
      });
      
      container.appendChild(item);
    }
  }

  private showResourceConfig(id: string, config: { name: string; type: string; configured: boolean; error?: string }, error: string): void {
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10000;';

    const box = document.createElement('div');
    box.style.cssText = 'background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:24px;min-width:360px;max-width:420px;';
    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
        <h3 style="margin:0;color:#fff;font-size:15px;font-weight:600;">${config.name}</h3>
        <button id="close-config" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:18px;">×</button>
      </div>
      
      <div style="margin-bottom:16px;">
        <div style="display:flex;align-items:center;gap:8px;padding:8px;background:${config.configured ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)'};border-radius:6px;">
          <span style="color:${config.configured ? '#22c55e' : '#ef4444'};font-size:14px;">${config.configured ? '✓' : '✗'}</span>
          <span style="color:#aaa;font-size:12px;">${config.configured ? '已配置' : '未配置'}</span>
        </div>
        ${error && !config.configured ? `<div style="margin-top:8px;font-size:11px;color:#888;">${error}</div>` : ''}
      </div>
      
      <div style="background:#0d0d0d;border:1px solid #333;border-radius:8px;padding:16px;">
        <div style="font-size:11px;color:#666;margin-bottom:8px;">配置说明</div>
        <div style="font-size:12px;color:#aaa;line-height:1.6;">
          ${this.getResourceConfigHelp(id)}
        </div>
      </div>
      
      <div style="margin-top:16px;padding-top:16px;border-top:1px solid #333;text-align:right;">
        <button id="save-config" style="background:var(--primary);border:none;color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">确定</button>
      </div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);

    box.querySelector('#close-config')?.addEventListener('click', () => modal.remove());
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    box.querySelector('#save-config')?.addEventListener('click', () => {
      modal.remove();
      this.showToast('配置已保存（需刷新页面生效）', 'info');
    });
  }

  private getResourceConfigHelp(id: string): string {
    const help: Record<string, string> = {
      openai: '在设置中配置 OpenAI API 密钥。模型将用于文本生成任务。',
      stability: '在设置中配置 Stability AI 密钥。用于图像生成任务。',
      elevenlabs: '在设置中配置 ElevenLabs 密钥。用于语音合成任务。'
    };
    return help[id] || '请在系统设置中配置此资源。';
  }

  private createSidebarNodeItem(spec: NodeSpec, category: NodeCategory): HTMLElement {
    const item = document.createElement('div');
    item.className = 'sidebar-item nc-tooltip';
    item.setAttribute('data-type', spec.type);
    item.setAttribute('data-tip', spec.description || spec.name);
    item.setAttribute('draggable', 'true');
    item.style.cssText = `
      display:flex;
      align-items:center;
      gap:8px;
      padding:8px 12px 8px 24px;
      cursor:grab;
      font-size:12px;
      color:#aaa;
      transition:all 0.15s;
      border-left:2px solid transparent;
      user-select:none;
    `;
    item.innerHTML = `
      <span style="width:6px;height:6px;border-radius:1px;background:${CATEGORY_COLORS[category]};flex-shrink:0;"></span>
      <span style="flex:1;">${spec.name}</span>
    `;

    item.addEventListener('mouseenter', () => {
      item.style.background = 'rgba(255,255,255,0.04)';
      item.style.borderLeftColor = CATEGORY_COLORS[category];
    });
    item.addEventListener('mouseleave', () => {
      item.style.background = '';
      item.style.borderLeftColor = 'transparent';
    });

    item.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('nodeType', spec.type);
    });

    return item;
  }

  private renderCanvas(parent: HTMLElement): void {
    this.canvasContainer = document.createElement('div');
    this.canvasContainer.style.cssText = `
      flex:1;
      position:relative;
      overflow:hidden;
      background:#0d0d0d;
      background-image:radial-gradient(circle,#1f1f1f 1px,transparent 1px);
      background-size:20px 20px;
    `;

    this.svgLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGSVGElement;
    this.svgLayer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;overflow:visible;';
    this.svgLayer.innerHTML = `
      <defs>
        <marker id="arr" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
          <polygon points="0 0, 10 3.5, 0 7" fill="#6366f1"/>
        </marker>
        <marker id="arrErr" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
          <polygon points="0 0, 10 3.5, 0 7" fill="#ef4444"/>
        </marker>
        <filter id="glow">
          <feGaussianBlur stdDeviation="2" result="coloredBlur"/>
          <feMerge><feMergeNode in="coloredBlur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
    `;
    this.canvasContainer.appendChild(this.svgLayer);

    this.renderMinimap();
    this.renderEmptyState();

    parent.appendChild(this.canvasContainer);
  }

  private renderEmptyState(): void {
    const empty = document.createElement('div');
    empty.id = 'empty-state';
    empty.style.cssText = `
      position:absolute;
      top:50%;
      left:50%;
      transform:translate(-50%,-50%);
      text-align:center;
      color:#333;
      z-index:0;
    `;
    empty.innerHTML = `
      <div style="font-size:48px;margin-bottom:16px;">🎭</div>
      <div style="font-size:16px;font-weight:500;margin-bottom:8px;color:#444;">开始创建工作流</div>
      <div style="font-size:12px;color:#555;line-height:1.8;margin-bottom:20px;">
        双击画布添加节点<br>
        或从左侧拖拽节点到此处<br>
        按 <span style="color:#6366f1;">?</span> 查看帮助
      </div>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button id="empty-template" style="background:#22c55e;border:none;color:#fff;padding:10px 18px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:500;">📋 从模板创建</button>
        <button id="empty-help" style="background:#1f1f1f;border:1px solid #333;color:#888;padding:10px 18px;border-radius:8px;cursor:pointer;font-size:12px;">❓ 查看帮助</button>
      </div>
    `;
    this.canvasContainer?.appendChild(empty);

    empty.querySelector('#empty-template')?.addEventListener('click', () => {
      empty.style.display = 'none';
      this.showTemplateDialog();
    });
    empty.querySelector('#empty-help')?.addEventListener('click', () => this.showHelp());
  }

  private hideEmptyState(): void {
    const empty = document.getElementById('empty-state');
    if (empty) empty.style.display = 'none';
  }

  private renderMinimap(): void {
    this.minimap = document.createElement('div');
    this.minimap.style.cssText = `
      position:absolute;
      bottom:12px;
      right:12px;
      width:160px;
      height:100px;
      background:rgba(15,15,15,0.95);
      border:1px solid #333;
      border-radius:8px;
      overflow:hidden;
      z-index:100;
      cursor:crosshair;
    `;
    this.canvasContainer?.appendChild(this.minimap);
    this.updateMinimap();

    let clickTimeout: number | null = null;

    this.minimap.addEventListener('mousedown', (e) => {
      e.preventDefault();

      if (clickTimeout) {
        clearTimeout(clickTimeout);
        clickTimeout = null;
        this.zoomToFit();
        return;
      }

      clickTimeout = window.setTimeout(() => {
        clickTimeout = null;
        const rect = this.minimap!.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;

        if (!this.canvasContainer) return;
        const canvasRect = this.canvasContainer.getBoundingClientRect();

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const n of this.workflow.nodes) {
          minX = Math.min(minX, n.position.x);
          minY = Math.min(minY, n.position.y);
          maxX = Math.max(maxX, n.position.x + 200);
          maxY = Math.max(maxY, n.position.y + 80);
        }

        const sx = 160 / (maxX - minX + 100);
        const sy = 100 / (maxY - minY + 100);
        const s = Math.min(sx, sy, 0.1);

        const worldX = (clickX / s) + minX - 50 - canvasRect.width / (2 * this.scale);
        const worldY = (clickY / s) + minY - 50 - canvasRect.height / (2 * this.scale);

        this.offset.x = -worldX * this.scale + canvasRect.width / 2;
        this.offset.y = -worldY * this.scale + canvasRect.height / 2;

        this.updateAllNodePositions();
        this.updateAllConnections();
        this.updateMinimap();
      }, 250);
    });
  }

  private updateMinimap(): void {
    if (!this.minimap) return;
    this.minimap.innerHTML = '';

    if (this.workflow.nodes.length === 0) {
      const hint = document.createElement('div');
      hint.style.cssText = 'display:flex;align-items:center;justify-content:center;height:100%;font-size:10px;color:#444;';
      hint.textContent = '无节点';
      this.minimap.appendChild(hint);
      return;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of this.workflow.nodes) {
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + 200);
      maxY = Math.max(maxY, n.position.y + 80);
    }

    const sx = 160 / (maxX - minX + 100);
    const sy = 100 / (maxY - minY + 100);
    const s = Math.min(sx, sy, 0.1);

    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:relative;width:100%;height:100%;';

    for (const n of this.workflow.nodes) {
      const spec = getNodeSpec(n.type);
      let dotColor = CATEGORY_COLORS[spec?.category || 'utility'];
      if (n.state === 'running') dotColor = '#3b82f6';
      else if (n.state === 'completed') dotColor = '#22c55e';
      else if (n.state === 'error') dotColor = '#ef4444';

      const dot = document.createElement('div');
      dot.style.cssText = `
        position:absolute;
        left:${(n.position.x - minX + 50) * s}px;
        top:${(n.position.y - minY + 50) * s}px;
        width:4px;height:3px;
        background:${dotColor};
        border-radius:1px;
        transition:background 0.2s;
      `;
      wrapper.appendChild(dot);
    }

    const viewport = document.createElement('div');
    const canvasRect = this.canvasContainer?.getBoundingClientRect();
    if (canvasRect) {
      const vx = (-this.offset.x / this.scale - minX + 50) * s;
      const vy = (-this.offset.y / this.scale - minY + 50) * s;
      const vw = (canvasRect.width / this.scale) * s;
      const vh = (canvasRect.height / this.scale) * s;
      viewport.style.cssText = `
        position:absolute;
        left:${vx}px;top:${vy}px;
        width:${vw}px;height:${vh}px;
        border:1px solid #6366f1;
        background:rgba(99,102,241,0.1);
        pointer-events:none;
      `;
    }
    wrapper.appendChild(viewport);
    this.minimap.appendChild(wrapper);
  }

  private renderPropertiesPanel(parent: HTMLElement): void {
    this.propertiesPanel = document.createElement('div');
    this.propertiesPanel.id = 'props-panel';
    this.propertiesPanel.style.cssText = `
      width: var(--props-w);
      background: #141414;
      border-left: 1px solid #222;
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
    `;
    this.updatePropertiesPanel();
    parent.appendChild(this.propertiesPanel);
  }

  private updatePropertiesPanel(): void {
    if (!this.propertiesPanel) return;

    this.propertiesPanel.innerHTML = '';

    const header = document.createElement('div');
    header.style.cssText = `
      padding:12px 16px;
      font-weight:600;
      font-size:11px;
      text-transform:uppercase;
      letter-spacing:0.5px;
      color:#666;
      border-bottom:1px solid #222;
    `;
    header.textContent = '属性面板';

    const content = document.createElement('div');
    content.id = 'props-content';
    content.className = 'nc-scroll';
    content.style.cssText = 'flex:1;overflow-y:auto;padding:16px;';

    if (this.selectedNodes.size === 0) {
      content.innerHTML = `
        <div style="text-align:center;padding:32px 16px;color:#444;">
          <div style="font-size:36px;margin-bottom:12px;">📋</div>
          <div style="font-size:13px;color:#555;">选择节点以编辑属性</div>
          <div style="margin-top:16px;padding:12px;background:#1a1a1a;border-radius:8px;text-align:left;">
            <div style="font-size:11px;color:#666;margin-bottom:8px;">💡 提示</div>
            <div style="font-size:11px;color:#555;line-height:1.6;">
              • 双击画布快速添加节点<br>
              • 拖拽节点可创建连接<br>
              • 右键菜单更多操作
            </div>
          </div>
        </div>
      `;
    } else if (this.selectedNodes.size === 1) {
      const nodeId = [...this.selectedNodes][0];
      const node = this.workflow.nodes.find(n => n.id === nodeId);
      if (node) {
        const spec = getNodeSpec(node.type);
        if (spec) {
          this.renderNodeProperties(content, node, spec);
        }
      }
    } else {
      content.innerHTML = `
        <div style="text-align:center;padding:24px;color:#555;">
          <div style="font-size:32px;margin-bottom:8px;">📋</div>
          <div style="font-size:13px;">已选择 <span style="color:#6366f1;font-weight:600;">${this.selectedNodes.size}</span> 个节点</div>
        </div>
        <div style="padding:12px;">
          <button id="props-align-h" style="width:100%;background:#1f1f1f;border:1px solid #333;color:#aaa;padding:10px;border-radius:6px;cursor:pointer;font-size:12px;margin-bottom:8px;">📐 水平对齐</button>
          <button id="props-align-v" style="width:100%;background:#1f1f1f;border:1px solid #333;color:#aaa;padding:10px;border-radius:6px;cursor:pointer;font-size:12px;margin-bottom:8px;">📐 垂直对齐</button>
          <button id="props-delete-multi" style="width:100%;background:rgba(239,68,68,0.1);border:1px solid #ef4444;color:#ef4444;padding:10px;border-radius:6px;cursor:pointer;font-size:12px;">🗑 批量删除</button>
        </div>
      `;
      content.querySelector('#props-align-h')?.addEventListener('click', () => this.alignNodes('horizontal'));
      content.querySelector('#props-align-v')?.addEventListener('click', () => this.alignNodes('vertical'));
      content.querySelector('#props-delete-multi')?.addEventListener('click', () => this.deleteSelected());
    }

    this.propertiesPanel.appendChild(header);
    this.propertiesPanel.appendChild(content);
  }

  private renderNodeProperties(container: HTMLElement, node: NodeInstance, spec: NodeSpec): void {
    container.innerHTML = `
      <div style="margin-bottom:16px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
          <div style="width:10px;height:10px;border-radius:2px;background:${CATEGORY_COLORS[spec.category]};"></div>
          <div style="font-weight:600;font-size:15px;color:#fff;">${spec.name}</div>
        </div>
        <div style="font-size:10px;color:#555;font-family:monospace;margin-bottom:6px;">ID: ${node.id.slice(0, 20)}...</div>
        ${node.state !== 'idle' ? `
          <div style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;background:${STATUS_COLORS[node.state]}20;border-radius:12px;font-size:11px;color:${STATUS_COLORS[node.state]};">
            <span style="width:6px;height:6px;border-radius:50%;background:${STATUS_COLORS[node.state]};"></span>
            ${STATUS_TEXT[node.state]}
          </div>
        ` : ''}
      </div>

      ${spec.description ? `
        <div style="padding:10px;background:#1a1a1a;border-radius:6px;margin-bottom:16px;font-size:11px;color:#666;line-height:1.5;">
          ${spec.description}
        </div>
      ` : ''}
    `;

    if (spec.params.length > 0) {
      const paramsDiv = document.createElement('div');
      paramsDiv.style.cssText = 'margin-bottom:16px;';

      const paramsHeader = document.createElement('div');
      paramsHeader.style.cssText = 'font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#555;margin-bottom:10px;';
      paramsHeader.textContent = '参数设置';
      paramsDiv.appendChild(paramsHeader);

      for (const param of spec.params) {
        const value = node.params[param.id] ?? param.default ?? '';
        const row = this.createParamInput(node, param, value);
        paramsDiv.appendChild(row);
      }

      container.appendChild(paramsDiv);
    }

    const outputs = this.nodeOutputs.get(node.id);
    if (outputs && Object.keys(outputs).length > 0) {
      const outputDiv = document.createElement('div');
      outputDiv.style.cssText = 'padding-top:16px;border-top:1px solid #222;';
      outputDiv.innerHTML = `<div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#555;margin-bottom:10px;">执行输出</div>`;
      
      for (const [key, val] of Object.entries(outputs)) {
        const valStr = typeof val === 'object' ? JSON.stringify(val).slice(0, 200) : String(val);
        const item = document.createElement('div');
        item.style.cssText = 'padding:8px;background:#1a1a1a;border-radius:4px;margin-bottom:6px;';
        item.innerHTML = `
          <div style="font-size:10px;color:#666;margin-bottom:2px;">${key}</div>
          <div style="font-size:11px;color:#aaa;word-break:break-all;">${valStr || '(无输出)'}</div>
        `;
        outputDiv.appendChild(item);
      }
      container.appendChild(outputDiv);
    }

    const actionsDiv = document.createElement('div');
    actionsDiv.style.cssText = 'margin-top:16px;padding-top:16px;border-top:1px solid #222;';
    actionsDiv.innerHTML = `
      <button id="props-delete" style="width:100%;background:#1f1f1f;border:1px solid #ef4444;color:#ef4444;padding:10px;border-radius:6px;cursor:pointer;font-size:12px;">🗑 删除节点</button>
    `;
    actionsDiv.querySelector('#props-delete')?.addEventListener('click', () => this.deleteSelected());
    container.appendChild(actionsDiv);
  }

  private createParamInput(node: NodeInstance, param: { id: string; name: string; type: string; options?: string[]; default?: unknown; min?: number; max?: number }, value: unknown): HTMLElement {
    const row = document.createElement('div');
    row.style.cssText = 'margin-bottom:12px;';

    const label = document.createElement('label');
    label.style.cssText = 'display:block;font-size:11px;color:#888;margin-bottom:6px;';
    label.textContent = param.name;
    row.appendChild(label);

    if (param.type === 'select' && param.options) {
      const select = document.createElement('select');
      select.style.cssText = `
        width:100%;
        background:#0d0d0d;
        border:1px solid #2a2a2a;
        color:#fff;
        padding:8px 10px;
        border-radius:6px;
        font-size:12px;
        box-sizing:border-box;
        cursor:pointer;
      `;
      for (const opt of param.options) {
        const optEl = document.createElement('option');
        optEl.value = opt;
        optEl.textContent = opt;
        if (value === opt) optEl.selected = true;
        select.appendChild(optEl);
      }
      select.addEventListener('change', () => {
        node.params[param.id] = select.value;
        this.pushHistory();
      });
      row.appendChild(select);
    } else if (param.type === 'boolean') {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'display:flex;align-items:center;gap:10px;';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !!value;
      checkbox.id = `p-${param.id}`;
      const lbl = document.createElement('label');
      lbl.htmlFor = `p-${param.id}`;
      lbl.textContent = value ? '是' : '否';
      lbl.style.cssText = 'font-size:12px;color:#aaa;cursor:pointer;';
      checkbox.addEventListener('change', () => {
        node.params[param.id] = checkbox.checked;
        lbl.textContent = checkbox.checked ? '是' : '否';
        this.pushHistory();
      });
      wrapper.append(checkbox, lbl);
      row.appendChild(wrapper);
    } else if (param.type === 'number') {
      const input = document.createElement('input');
      input.type = 'number';
      input.value = String(value);
      if (param.min !== undefined) input.min = String(param.min);
      if (param.max !== undefined) input.max = String(param.max);
      input.style.cssText = `
        width:100%;
        background:#0d0d0d;
        border:1px solid #2a2a2a;
        color:#fff;
        padding:8px 10px;
        border-radius:6px;
        font-size:12px;
        box-sizing:border-box;
      `;
      input.addEventListener('change', () => {
        node.params[param.id] = parseFloat(input.value) || 0;
        this.pushHistory();
      });
      row.appendChild(input);
    } else {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = String(value);
      input.style.cssText = `
        width:100%;
        background:#0d0d0d;
        border:1px solid #2a2a2a;
        color:#fff;
        padding:8px 10px;
        border-radius:6px;
        font-size:12px;
        box-sizing:border-box;
      `;
      input.addEventListener('change', () => {
        node.params[param.id] = input.value;
        this.pushHistory();
      });
      row.appendChild(input);
    }

    return row;
  }

  private renderStatusBar(): void {
    this.statusBar = document.createElement('div');
    this.statusBar.style.cssText = `
      display:flex;
      align-items:center;
      justify-content:space-between;
      height:var(--status-h);
      background:#141414;
      border-top:1px solid #222;
      padding:0 16px;
      font-size:11px;
      color:#555;
      flex-shrink:0;
    `;

    this.statusBar.innerHTML = `
      <div style="display:flex;gap:16px;align-items:center;">
        <span id="stat-nodes">节点: 0</span>
        <span id="stat-conns">连接: 0</span>
        <span id="stat-zoom">100%</span>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <div id="api-status" style="display:flex;align-items:center;gap:4px;">
          <span style="color:#f59e0b;">○</span>
          <span style="color:#888;">检查资源...</span>
        </div>
        <div style="width:1px;height:16px;background:#333;"></div>
        <button id="btn-zoom-out" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:12px;padding:2px 6px;">−</button>
        <button id="btn-zoom-fit" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:12px;padding:2px 6px;">⊡</button>
        <button id="btn-zoom-in" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:12px;padding:2px 6px;">+</button>
        <div style="width:1px;height:16px;background:#333;"></div>
        <button id="btn-run" style="background:var(--primary);border:none;color:#fff;padding:3px 14px;border-radius:4px;cursor:pointer;font-size:11px;font-weight:500;">▶ 执行</button>
        <button id="btn-stop" style="background:var(--danger);border:none;color:#fff;padding:3px 14px;border-radius:4px;cursor:pointer;font-size:11px;font-weight:500;display:none;">⏹ 停止</button>
      </div>
    `;

    this.container.appendChild(this.statusBar);

    this.statusBar.querySelector('#btn-zoom-in')?.addEventListener('click', () => this.zoom(1.25));
    this.statusBar.querySelector('#btn-zoom-out')?.addEventListener('click', () => this.zoom(0.8));
    this.statusBar.querySelector('#btn-zoom-fit')?.addEventListener('click', () => this.zoomToFit());
    this.statusBar.querySelector('#btn-run')?.addEventListener('click', () => this.executeWorkflow());
    this.statusBar.querySelector('#btn-stop')?.addEventListener('click', () => this.stopExecution());

    this.updateFooterStats();
    this.updateApiStatus();
  }

  private updateApiStatus(): void {
    const statusEl = document.getElementById('api-status');
    if (!statusEl) return;

    let available = 0;
    let total = 0;
    for (const [_, config] of this.apiConfigs) {
      total++;
      const status = this.resourceStatus.get(config.name);
      if (status?.available || config.configured) available++;
    }

    if (available === 0) {
      statusEl.innerHTML = `<span style="color:#ef4444;">○</span><span style="color:#888;">资源未配置</span>`;
    } else if (available < total) {
      statusEl.innerHTML = `<span style="color:#f59e0b;">◐</span><span style="color:#888;">${available}/${total} 资源可用</span>`;
    } else {
      statusEl.innerHTML = `<span style="color:#22c55e;">●</span><span style="color:#888;">资源就绪</span>`;
    }
  }

  private updateFooterStats(): void {
    const nodes = document.getElementById('stat-nodes');
    const conns = document.getElementById('stat-conns');
    if (nodes) nodes.textContent = `节点: ${this.workflow.nodes.length}`;
    if (conns) conns.textContent = `连接: ${this.workflow.connections.length}`;
    const zoom = document.getElementById('stat-zoom');
    if (zoom) zoom.textContent = `${Math.round(this.scale * 100)}%`;
  }

  private createToastContainer(): void {
    this.toastContainer = document.createElement('div');
    this.toastContainer.id = 'toast-container';
    this.toastContainer.style.cssText = `
      position:fixed;
      bottom:40px;
      right:16px;
      display:flex;
      flex-direction:column;
      gap:8px;
      z-index:9999;
      pointer-events:none;
    `;
    document.body.appendChild(this.toastContainer);
  }

  private showToast(msg: string, type: 'info' | 'success' | 'error' = 'info', duration = 3000): void {
    const colors = { info: '#6366f1', success: '#22c55e', error: '#ef4444' };
    const icons = { info: 'ℹ', success: '✓', error: '✗' };
    const toast = document.createElement('div');
    toast.className = 'nc-toast';
    toast.style.cssText = `
      display:flex;
      align-items:center;
      gap:10px;
      padding:12px 16px;
      background:${colors[type]};
      color:#fff;
      border-radius:8px;
      font-size:12px;
      box-shadow:0 4px 12px rgba(0,0,0,0.4);
      pointer-events:auto;
      max-width:320px;
    `;
    toast.innerHTML = `<span style="font-size:14px;">${icons[type]}</span><span>${msg}</span>`;
    this.toastContainer?.appendChild(toast);
    setTimeout(() => {
      toast.classList.add('nc-toast-out');
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  private showHelp(): void {
    if (this.helpModal) {
      this.helpModal.remove();
      return;
    }

    const modal = document.createElement('div');
    modal.className = 'nc-help-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;';

    const box = document.createElement('div');
    box.style.cssText = 'background:#1a1a1a;border:1px solid #333;border-radius:16px;padding:32px;max-width:680px;max-height:85vh;overflow-y:auto;';
    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px;">
        <h2 style="margin:0;color:#fff;font-size:18px;font-weight:600;">📖 使用帮助</h2>
        <button id="close-help" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:24px;line-height:1;">×</button>
      </div>
      
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;">
        <div>
          <h3 style="margin:0 0 12px;color:#6366f1;font-size:13px;font-weight:600;">🖱 鼠标操作</h3>
          <div style="font-size:12px;color:#aaa;line-height:2;">
            <div><span style="color:#fff;">双击画布</span> 打开节点选择器</div>
            <div><span style="color:#fff;">拖拽节点</span> 从侧边栏拖入画布</div>
            <div><span style="color:#fff;">拖拽端口</span> 创建连接线</div>
            <div><span style="color:#fff;">点击连接线</span> 删除连接</div>
            <div><span style="color:#fff;">滚轮</span> 缩放画布</div>
            <div><span style="color:#fff;">Shift+拖拽空白</span> 平移画布</div>
            <div><span style="color:#fff;">框选</span> 拖拽空白区域选择节点</div>
            <div><span style="color:#fff;">双击小地图</span> 缩放适应全部</div>
          </div>
        </div>
        
        <div>
          <h3 style="margin:0 0 12px;color:#6366f1;font-size:13px;font-weight:600;">⌨ 快捷键</h3>
          <div style="font-size:12px;color:#aaa;line-height:2;">
            <div><span style="color:#fff;">Ctrl+Z</span> 撤销</div>
            <div><span style="color:#fff;">Ctrl+Y</span> 重做</div>
            <div><span style="color:#fff;">Ctrl+S</span> 保存</div>
            <div><span style="color:#fff;">Ctrl+C</span> 复制节点</div>
            <div><span style="color:#fff;">Ctrl+V</span> 粘贴节点</div>
            <div><span style="color:#fff;">Ctrl+D</span> 复制节点（偏移）</div>
            <div><span style="color:#fff;">Ctrl+A</span> 全选</div>
            <div><span style="color:#fff;">Ctrl+F</span> 缩放至选中</div>
            <div><span style="color:#fff;">Ctrl+0</span> 缩放至100%</div>
            <div><span style="color:#fff;">Delete</span> 删除选中</div>
            <div><span style="color:#fff;">Escape</span> 取消选择/关闭弹窗</div>
            <div><span style="color:#fff;">L</span> 自动布局</div>
            <div><span style="color:#fff;">G</span> 切换网格吸附</div>
          </div>
        </div>
      </div>
      
      <div style="margin-top:24px;padding-top:24px;border-top:1px solid #333;">
        <h3 style="margin:0 0 12px;color:#6366f1;font-size:13px;font-weight:600;">🔗 节点连接</h3>
        <div style="font-size:12px;color:#aaa;line-height:1.8;">
          <p style="margin:0 0 12px;">节点通过输入/输出端口连接。连接规则：</p>
          <ul style="margin:0;padding-left:20px;color:#888;">
            <li>只能从<strong style="color:#fff;">输出端口</strong>连接到<strong style="color:#fff;">输入端口</strong></li>
            <li>端口类型必须兼容（如同为 string 类型）</li>
            <li>输入端口只能接收一条连接</li>
          </ul>
        </div>
      </div>
      
      <div style="margin-top:24px;padding-top:24px;border-top:1px solid #333;">
        <h3 style="margin:0 0 12px;color:#6366f1;font-size:13px;font-weight:600;">📋 模板工作流</h3>
        <div style="font-size:12px;color:#aaa;line-height:1.8;">
          <p style="margin:0;">点击左上角 <strong style="color:#22c55e;">📋 模板</strong> 按钮可快速创建预设工作流，包括：简单故事生成、图文故事、角色扮演对话、语音朗读、分支故事等。</p>
        </div>
      </div>
      
      <div style="margin-top:24px;padding-top:24px;border-top:1px solid #333;">
        <h3 style="margin:0 0 12px;color:#6366f1;font-size:13px;font-weight:600;">⚠ 资源状态</h3>
        <div style="font-size:12px;color:#aaa;line-height:1.8;">
          <p style="margin:0;">在左下角查看 API 资源状态。红色表示未配置，绿色表示可用。如果执行失败，请检查资源是否正确配置。</p>
        </div>
      </div>
    `;

    modal.appendChild(box);
    document.body.appendChild(modal);
    this.helpModal = modal;

    box.querySelector('#close-help')?.addEventListener('click', () => {
      modal.remove();
      this.helpModal = null;
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.remove();
        this.helpModal = null;
      }
    });
  }

  private showWelcomeIfNeeded(): void {
    const hasVisited = localStorage.getItem('novelcraft_visited');
    if (!hasVisited) {
      localStorage.setItem('novelcraft_visited', 'true');
      setTimeout(() => {
        this.showHelp();
        this.showToast('欢迎使用 NovelCraft 工作流编辑器！', 'info', 5000);
      }, 500);
    }
  }

  private async checkResources(): Promise<void> {
    for (const [id, config] of this.apiConfigs) {
      const status: ResourceStatus = {
        id,
        name: config.name,
        type: 'api',
        available: config.configured,
        error: config.error,
        lastCheck: Date.now()
      };

      if (config.configured) {
        status.available = true;
      } else {
        status.available = false;
        status.error = config.error || '未配置';
      }

      this.resourceStatus.set(id, status);
    }

    const resourceList = document.getElementById('resource-list');
    if (resourceList) {
      this.updateResourceList(resourceList);
    }
    this.updateApiStatus();
  }

  private startAutoSave(): void {
    this.autoSaveInterval = window.setInterval(() => {
      if (this.workflow.nodes.length > 0) {
        const key = `novelcraft_wf_${this.workflow.id}`;
        localStorage.setItem(key, JSON.stringify(this.workflow));
      }
    }, 30000);
  }

  private bindEvents(): void {
    if (!this.canvasContainer) return;
    
    this.canvasContainer.addEventListener('mousedown', this.onMouseDown.bind(this));
    document.addEventListener('mousemove', this.onMouseMove.bind(this));
    document.addEventListener('mouseup', this.onMouseUp.bind(this));
    this.canvasContainer.addEventListener('wheel', this.onWheel.bind(this), { passive: false });
    this.canvasContainer.addEventListener('contextmenu', this.onContextMenu.bind(this));
    this.canvasContainer.addEventListener('dblclick', this.onDoubleClick.bind(this));
    this.canvasContainer.addEventListener('dragover', (e) => e.preventDefault());
    this.canvasContainer.addEventListener('drop', this.onDrop.bind(this));
    document.addEventListener('keydown', this.onKeyDown.bind(this));
    document.addEventListener('click', () => {
      if (this.contextMenu) { this.contextMenu.remove(); this.contextMenu = null; }
      if (this.nodePicker) { this.nodePicker.remove(); this.nodePicker = null; }
    });
  }

  private onMouseDown(e: MouseEvent): void {
    const target = e.target as HTMLElement;

    if (target.closest('.port')) {
      this.startWireDrag(target.closest('.port') as HTMLElement, e);
      return;
    }

    if (target.closest('.node')) {
      const nodeEl = target.closest('.node') as HTMLElement;
      if (e.shiftKey || e.ctrlKey) {
        this.toggleNodeSelection(nodeEl);
      } else if (!this.isNodeSelected(nodeEl)) {
        this.selectNode(nodeEl);
      }
      this.startNodeDrag(nodeEl, e);
      return;
    }

    if (e.button === 1 || (e.shiftKey && e.button === 0)) {
      this.startPan(e);
      return;
    }

    if (e.button === 0) {
      if (!e.shiftKey && !e.ctrlKey) {
        this.deselectAll();
      }
      this.startSelectionBox(e);
    }
  }

  private startSelectionBox(e: MouseEvent): void {
    if (!this.canvasContainer) return;
    this.isSelecting = true;
    const rect = this.canvasContainer.getBoundingClientRect();
    this.selectionStart = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };

    this.selectionBox = document.createElement('div');
    this.selectionBox.style.cssText = `
      position:absolute;
      left:${this.selectionStart.x}px;
      top:${this.selectionStart.y}px;
      width:0;
      height:0;
      background:rgba(99,102,241,0.1);
      border:1px dashed #6366f1;
      pointer-events:none;
      z-index:50;
    `;
    this.canvasContainer.appendChild(this.selectionBox);
  }

  private updateSelectionBox(e: MouseEvent): void {
    if (!this.selectionBox || !this.canvasContainer) return;
    const rect = this.canvasContainer.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;

    const left = Math.min(this.selectionStart.x, currentX);
    const top = Math.min(this.selectionStart.y, currentY);
    const width = Math.abs(currentX - this.selectionStart.x);
    const height = Math.abs(currentY - this.selectionStart.y);

    this.selectionBox.style.left = `${left}px`;
    this.selectionBox.style.top = `${top}px`;
    this.selectionBox.style.width = `${width}px`;
    this.selectionBox.style.height = `${height}px`;
  }

  private endSelectionBox(): void {
    if (!this.selectionBox || !this.canvasContainer) return;

    const rect = this.canvasContainer.getBoundingClientRect();
    const boxRect = this.selectionBox.getBoundingClientRect();

    const boxBounds = {
      left: (boxRect.left - rect.left - this.offset.x) / this.scale,
      top: (boxRect.top - rect.top - this.offset.y) / this.scale,
      right: (boxRect.right - rect.left - this.offset.x) / this.scale,
      bottom: (boxRect.bottom - rect.top - this.offset.y) / this.scale
    };

    for (const node of this.workflow.nodes) {
      const el = this.nodes.get(node.id);
      if (!el) continue;

      const nodeLeft = node.position.x;
      const nodeTop = node.position.y;
      const nodeRight = node.position.x + 200;
      const nodeBottom = node.position.y + 80;

      if (nodeLeft < boxBounds.right && nodeRight > boxBounds.left &&
          nodeTop < boxBounds.bottom && nodeBottom > boxBounds.top) {
        if (!this.isNodeSelected(el)) {
          el.style.outline = '2px solid #6366f1';
          el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
          el.classList.add('nc-node-selected');
          this.selectedNodes.add(node.id);
        }
      }
    }

    this.selectionBox.remove();
    this.selectionBox = null;
    this.isSelecting = false;
    this.updatePropertiesPanel();
  }

  private onMouseMove(_e: MouseEvent): void {
    if (this.draggingNode) {
      this.updateNodeDrag(_e);
    } else if (this.draggingWire) {
      this.updateWireDrag(_e);
    } else if (this.panning) {
      this.updatePan(_e);
    } else if (this.isSelecting) {
      this.updateSelectionBox(_e);
    }
  }

  private onMouseUp(_e: MouseEvent): void {
    if (this.draggingNode) {
      const moved = Math.abs(this.draggingNode.offsetLeft - this.dragOffset.x) > 2 || 
                    Math.abs(this.draggingNode.offsetTop - this.dragOffset.y) > 1;
      if (moved) this.pushHistory();
      this.draggingNode = null;
    }
    if (this.draggingWire) {
      this.endWireDrag();
    }
    if (this.isSelecting) {
      this.endSelectionBox();
    }
    this.panning = false;
    this.clearPortHighlights();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.zoom(e.deltaY > 0 ? 0.9 : 1.1);
  }

  private onDoubleClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest('.node') || target.closest('.port')) return;
    this.showNodePicker(e.clientX, e.clientY);
  }

  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    const target = e.target as HTMLElement;
    const nodeEl = target.closest('.node') as HTMLElement | null;

    this.contextMenu?.remove();

    const items: { label: string; shortcut?: string; action: () => void; disabled?: boolean }[] = [];

    if (nodeEl) {
      items.push({ label: '复制节点', shortcut: 'Ctrl+C', action: () => this.copyNode(nodeEl) });
      items.push({ label: '复制并偏移', shortcut: 'Ctrl+D', action: () => { this.selectNode(nodeEl); this.duplicateSelected(); } });
      items.push({ label: '粘贴', shortcut: 'Ctrl+V', action: () => this.pasteNode(), disabled: !this.clipboardNode });
      items.push({ label: '删除', shortcut: 'Del', action: () => { this.selectNode(nodeEl); this.deleteSelected(); } });
      items.push({ label: '复制ID', action: () => this.copyNodeId(nodeEl) });
      items.push({ label: '选择连接节点', action: () => this.selectConnectedNodes(nodeEl) });
      items.push({ label: '选择同类节点', action: () => this.selectSameTypeNodes(nodeEl) });
      items.push({ label: '缩放至此处', action: () => { this.selectNode(nodeEl); this.zoomToSelected(); } });
      items.push({ label: '断开全部连接', action: () => this.disconnectNode(nodeEl) });
    } else {
      items.push({ label: '粘贴', shortcut: 'Ctrl+V', action: () => this.pasteNode(), disabled: !this.clipboardNode });
      items.push({ label: '全选', shortcut: 'Ctrl+A', action: () => this.selectAll() });
    }

    const menu = document.createElement('div');
    menu.className = 'nc-context-menu';
    menu.style.cssText = `
      position:fixed;
      left:${e.clientX}px;
      top:${e.clientY}px;
      background:#1a1a1a;
      border:1px solid #333;
      border-radius:10px;
      padding:6px;
      min-width:180px;
      z-index:10000;
      box-shadow:0 12px 40px rgba(0,0,0,0.5);
    `;

    for (const item of items) {
      const mi = document.createElement('div');
      mi.className = 'nc-menu-item';
      mi.style.cssText = `
        display:flex;
        align-items:center;
        justify-content:space-between;
        padding:10px 14px;
        cursor:${item.disabled ? 'not-allowed' : 'pointer'};
        color:${item.disabled ? '#444' : '#ccc'};
        font-size:12px;
        border-radius:6px;
      `;
      mi.innerHTML = `<span>${item.label}</span><span style="font-size:10px;color:#555;margin-left:20px;">${item.shortcut || ''}</span>`;
      if (!item.disabled) {
        mi.addEventListener('mouseenter', () => mi.style.background = 'rgba(255,255,255,0.08)');
        mi.addEventListener('mouseleave', () => mi.style.background = '');
        mi.addEventListener('click', () => { item.action(); menu.remove(); });
      }
      menu.appendChild(mi);
    }

    document.body.appendChild(menu);
    this.contextMenu = menu;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if ((e.target as HTMLElement).matches('input, select, textarea')) return;

    if (e.ctrlKey && e.key === 'z') { e.preventDefault(); this.undo(); }
    else if (e.ctrlKey && e.key === 'y') { e.preventDefault(); this.redo(); }
    else if (e.ctrlKey && e.key === 's') { e.preventDefault(); this.saveWorkflow(); }
    else if (e.ctrlKey && e.key === 'c') { e.preventDefault(); this.copyNode(this.getSelectedNodeEl()); }
    else if (e.ctrlKey && e.key === 'v') { e.preventDefault(); this.pasteNode(); }
    else if (e.ctrlKey && e.key === 'a') { e.preventDefault(); this.selectAll(); }
    else if (e.ctrlKey && e.key === 'd') { e.preventDefault(); this.duplicateSelected(); }
    else if (e.ctrlKey && e.key === 'f') { e.preventDefault(); this.zoomToSelected(); }
    else if (e.ctrlKey && e.key === '0') { e.preventDefault(); this.zoomToActual(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelected(); }
    else if (e.key === 'Escape') { this.deselectAll(); this.contextMenu?.remove(); }
    else if (e.key === 'g') { this.snapToGrid = !this.snapToGrid; this.showToast(`网格吸附: ${this.snapToGrid ? '开' : '关'}`, 'info'); }
    else if (e.key === 'l') { e.preventDefault(); this.autoLayout(); }
    else if (e.key === '?' ) { e.preventDefault(); this.showHelp(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.moveSelectedNodes(e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0,
                            e.key === 'ArrowUp' ? -20 : e.key === 'ArrowDown' ? 20 : 0);
    }
  }

  private zoomToSelected(): void {
    if (this.selectedNodes.size === 0) {
      this.zoomToFit();
      return;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of this.selectedNodes) {
      const node = this.workflow.nodes.find(n => n.id === id);
      if (node) {
        minX = Math.min(minX, node.position.x);
        minY = Math.min(minY, node.position.y);
        maxX = Math.max(maxX, node.position.x + 200);
        maxY = Math.max(maxY, node.position.y + 80);
      }
    }

    if (!this.canvasContainer) return;
    const rect = this.canvasContainer.getBoundingClientRect();
    const padding = 80;

    const sx = (rect.width - padding * 2) / (maxX - minX);
    const sy = (rect.height - padding * 2) / (maxY - minY);
    this.scale = Math.min(Math.min(sx, sy), 1.5);

    this.offset.x = (rect.width - (maxX + minX) * this.scale) / 2 - minX * this.scale;
    this.offset.y = (rect.height - (maxY + minY) * this.scale) / 2 - minY * this.scale;

    this.updateAllNodePositions();
    this.updateAllConnections();
    this.updateFooterStats();
  }

  private zoomToActual(): void {
    this.scale = 1;
    this.offset = { x: 50, y: 50 };
    this.updateAllNodePositions();
    this.updateAllConnections();
    this.updateFooterStats();
    this.showToast('已缩放至 100%', 'info');
  }

  private duplicateSelected(): void {
    if (this.selectedNodes.size === 0) return;

    const nodesToAdd: { type: string; x: number; y: number; params: Record<string, unknown> }[] = [];
    const newSelectedIds: string[] = [];

    for (const id of this.selectedNodes) {
      const node = this.workflow.nodes.find(n => n.id === id);
      if (node) {
        nodesToAdd.push({
          type: node.type,
          x: node.position.x + 50,
          y: node.position.y + 30,
          params: { ...node.params }
        });
      }
    }

    this.deselectAll();
    for (const nodeData of nodesToAdd) {
      const el = this.addNode(nodeData.type, { x: nodeData.x, y: nodeData.y });
      const nodeId = el.getAttribute('data-id');
      if (nodeId) {
        const newNode = this.workflow.nodes.find(n => n.id === nodeId);
        if (newNode) {
          Object.assign(newNode.params, nodeData.params);
        }
        newSelectedIds.push(nodeId);
      }
    }

    for (const id of newSelectedIds) {
      const el = this.nodes.get(id);
      if (el) {
        el.style.outline = '2px solid #6366f1';
        el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
        el.classList.add('nc-node-selected');
        this.selectedNodes.add(id);
      }
    }

    this.pushHistory();
    this.showToast(`已复制 ${nodesToAdd.length} 个节点`, 'success');
  }

  private selectConnectedNodes(nodeEl: HTMLElement | null): void {
    if (!nodeEl) return;
    const nodeId = nodeEl.getAttribute('data-id');
    if (!nodeId) return;

    const connectedIds = new Set<string>();
    connectedIds.add(nodeId);

    for (const conn of this.workflow.connections) {
      if (conn.from.startsWith(nodeId + ':')) {
        const targetId = conn.to.split(':')[0];
        connectedIds.add(targetId);
      }
      if (conn.to.startsWith(nodeId + ':')) {
        const sourceId = conn.from.split(':')[0];
        connectedIds.add(sourceId);
      }
    }

    this.deselectAll();
    for (const id of connectedIds) {
      const el = this.nodes.get(id);
      if (el) {
        el.style.outline = '2px solid #6366f1';
        el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
        el.classList.add('nc-node-selected');
        this.selectedNodes.add(id);
      }
    }

    this.updatePropertiesPanel();
    this.showToast(`已选择 ${connectedIds.size} 个连接节点`, 'info');
  }

  private selectSameTypeNodes(nodeEl: HTMLElement | null): void {
    if (!nodeEl) return;
    const nodeType = nodeEl.getAttribute('data-type');
    if (!nodeType) return;

    const sameTypeIds = new Set<string>();
    for (const node of this.workflow.nodes) {
      if (node.type === nodeType) {
        sameTypeIds.add(node.id);
      }
    }

    this.deselectAll();
    for (const id of sameTypeIds) {
      const el = this.nodes.get(id);
      if (el) {
        el.style.outline = '2px solid #6366f1';
        el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
        el.classList.add('nc-node-selected');
        this.selectedNodes.add(id);
      }
    }

    this.updatePropertiesPanel();
    this.showToast(`已选择 ${sameTypeIds.size} 个同类节点`, 'info');
  }

  private onDrop(e: DragEvent): void {
    e.preventDefault();
    const type = e.dataTransfer?.getData('nodeType');
    if (!type || !this.canvasContainer) return;

    const rect = this.canvasContainer.getBoundingClientRect();
    const x = (e.clientX - rect.left - this.offset.x) / this.scale;
    const y = (e.clientY - rect.top - this.offset.y) / this.scale;
    this.addNodeAt(type, x, y);
  }

  private showNodePicker(x: number, y: number): void {
    this.nodePicker?.remove();

    const picker = document.createElement('div');
    picker.className = 'nc-node-picker';
    picker.style.cssText = `
      position:fixed;
      left:${Math.min(x, window.innerWidth - 320)}px;
      top:${Math.min(y, window.innerHeight - 450)}px;
      width:300px;
      max-height:420px;
      background:#1a1a1a;
      border:1px solid #333;
      border-radius:12px;
      z-index:10000;
      box-shadow:0 16px 48px rgba(0,0,0,0.6);
      overflow:hidden;
    `;

    const header = document.createElement('div');
    header.style.cssText = 'padding:14px 16px;border-bottom:1px solid #222;';
    header.innerHTML = `
      <input type="text" id="picker-search" placeholder="搜索节点..." autofocus style="
        width:100%;
        background:#0d0d0d;
        border:1px solid #333;
        color:#fff;
        padding:10px 14px;
        border-radius:8px;
        font-size:13px;
        box-sizing:border-box;
      "/>
    `;

    const list = document.createElement('div');
    list.className = 'nc-scroll';
    list.style.cssText = 'max-height:340px;overflow-y:auto;padding:8px;';

    const specs = getAllNodeSpecs();
    for (const spec of specs) {
      const item = document.createElement('div');
      item.style.cssText = `
        display:flex;
        align-items:center;
        gap:10px;
        padding:10px 12px;
        cursor:pointer;
        font-size:12px;
        color:#aaa;
        border-radius:6px;
        border-left:3px solid ${CATEGORY_COLORS[spec.category]};
      `;
      item.innerHTML = `
        <span style="width:8px;height:8px;background:${CATEGORY_COLORS[spec.category]};border-radius:2px;"></span>
        <div style="flex:1;">
          <div style="color:#fff;font-size:13px;">${spec.name}</div>
          ${spec.description ? `<div style="font-size:10px;color:#666;margin-top:2px;">${spec.description.slice(0, 50)}</div>` : ''}
        </div>
      `;
      item.addEventListener('click', () => {
        if (this.canvasContainer) {
          const rect = this.canvasContainer.getBoundingClientRect();
          const x = (rect.width / 2 - this.offset.x) / this.scale;
          const y = (rect.height / 2 - this.offset.y) / this.scale;
          this.addNodeAt(spec.type, x, y);
        }
        picker.remove();
      });
      item.addEventListener('mouseenter', function() {
        if (!item.classList.contains('picker-selected')) {
          item.style.background = 'rgba(255,255,255,0.05)';
        }
      });
      item.addEventListener('mouseleave', function() {
        if (!item.classList.contains('picker-selected')) {
          item.style.background = '';
        }
      });
      list.appendChild(item);
    }

    header.querySelector('#picker-search')?.addEventListener('input', (e: any) => {
      const q = e.target.value.toLowerCase();
      list.querySelectorAll('div').forEach((item: any) => {
        item.style.display = item.textContent.toLowerCase().includes(q) ? 'flex' : 'none';
      });
      this.updatePickerSelection(list);
    });

    picker.append(header, list);
    document.body.appendChild(picker);
    this.nodePicker = picker;
    (header.querySelector('#picker-search') as HTMLInputElement)?.focus();
    this.updatePickerSelection(list);

    const pickerKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.movePickerSelection(list, 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.movePickerSelection(list, -1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = list.querySelector('.picker-selected') as HTMLElement;
        if (selected) selected.click();
      } else if (e.key === 'Escape') {
        picker.remove();
      }
    };
    picker.addEventListener('keydown', pickerKeyHandler);
  }

  private pickerItems: HTMLElement[] = [];

  private updatePickerSelection(list: HTMLElement): void {
    this.pickerItems = Array.from(list.querySelectorAll('div[style*="display: flex"]')) as HTMLElement[];
    this.pickerItems.forEach((item, idx) => {
      item.classList.toggle('picker-selected', idx === 0);
      if (idx === 0) item.style.background = 'rgba(99,102,241,0.2)';
    });
  }

  private movePickerSelection(list: HTMLElement, direction: number): void {
    const visibleItems = Array.from(list.querySelectorAll('div[style*="display: flex"]')) as HTMLElement[];
    if (visibleItems.length === 0) return;

    let currentIdx = visibleItems.findIndex(item => item.classList.contains('picker-selected'));
    currentIdx = currentIdx < 0 ? 0 : (currentIdx + direction + visibleItems.length) % visibleItems.length;

    visibleItems.forEach(item => {
      item.classList.remove('picker-selected');
      item.style.background = '';
    });

    visibleItems[currentIdx].classList.add('picker-selected');
    visibleItems[currentIdx].style.background = 'rgba(99,102,241,0.2)';
    visibleItems[currentIdx].scrollIntoView({ block: 'nearest' });
  }

  private addNodeAt(type: string, x: number, y: number): void {
    const node = this.addNode(type, { x, y });
    this.selectNode(node);
    this.pushHistory();
    this.hideEmptyState();
  }

  private getSelectedNodeEl(): HTMLElement | null {
    if (this.selectedNodes.size !== 1) return null;
    return this.nodes.get([...this.selectedNodes][0]) || null;
  }

  private isNodeSelected(el: HTMLElement): boolean {
    const id = el.getAttribute('data-id');
    return id ? this.selectedNodes.has(id) : false;
  }

  private startNodeDrag(el: HTMLElement, e: MouseEvent): void {
    e.preventDefault();
    this.draggingNode = el;
    this.dragOffset = { x: el.offsetLeft, y: el.offsetTop };
  }

  private updateNodeDrag(e: MouseEvent): void {
    if (!this.draggingNode || !this.canvasContainer) return;
    const rect = this.canvasContainer.getBoundingClientRect();
    let x = (e.clientX - rect.left) / this.scale - this.dragOffset.x / this.scale;
    let y = (e.clientY - rect.top) / this.scale - this.dragOffset.y / this.scale;

    if (this.snapToGrid) {
      x = Math.round(x / this.gridSize) * this.gridSize;
      y = Math.round(y / this.gridSize) * this.gridSize;
    }

    const id = this.draggingNode.getAttribute('data-id') || '';
    const node = this.workflow.nodes.find(n => n.id === id);
    if (node) {
      node.position.x = x;
      node.position.y = y;
      this.updateNodeStyle(this.draggingNode, node);
      this.updateAllConnections();
    }
  }

  private startWireDrag(portEl: HTMLElement, e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();

    const portType = portEl.getAttribute('data-type') || 'string';
    const isOutput = portEl.getAttribute('data-dir') === 'output';

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke', '#6366f1');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke-dasharray', '6,4');
    path.style.pointerEvents = 'none';
    this.svgLayer!.appendChild(path);

    this.draggingWire = { from: portEl, tempPath: path, portType };
    this.highlightCompatiblePorts(isOutput, portType);
  }

  private highlightCompatiblePorts(isOutput: boolean, portType: string): void {
    this.canvasContainer?.querySelectorAll('.port').forEach((p: any) => {
      if (p.getAttribute('data-dir') === (isOutput ? 'input' : 'output')) {
        const pType = p.getAttribute('data-type');
        if (pType === portType || portType === 'any' || pType === 'any') {
          p.style.boxShadow = '0 0 0 3px #6366f1';
          p.classList.add('nc-port-highlight');
        }
      }
    });
  }

  private clearPortHighlights(): void {
    this.canvasContainer?.querySelectorAll('.port').forEach((p: any) => {
      p.style.boxShadow = '';
      p.classList.remove('nc-port-highlight');
    });
  }

  private updateWireDrag(e: MouseEvent): void {
    if (!this.draggingWire || !this.canvasContainer) return;
    const pos = this.getPortPos(this.draggingWire.from);
    const rect = this.canvasContainer.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    this.lastMousePos = { x: mx, y: my };
    const d = this.bezierPath(pos, { x: mx, y: my });
    this.draggingWire.tempPath.setAttribute('d', d);
  }

  private endWireDrag(): void {
    if (!this.draggingWire) return;
    this.draggingWire.tempPath.remove();
    this.clearPortHighlights();

    const el = document.elementFromPoint(this.lastMousePos.x, this.lastMousePos.y);
    const targetPort = el?.closest('.port') as HTMLElement | null;

    if (targetPort) {
      const fromNode = this.draggingWire.from.getAttribute('data-node');
      const fromPort = this.draggingWire.from.getAttribute('data-port');
      const toNode = targetPort.getAttribute('data-node');
      const toPort = targetPort.getAttribute('data-port');
      const isInput = targetPort.getAttribute('data-dir') === 'input';

      if (isInput && fromNode && toNode && fromPort && toPort && fromNode !== toNode) {
        const fromType = this.draggingWire.from.getAttribute('data-type');
        const toType = targetPort.getAttribute('data-type');
        
        if (fromType === toType || fromType === 'any' || toType === 'any') {
          this.addConnection(fromNode, fromPort, toNode, toPort);
          this.pushHistory();
          this.showToast('连接已创建', 'success');
        } else {
          this.showToast(`类型不匹配: ${fromType} → ${toType}`, 'error');
        }
      }
    }

    this.draggingWire = null;
  }

  private startPan(e: MouseEvent): void {
    this.panning = true;
    this.panStart = { x: e.clientX - this.offset.x, y: e.clientY - this.offset.y };
  }

  private updatePan(e: MouseEvent): void {
    this.offset.x = e.clientX - this.panStart.x;
    this.offset.y = e.clientY - this.panStart.y;
    this.updateAllNodePositions();
    this.updateAllConnections();
    this.updateMinimap();
  }

  private getPortPos(el: HTMLElement): { x: number; y: number } {
    const nodeId = el.getAttribute('data-node');
    const portId = el.getAttribute('data-port');
    const isOut = el.getAttribute('data-dir') === 'output';
    const node = this.workflow.nodes.find(n => n.id === nodeId);
    if (!node) return { x: 0, y: 0 };

    const spec = getNodeSpec(node.type);
    const ports = isOut ? (spec?.outputs || []) : (spec?.inputs || []);
    const idx = ports.findIndex(p => p.id === portId);

    return {
      x: (isOut ? node.position.x + 200 : node.position.x) * this.scale + this.offset.x,
      y: (node.position.y + 50 + idx * 22) * this.scale + this.offset.y
    };
  }

  private bezierPath(start: { x: number; y: number }, end: { x: number; y: number }): string {
    const dx = Math.abs(end.x - start.x);
    const off = Math.max(dx * 0.5, 60);
    return `M ${start.x} ${start.y} C ${start.x + off} ${start.y}, ${end.x - off} ${end.y}, ${end.x} ${end.y}`;
  }

  addNode(type: string, pos: { x: number; y: number }): HTMLElement {
    const spec = getNodeSpec(type);
    if (!spec) throw new Error(`未知节点类型: ${type}`);

    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const node: NodeInstance = {
      id, type, position: { ...pos },
      params: { ...spec.defaultParams },
      inputs: {}, outputs: {}, state: 'idle'
    };

    this.workflow.nodes.push(node);
    this.workflow.metadata.modified = Date.now();

    const el = this.createNodeEl(node, spec);
    this.nodes.set(id, el);
    this.canvasContainer!.appendChild(el);
    this.updateAllNodePositions();
    this.updateFooterStats();
    this.updateMinimap();
    this.emit('nodeAdded', { node, element: el });

    return el;
  }

  private createNodeEl(node: NodeInstance, spec: NodeSpec): HTMLElement {
    const el = document.createElement('div');
    el.className = 'node nc-node';
    el.setAttribute('data-id', node.id);
    el.setAttribute('data-type', node.type);
    el.style.cssText = `
      position:absolute;
      width:200px;
      background:#1e1e28;
      border:1px solid #333;
      border-radius:10px;
      overflow:hidden;
      cursor:move;
      transition:box-shadow 0.15s,border-color 0.15s;
      z-index:10;
    `;

    const header = document.createElement('div');
    header.style.cssText = `
      display:flex;
      align-items:center;
      padding:10px 12px;
      background:${CATEGORY_COLORS[spec.category]};
      gap:8px;
    `;
    header.innerHTML = `
      <span style="font-size:11px;font-weight:600;color:rgba(255,255,255,0.95);">${spec.name}</span>
    `;

    const body = document.createElement('div');
    body.style.cssText = 'padding:8px 0;';

    const inputs = document.createElement('div');
    for (const p of spec.inputs || []) {
      inputs.appendChild(this.createPortEl(node.id, p, 'input'));
    }

    const outputs = document.createElement('div');
    for (const p of spec.outputs || []) {
      outputs.appendChild(this.createPortEl(node.id, p, 'output'));
    }

    body.append(inputs, outputs);
    el.append(header, body);

    el.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('.port')) {
        this.selectNode(el);
      }
    });

    el.addEventListener('dblclick', () => {
      this.selectNode(el);
      this.updatePropertiesPanel();
    });

    let hoverTimeout: number | null = null;
    let tooltipEl: HTMLElement | null = null;

    el.addEventListener('mouseenter', () => {
      hoverTimeout = window.setTimeout(() => {
        tooltipEl = this.showNodeTooltip(el, node, spec);
      }, 500);
    });

    el.addEventListener('mouseleave', () => {
      if (hoverTimeout) {
        clearTimeout(hoverTimeout);
        hoverTimeout = null;
      }
      if (tooltipEl) {
        tooltipEl.remove();
        tooltipEl = null;
      }
    });

    el.addEventListener('mousemove', (e) => {
      if (tooltipEl) {
        const x = e.clientX + 15;
        const y = e.clientY + 15;
        tooltipEl.style.left = `${Math.min(x, window.innerWidth - 280)}px`;
        tooltipEl.style.top = `${Math.min(y, window.innerHeight - 200)}px`;
      }
    });

    return el;
  }

  private showNodeTooltip(nodeEl: HTMLElement, node: NodeInstance, spec: NodeSpec): HTMLElement {
    const tooltip = document.createElement('div');
    tooltip.style.cssText = `
      position:fixed;
      z-index:10001;
      background:#1a1a1a;
      border:1px solid #444;
      border-radius:10px;
      padding:14px;
      min-width:220px;
      max-width:260px;
      box-shadow:0 8px 24px rgba(0,0,0,0.5);
      pointer-events:none;
    `;

    const inputs = spec.inputs?.map(p => `${p.name} (${p.type})`).join(', ') || '-';
    const outputs = spec.outputs?.map(p => `${p.name} (${p.type})`).join(', ') || '-';

    tooltip.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
        <span style="width:8px;height:8px;border-radius:2px;background:${CATEGORY_COLORS[spec.category]};"></span>
        <span style="color:#fff;font-weight:600;font-size:13px;">${spec.name}</span>
      </div>
      ${spec.description ? `<div style="color:#888;font-size:11px;margin-bottom:10px;line-height:1.5;">${spec.description}</div>` : ''}
      <div style="border-top:1px solid #333;padding-top:10px;margin-top:4px;">
        <div style="display:flex;gap:8px;margin-bottom:6px;">
          <span style="color:#666;font-size:10px;width:50px;">类型</span>
          <span style="color:#aaa;font-size:10px;font-family:monospace;">${node.type}</span>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:6px;">
          <span style="color:#666;font-size:10px;width:50px;">状态</span>
          <span style="color:${STATUS_COLORS[node.state || 'idle']};font-size:10px;">${STATUS_TEXT[node.state || 'idle']}</span>
        </div>
        <div style="margin-top:8px;">
          <div style="color:#666;font-size:10px;margin-bottom:4px;">输入</div>
          <div style="color:#888;font-size:10px;">${inputs}</div>
        </div>
        <div style="margin-top:8px;">
          <div style="color:#666;font-size:10px;margin-bottom:4px;">输出</div>
          <div style="color:#888;font-size:10px;">${outputs}</div>
        </div>
      </div>
    `;

    document.body.appendChild(tooltip);
    return tooltip;
  }

  private createPortEl(nodeId: string, port: Port, dir: 'input' | 'output'): HTMLElement {
    const el = document.createElement('div');
    el.className = 'port';
    el.setAttribute('data-node', nodeId);
    el.setAttribute('data-port', port.id);
    el.setAttribute('data-dir', dir);
    el.setAttribute('data-type', port.type);
    el.style.cssText = `
      display:flex;
      align-items:center;
      gap:8px;
      padding:5px 12px;
      font-size:11px;
      cursor:crosshair;
    `;

    if (dir === 'input') {
      el.innerHTML = `
        <div style="width:9px;height:9px;border-radius:50%;background:${port.required ? '#ef4444' : '#555'};border:2px solid #1e1e28;flex-shrink:0;"></div>
        <span style="color:#888;">${port.name}</span>
      `;
    } else {
      el.innerHTML = `
        <span style="color:#888;">${port.name}</span>
        <div style="width:9px;height:9px;border-radius:50%;background:${CATEGORY_COLORS[port.type as NodeCategory] || '#555'};border:2px solid #1e1e28;flex-shrink:0;"></div>
      `;
    }

    return el;
  }

  private updateNodeStyle(el: HTMLElement, node: NodeInstance): void {
    el.style.left = `${node.position.x * this.scale + this.offset.x}px`;
    el.style.top = `${node.position.y * this.scale + this.offset.y}px`;
  }

  private updateAllNodePositions(): void {
    for (const node of this.workflow.nodes) {
      const el = this.nodes.get(node.id);
      if (el) this.updateNodeStyle(el, node);
    }
    this.updateMinimap();
  }

  private selectNode(el: HTMLElement): void {
    this.deselectAll();
    el.style.outline = '2px solid #6366f1';
    el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
    el.classList.add('nc-node-selected');
    const id = el.getAttribute('data-id') || '';
    this.selectedNodes.add(id);
    this.updatePropertiesPanel();
    this.emit('nodeSelected', id);
  }

  private toggleNodeSelection(el: HTMLElement): void {
    const id = el.getAttribute('data-id') || '';
    if (this.selectedNodes.has(id)) {
      this.selectedNodes.delete(id);
      el.style.outline = '';
      el.style.boxShadow = '';
      el.classList.remove('nc-node-selected');
    } else {
      el.style.outline = '2px solid #6366f1';
      el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
      el.classList.add('nc-node-selected');
      this.selectedNodes.add(id);
    }
    this.updatePropertiesPanel();
  }

  private deselectAll(): void {
    for (const id of this.selectedNodes) {
      const el = this.nodes.get(id);
      if (el) {
        el.style.outline = '';
        el.style.boxShadow = '';
        el.classList.remove('nc-node-selected');
      }
    }
    this.selectedNodes.clear();
    this.updatePropertiesPanel();
    this.emit('nodeSelected', null);
  }

  private selectAll(): void {
    for (const node of this.workflow.nodes) {
      const el = this.nodes.get(node.id);
      if (el) {
        el.style.outline = '2px solid #6366f1';
        el.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.25)';
        el.classList.add('nc-node-selected');
        this.selectedNodes.add(node.id);
      }
    }
    this.updatePropertiesPanel();
  }

  addConnection(fromNode: string, fromPort: string, toNode: string, toPort: string): void {
    const from = `${fromNode}:${fromPort}`;
    const to = `${toNode}:${toPort}`;

    const existing = this.workflow.connections.find(c => c.to === to);
    if (existing) {
      const oldPath = this.connections.get(existing.id);
      if (oldPath) oldPath.remove();
      this.connections.delete(existing.id);
      this.workflow.connections = this.workflow.connections.filter(c => c.to !== to);
    }

    const conn: Connection = { id: `c-${Date.now()}`, from, to };
    this.workflow.connections.push(conn);
    this.workflow.metadata.modified = Date.now();

    const path = this.createConnectionPath(conn);
    this.connections.set(conn.id, path);
    this.svgLayer!.appendChild(path);
    this.updateFooterStats();
    this.emit('connectionAdded', conn);
  }

  private createConnectionPath(conn: Connection): SVGPathElement {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke', '#6366f1');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('fill', 'none');
    path.setAttribute('marker-end', 'url(#arr)');

    this.updateConnectionPath(path, conn);
    path.style.pointerEvents = 'stroke';
    path.style.cursor = 'pointer';
    path.addEventListener('click', () => {
      path.remove();
      this.connections.delete(conn.id);
      this.workflow.connections = this.workflow.connections.filter(c => c.id !== conn.id);
      this.updateFooterStats();
      this.pushHistory();
    });

    return path;
  }

  private updateConnectionPath(path: SVGPathElement, conn: Connection): void {
    const [fn, fp] = conn.from.split(':');
    const [tn, tp] = conn.to.split(':');
    const fromEl = this.nodes.get(fn)?.querySelector(`[data-port="${fp}"][data-dir="output"]`) as HTMLElement;
    const toEl = this.nodes.get(tn)?.querySelector(`[data-port="${tp}"][data-dir="input"]`) as HTMLElement;

    if (fromEl && toEl) {
      const p1 = this.getPortPos(fromEl);
      const p2 = this.getPortPos(toEl);
      path.setAttribute('d', this.bezierPath(p1, p2));
    }
  }

  private updateAllConnections(): void {
    for (const conn of this.workflow.connections) {
      const path = this.connections.get(conn.id);
      if (path) this.updateConnectionPath(path, conn);
    }
  }

  private animateWire(fromNodeId: string, toNodeId: string): void {
    for (const conn of this.workflow.connections) {
      const [fn] = conn.from.split(':');
      const [tn] = conn.to.split(':');
      if (fn === fromNodeId && tn === toNodeId) {
        const path = this.connections.get(conn.id);
        if (path) {
          path.classList.add('nc-wire-animated');
          path.setAttribute('stroke', '#3b82f6');
          path.setAttribute('stroke-width', '3');
        }
      }
    }
  }

  private setWireCompleted(fromNodeId: string, toNodeId: string): void {
    for (const conn of this.workflow.connections) {
      const [fn] = conn.from.split(':');
      const [tn] = conn.to.split(':');
      if (fn === fromNodeId && tn === toNodeId) {
        const path = this.connections.get(conn.id);
        if (path) {
          path.classList.remove('nc-wire-animated');
          path.setAttribute('stroke', '#22c55e');
          path.setAttribute('stroke-width', '2');
        }
      }
    }
  }

  private setWireError(fromNodeId: string, toNodeId: string): void {
    for (const conn of this.workflow.connections) {
      const [fn] = conn.from.split(':');
      const [tn] = conn.to.split(':');
      if (fn === fromNodeId && tn === toNodeId) {
        const path = this.connections.get(conn.id);
        if (path) {
          path.classList.remove('nc-wire-animated');
          path.setAttribute('stroke', '#ef4444');
          path.setAttribute('stroke-width', '2');
        }
      }
    }
  }

  private clearAllWireStates(): void {
    for (const conn of this.workflow.connections) {
      const path = this.connections.get(conn.id);
      if (path) {
        path.classList.remove('nc-wire-animated', 'nc-wire-running');
        path.setAttribute('stroke', '#6366f1');
        path.setAttribute('stroke-width', '2');
      }
    }
  }

  private deleteSelected(): void {
    if (this.selectedNodes.size === 0) return;
    for (const id of this.selectedNodes) {
      this.removeNode(id);
    }
    this.selectedNodes.clear();
    this.updatePropertiesPanel();
    this.pushHistory();
    this.updateFooterStats();
  }

  removeNode(id: string): void {
    const el = this.nodes.get(id);
    if (el) el.remove();
    this.nodes.delete(id);

    this.workflow.nodes = this.workflow.nodes.filter(n => n.id !== id);
    const toRemove = this.workflow.connections.filter(c => c.from.startsWith(id + ':') || c.to.startsWith(id + ':'));
    for (const c of toRemove) {
      const p = this.connections.get(c.id);
      if (p) p.remove();
      this.connections.delete(c.id);
    }
    this.workflow.connections = this.workflow.connections.filter(c => !toRemove.includes(c));
    this.workflow.metadata.modified = Date.now();
    this.nodeOutputs.delete(id);
    this.updateMinimap();
    if (this.workflow.nodes.length === 0) {
      const empty = document.getElementById('empty-state');
      if (empty) empty.style.display = 'block';
    }
    this.emit('nodeRemoved', id);
  }

  private copyNode(el: HTMLElement | null): void {
    if (!el) return;
    const id = el.getAttribute('data-id');
    const node = this.workflow.nodes.find(n => n.id === id);
    if (node) {
      this.clipboardNode = JSON.parse(JSON.stringify(node));
      this.showToast('节点已复制', 'success');
    }
  }

  private copyNodeId(el: HTMLElement | null): void {
    if (!el) return;
    const id = el.getAttribute('data-id') || '';
    navigator.clipboard.writeText(id).then(() => this.showToast('ID已复制', 'info'));
  }

  private pasteNode(): void {
    if (!this.clipboardNode || !this.canvasContainer) return;
    const spec = getNodeSpec(this.clipboardNode.type);
    if (!spec) return;

    const x = this.clipboardNode.position.x + 50;
    const y = this.clipboardNode.position.y + 50;
    const node = this.addNode(this.clipboardNode.type, { x, y });

    const data = this.workflow.nodes.find(n => n.id === node.getAttribute('data-id'));
    if (data) Object.assign(data.params, this.clipboardNode.params);

    this.pushHistory();
    this.hideEmptyState();
    this.showToast('节点已粘贴', 'success');
  }

  private disconnectNode(el: HTMLElement | null): void {
    if (!el) return;
    const id = el.getAttribute('data-id');
    if (!id) return;

    const toRemove = this.workflow.connections.filter(c => c.from.startsWith(id + ':') || c.to.startsWith(id + ':'));
    for (const c of toRemove) {
      const p = this.connections.get(c.id);
      if (p) p.remove();
      this.connections.delete(c.id);
    }
    this.workflow.connections = this.workflow.connections.filter(c => !toRemove.includes(c));
    this.updateFooterStats();
    this.showToast(`已断开 ${toRemove.length} 个连接`, 'info');
  }

  private moveSelectedNodes(dx: number, dy: number): void {
    if (this.selectedNodes.size === 0) return;
    for (const id of this.selectedNodes) {
      const node = this.workflow.nodes.find(n => n.id === id);
      const el = this.nodes.get(id);
      if (node && el) {
        node.position.x += dx;
        node.position.y += dy;
        if (this.snapToGrid) {
          node.position.x = Math.round(node.position.x / this.gridSize) * this.gridSize;
          node.position.y = Math.round(node.position.y / this.gridSize) * this.gridSize;
        }
        this.updateNodeStyle(el, node);
      }
    }
    this.updateAllConnections();
    this.pushHistory();
  }

  private alignNodes(direction: 'horizontal' | 'vertical'): void {
    if (this.selectedNodes.size < 2) return;
    const nodes = [...this.selectedNodes].map(id => this.workflow.nodes.find(n => n.id === id)).filter(Boolean) as NodeInstance[];

    if (direction === 'horizontal') {
      const avgY = nodes.reduce((s, n) => s + n.position.y, 0) / nodes.length;
      for (const n of nodes) n.position.y = Math.round(avgY / this.gridSize) * this.gridSize;
    } else {
      const avgX = nodes.reduce((s, n) => s + n.position.x, 0) / nodes.length;
      for (const n of nodes) n.position.x = Math.round(avgX / this.gridSize) * this.gridSize;
    }

    for (const n of nodes) {
      const el = this.nodes.get(n.id);
      if (el) this.updateNodeStyle(el, n);
    }
    this.updateAllConnections();
    this.pushHistory();
    this.showToast('节点已对齐', 'success');
  }

  private autoLayout(): void {
    if (this.workflow.nodes.length === 0) return;

    const nodeWidth = 220;
    const nodeHeight = 120;
    const horizontalSpacing = 80;
    const verticalSpacing = 40;

    const nodeMap = new Map<string, NodeInstance>();
    for (const node of this.workflow.nodes) {
      nodeMap.set(node.id, node);
    }

    const inDegree = new Map<string, number>();
    const outEdges = new Map<string, string[]>();
    for (const node of this.workflow.nodes) {
      inDegree.set(node.id, 0);
      outEdges.set(node.id, []);
    }
    for (const conn of this.workflow.connections) {
      const [from] = conn.from.split(':');
      const [to] = conn.to.split(':');
      outEdges.get(from)?.push(to);
      inDegree.set(to, (inDegree.get(to) || 0) + 1);
    }

    const levels = new Map<string, number>();
    const queue: string[] = [];
    for (const [id, degree] of inDegree) {
      if (degree === 0) {
        levels.set(id, 0);
        queue.push(id);
      }
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      const currentLevel = levels.get(current)!;
      for (const neighbor of outEdges.get(current) || []) {
        const neighborLevel = levels.get(neighbor);
        if (neighborLevel === undefined || neighborLevel < currentLevel + 1) {
          levels.set(neighbor, currentLevel + 1);
          if (!queue.includes(neighbor)) {
            queue.push(neighbor);
          }
        }
      }
    }

    const levelNodes = new Map<number, NodeInstance[]>();
    for (const [id, level] of levels) {
      if (!levelNodes.has(level)) levelNodes.set(level, []);
      const node = nodeMap.get(id);
      if (node) levelNodes.get(level)!.push(node);
    }

    const startX = 100;
    const startY = 100;

    for (const [level, nodes] of levelNodes) {
      const x = startX + level * (nodeWidth + horizontalSpacing);
      nodes.forEach((node, idx) => {
        node.position.x = x;
        node.position.y = startY + idx * (nodeHeight + verticalSpacing);
        if (this.snapToGrid) {
          node.position.x = Math.round(node.position.x / this.gridSize) * this.gridSize;
          node.position.y = Math.round(node.position.y / this.gridSize) * this.gridSize;
        }
      });
    }

    for (const node of this.workflow.nodes) {
      const el = this.nodes.get(node.id);
      if (el) this.updateNodeStyle(el, node);
    }
    this.updateAllConnections();
    this.updateMinimap();
    this.pushHistory();
    this.showToast('已自动布局', 'success');
  }

  private confirmClear(): void {
    if (this.workflow.nodes.length === 0) return;
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10000;';
    modal.innerHTML = `
      <div style="background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:24px;max-width:320px;text-align:center;">
        <div style="font-size:32px;margin-bottom:12px;">⚠</div>
        <div style="color:#fff;font-size:14px;font-weight:500;margin-bottom:8px;">确定要清空画布吗？</div>
        <div style="color:#888;font-size:12px;margin-bottom:20px;">此操作不可撤销</div>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button id="cancel-clear" style="background:#222;border:none;color:#aaa;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">取消</button>
          <button id="confirm-clear" style="background:#ef4444;border:none;color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">确定清空</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#cancel-clear')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#confirm-clear')?.addEventListener('click', () => {
      this.clearCanvas();
      modal.remove();
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  }

  private pushHistory(): void {
    if (!this.isRecordingHistory) return;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({
      nodes: JSON.parse(JSON.stringify(this.workflow.nodes)),
      connections: JSON.parse(JSON.stringify(this.workflow.connections))
    });
    if (this.history.length > this.maxHistorySize) this.history.shift();
    this.historyIndex = this.history.length - 1;
  }

  private undo(): void {
    if (this.historyIndex <= 0) { this.showToast('没有可撤销的', 'info'); return; }
    this.historyIndex--;
    this.restoreHistory();
    this.showToast('已撤销', 'info');
  }

  private redo(): void {
    if (this.historyIndex >= this.history.length - 1) { this.showToast('没有可重做的', 'info'); return; }
    this.historyIndex++;
    this.restoreHistory();
    this.showToast('已重做', 'info');
  }

  private restoreHistory(): void {
    const entry = this.history[this.historyIndex];
    this.isRecordingHistory = false;

    for (const el of this.nodes.values()) el.remove();
    this.nodes.clear();
    for (const p of this.connections.values()) p.remove();
    this.connections.clear();

    this.workflow.nodes = JSON.parse(JSON.stringify(entry.nodes));
    this.workflow.connections = JSON.parse(JSON.stringify(entry.connections));

    for (const node of this.workflow.nodes) {
      const spec = getNodeSpec(node.type);
      if (spec) {
        const el = this.createNodeEl(node, spec);
        this.nodes.set(node.id, el);
        this.canvasContainer!.appendChild(el);
        this.updateNodeStyle(el, node);
      }
    }

    for (const conn of this.workflow.connections) {
      const path = this.createConnectionPath(conn);
      this.connections.set(conn.id, path);
      this.svgLayer!.appendChild(path);
    }

    this.isRecordingHistory = true;
    this.updateFooterStats();
    this.updateMinimap();
    this.updatePropertiesPanel();
    if (this.workflow.nodes.length > 0) this.hideEmptyState();
  }

  private zoom(factor: number): void {
    const rect = this.canvasContainer?.getBoundingClientRect();
    if (!rect) return;

    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - this.offset.x) / this.scale;
    const wy = (cy - this.offset.y) / this.scale;

    this.scale = Math.max(0.1, Math.min(3, this.scale * factor));

    this.offset.x = cx - wx * this.scale;
    this.offset.y = cy - wy * this.scale;

    this.updateAllNodePositions();
    this.updateAllConnections();
    this.updateFooterStats();
  }

  private zoomToFit(): void {
    if (this.workflow.nodes.length === 0) {
      this.scale = 1;
      this.offset = { x: 50, y: 50 };
    } else {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of this.workflow.nodes) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + 200);
        maxY = Math.max(maxY, n.position.y + 80);
      }
      const rect = this.canvasContainer?.getBoundingClientRect();
      if (rect) {
        const sx = (rect.width - 100) / (maxX - minX);
        const sy = (rect.height - 100) / (maxY - minY);
        this.scale = Math.min(sx, sy, 1.5);
        this.offset.x = (rect.width - (maxX + minX) * this.scale) / 2 - minX * this.scale;
        this.offset.y = (rect.height - (maxY + minY) * this.scale) / 2 - minY * this.scale;
      }
    }
    this.updateAllNodePositions();
    this.updateAllConnections();
    this.updateFooterStats();
  }

  private clearCanvas(): void {
    for (const el of this.nodes.values()) el.remove();
    for (const p of this.connections.values()) p.remove();
    this.nodes.clear();
    this.connections.clear();
    this.workflow.nodes = [];
    this.workflow.connections = [];
    this.workflow.metadata.modified = Date.now();
    this.selectedNodes.clear();
    this.nodeOutputs.clear();
    this.pushHistory();
    this.updateFooterStats();
    this.updateMinimap();
    this.updatePropertiesPanel();
    const empty = document.getElementById('empty-state');
    if (empty) empty.style.display = 'block';
  }

  private async saveWorkflow(): Promise<void> {
    this.workflow.metadata.modified = Date.now();
    const key = `novelcraft_wf_${this.workflow.id}`;
    try {
      localStorage.setItem(key, JSON.stringify(this.workflow));
      const status = document.getElementById('save-status');
      if (status) { status.textContent = '已保存 ✓'; setTimeout(() => { if (status) status.textContent = ''; }, 2000); }
      this.showToast('工作流已保存', 'success');
      this.emit('workflowSaved', this.workflow);
    } catch { this.showToast('保存失败', 'error'); }
  }

  private exportWorkflowJson(): void {
    this.workflow.metadata.modified = Date.now();
    const json = JSON.stringify(this.workflow, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.workflow.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    this.showToast('工作流已导出', 'success');
  }

  private importWorkflowJson(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      try {
        const text = await file.text();
        const workflow = JSON.parse(text) as Workflow;

        if (!workflow.id || !workflow.name || !workflow.nodes || !workflow.connections) {
          throw new Error('Invalid workflow format');
        }

        if (this.workflow.nodes.length > 0) {
          this.confirmImportWorkflow(workflow);
        } else {
          this.loadWorkflow(workflow);
          this.showToast('工作流已导入', 'success');
        }
      } catch (err) {
        this.showToast('导入失败：文件格式无效', 'error');
      }
    };
    input.click();
  }

  private confirmImportWorkflow(workflow: Workflow): void {
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10001;';
    modal.innerHTML = `
      <div style="background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:24px;max-width:320px;text-align:center;">
        <div style="font-size:32px;margin-bottom:12px;">📥</div>
        <div style="color:#fff;font-size:14px;font-weight:500;margin-bottom:8px;">导入工作流</div>
        <div style="color:#888;font-size:12px;margin-bottom:20px;">当前画布有内容，导入将清空</div>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button id="cancel-import" style="background:#222;border:none;color:#aaa;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">取消</button>
          <button id="confirm-import" style="background:#6366f1;border:none;color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">确定</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#cancel-import')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#confirm-import')?.addEventListener('click', () => {
      this.clearCanvas();
      this.loadWorkflow(workflow);
      this.showToast('工作流已导入', 'success');
      modal.remove();
    });
  }

  private showLoadDialog(): void {
    const wfs: { id: string; name: string }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('novelcraft_wf_')) {
        try {
          const d = JSON.parse(localStorage.getItem(key) || '{}');
          wfs.push({ id: d.id, name: d.name });
        } catch {}
      }
    }

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;';

    const box = document.createElement('div');
    box.style.cssText = 'background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:24px;min-width:400px;max-width:500px;';
    box.innerHTML = `
      <h3 style="margin:0 0 16px;color:#fff;font-size:16px;font-weight:600;">📂 加载工作流</h3>
      <div id="wf-list" class="nc-scroll" style="max-height:320px;overflow-y:auto;">
        ${wfs.length === 0 ? '<div style="color:#555;text-align:center;padding:32px;">暂无保存的工作流</div>' : ''}
        ${wfs.map((w) => `
          <div class="wf-item" data-id="${w.id}" style="display:flex;align-items:center;justify-content:space-between;padding:12px;border-bottom:1px solid #222;cursor:pointer;">
            <div>
              <div style="color:#ccc;font-size:13px;">${w.name}</div>
              <div style="font-size:10px;color:#555;font-family:monospace;">${w.id.slice(0, 24)}...</div>
            </div>
            <button class="del-btn" data-id="${w.id}" style="background:#222;border:none;color:#666;padding:6px 10px;border-radius:4px;cursor:pointer;font-size:10px;">删除</button>
          </div>
        `).join('')}
      </div>
      <div style="margin-top:16px;text-align:right;">
        <button id="close-load" style="background:#222;border:none;color:#888;padding:8px 16px;border-radius:6px;cursor:pointer;font-size:12px;">关闭</button>
      </div>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });

    box.querySelector('#close-load')?.addEventListener('click', () => overlay.remove());

    box.querySelectorAll('.wf-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).classList.contains('del-btn')) {
          const id = (e.target as HTMLElement).getAttribute('data-id');
          if (id) { localStorage.removeItem(`novelcraft_wf_${id}`); item.remove(); }
          return;
        }
        const id = item.getAttribute('data-id');
        if (id) {
          const data = localStorage.getItem(`novelcraft_wf_${id}`);
          if (data) {
            this.loadWorkflow(JSON.parse(data));
            overlay.remove();
            this.showToast('工作流已加载', 'success');
          }
        }
      });
    });
  }

  private showTemplateDialog(): void {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;';

    const box = document.createElement('div');
    box.style.cssText = 'background:#1a1a1a;border:1px solid #333;border-radius:16px;padding:28px;min-width:520px;max-width:600px;max-height:75vh;overflow:hidden;display:flex;flex-direction:column;';
    box.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;">
        <h3 style="margin:0;color:#fff;font-size:18px;font-weight:600;">📋 从模板创建</h3>
        <button id="close-templates" style="background:transparent;border:none;color:#666;cursor:pointer;font-size:24px;line-height:1;">×</button>
      </div>
      <div id="template-list" class="nc-scroll" style="flex:1;overflow-y:auto;margin:-8px -8px 0;">
      </div>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const templateList = box.querySelector('#template-list') as HTMLElement;
    const templatesByCategory = getTemplatesByCategory();

    for (const [category, templates] of Object.entries(templatesByCategory)) {
      const catDiv = document.createElement('div');
      catDiv.style.cssText = 'margin-bottom:16px;';
      catDiv.innerHTML = `<div style="font-size:11px;font-weight:600;color:#6366f1;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;">${category}</div>`;

      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:10px;';

      for (const t of templates) {
        const card = document.createElement('div');
        card.style.cssText = `
          background:#222;
          border:1px solid #333;
          border-radius:10px;
          padding:14px;
          cursor:pointer;
          transition:all 0.2s;
        `;
        card.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
            <span style="font-size:24px;">${t.icon}</span>
            <div>
              <div style="color:#fff;font-size:13px;font-weight:500;">${t.name}</div>
              <div style="color:#666;font-size:10px;">${t.workflow.nodes.length} 个节点</div>
            </div>
          </div>
          <div style="color:#888;font-size:11px;line-height:1.5;">${t.description}</div>
        `;
        card.addEventListener('mouseenter', () => {
          card.style.borderColor = '#6366f1';
          card.style.background = '#2a2a2a';
        });
        card.addEventListener('mouseleave', () => {
          card.style.borderColor = '#333';
          card.style.background = '#222';
        });
        card.addEventListener('click', () => {
          this.applyTemplate(t);
          overlay.remove();
        });
        grid.appendChild(card);
      }

      catDiv.appendChild(grid);
      templateList.appendChild(catDiv);
    }

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    box.querySelector('#close-templates')?.addEventListener('click', () => overlay.remove());
  }

  private applyTemplate(template: WorkflowTemplate): void {
    if (this.workflow.nodes.length > 0) {
      this.confirmClearTemplate(template);
      return;
    }
    this.loadTemplateWorkflow(template);
  }

  private confirmClearTemplate(template: WorkflowTemplate): void {
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;z-index:10001;';
    modal.innerHTML = `
      <div style="background:#1a1a1a;border:1px solid #333;border-radius:12px;padding:24px;max-width:320px;text-align:center;">
        <div style="font-size:32px;margin-bottom:12px;">⚠</div>
        <div style="color:#fff;font-size:14px;font-weight:500;margin-bottom:8px;">当前画布有内容</div>
        <div style="color:#888;font-size:12px;margin-bottom:20px;">加载模板将清空当前工作流</div>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button id="cancel-template" style="background:#222;border:none;color:#aaa;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">取消</button>
          <button id="confirm-template" style="background:#ef4444;border:none;color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:12px;">确定</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#cancel-template')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#confirm-template')?.addEventListener('click', () => {
      this.clearCanvas();
      this.loadTemplateWorkflow(template);
      modal.remove();
    });
  }

  private loadTemplateWorkflow(template: WorkflowTemplate): void {
    const workflow: Workflow = {
      id: `wf-${Date.now()}`,
      name: template.workflow.name,
      version: '2.0',
      nodes: template.workflow.nodes.map(n => ({
        ...n,
        id: `${n.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      })),
      connections: template.workflow.connections.map(c => ({
        ...c,
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      })),
      metadata: {
        created: Date.now(),
        modified: Date.now(),
        author: template.name
      }
    };

    this.loadWorkflow(workflow);
    this.zoomToFit();
    this.showToast(`已加载模板: ${template.name}`, 'success');
  }

  private loadWorkflow(workflow: Workflow): void {
    for (const el of this.nodes.values()) el.remove();
    for (const p of this.connections.values()) p.remove();
    this.nodes.clear();
    this.connections.clear();
    this.nodeOutputs.clear();

    this.workflow = workflow;
    this.selectedNodes.clear();

    for (const node of workflow.nodes) {
      const spec = getNodeSpec(node.type);
      if (spec) {
        const el = this.createNodeEl(node, spec);
        this.nodes.set(node.id, el);
        this.canvasContainer!.appendChild(el);
        this.updateNodeStyle(el, node);
      }
    }

    for (const conn of workflow.connections) {
      const path = this.createConnectionPath(conn);
      this.connections.set(conn.id, path);
      this.svgLayer!.appendChild(path);
    }

    this.pushHistory();
    this.updateFooterStats();
    this.updateMinimap();
    this.updatePropertiesPanel();
    if (this.workflow.nodes.length > 0) this.hideEmptyState();

    const nameInput = document.getElementById('wf-name') as HTMLInputElement;
    if (nameInput) nameInput.value = workflow.name;
  }

  private showExecutionProgress(): void {
    if (this.executionProgressPanel) this.executionProgressPanel.remove();

    this.executionStartTime = Date.now();
    this.executionProgressPanel = document.createElement('div');
    this.executionProgressPanel.style.cssText = `
      position:absolute;
      top:60px;
      left:50%;
      transform:translateX(-50%);
      background:#1a1a1a;
      border:1px solid #333;
      border-radius:12px;
      padding:16px 24px;
      z-index:1000;
      min-width:320px;
      box-shadow:0 8px 32px rgba(0,0,0,0.5);
    `;
    this.executionProgressPanel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:20px;height:20px;border:2px solid #3b82f6;border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
          <span style="color:#fff;font-size:13px;font-weight:500;">执行中</span>
        </div>
        <span id="exec-time" style="color:#888;font-size:11px;">0.0s</span>
      </div>
      <div id="exec-progress-bar" style="height:4px;background:#333;border-radius:2px;overflow:hidden;margin-bottom:12px;">
        <div style="height:100%;width:0%;background:linear-gradient(90deg,#3b82f6,#6366f1);transition:width 0.3s;"></div>
      </div>
      <div style="display:flex;gap:16px;font-size:11px;">
        <div><span style="color:#22c55e;">●</span> <span id="exec-completed" style="color:#888;">0</span> 完成</div>
        <div><span style="color:#3b82f6;">●</span> <span id="exec-running" style="color:#888;">0</span> 运行</div>
        <div><span style="color:#555;">●</span> <span id="exec-pending" style="color:#888;">${this.workflow.nodes.length}</span> 等待</div>
      </div>
      <div style="margin-top:10px;padding-top:10px;border-top:1px solid #333;">
        <div style="font-size:10px;color:#555;margin-bottom:4px;">当前节点</div>
        <div id="exec-current" style="font-size:12px;color:#aaa;">-</div>
      </div>
    `;
    this.canvasContainer?.appendChild(this.executionProgressPanel);

    if (!document.querySelector('#exec-spinner-style')) {
      const style = document.createElement('style');
      style.id = 'exec-spinner-style';
      style.textContent = '@keyframes spin { to { transform: rotate(360deg); } }';
      document.head.appendChild(style);
    }

    this.updateExecutionProgressTimer();
  }

  private updateExecutionProgressTimer(): void {
    if (!this.executionProgressPanel || !this.executing) return;

    const elapsed = ((Date.now() - this.executionStartTime) / 1000).toFixed(1);
    const timeEl = this.executionProgressPanel.querySelector('#exec-time');
    if (timeEl) timeEl.textContent = `${elapsed}s`;

    const completed = this.workflow.nodes.filter(n => n.state === 'completed').length;
    const running = this.workflow.nodes.filter(n => n.state === 'running').length;
    const pending = this.workflow.nodes.filter(n => n.state === 'idle' || n.state === 'pending').length;
    const total = this.workflow.nodes.length;
    const progress = total > 0 ? (completed / total) * 100 : 0;

    const barEl = this.executionProgressPanel.querySelector('#exec-progress-bar > div') as HTMLElement;
    if (barEl) barEl.style.width = `${progress}%`;

    const compEl = this.executionProgressPanel.querySelector('#exec-completed');
    const runEl = this.executionProgressPanel.querySelector('#exec-running');
    const pendEl = this.executionProgressPanel.querySelector('#exec-pending');
    if (compEl) compEl.textContent = String(completed);
    if (runEl) runEl.textContent = String(running);
    if (pendEl) pendEl.textContent = String(pending);

    const runningNode = this.workflow.nodes.find(n => n.state === 'running');
    const currentEl = this.executionProgressPanel.querySelector('#exec-current');
    if (currentEl) {
      if (runningNode) {
        const spec = getNodeSpec(runningNode.type);
        currentEl.textContent = spec?.name || runningNode.type;
      } else if (completed === total) {
        currentEl.textContent = '全部完成';
      } else {
        currentEl.textContent = '等待中...';
      }
    }

    setTimeout(() => this.updateExecutionProgressTimer(), 200);
  }

  private hideExecutionProgress(): void {
    if (this.executionProgressPanel) {
      this.executionProgressPanel.remove();
      this.executionProgressPanel = null;
    }
  }

  private async executeWorkflow(): Promise<void> {
    if (this.executing) return;

    let hasUnconfiguredResource = false;
    for (const [_, config] of this.apiConfigs) {
      if (!config.configured) {
        hasUnconfiguredResource = true;
        break;
      }
    }
    if (hasUnconfiguredResource) {
      this.showToast('请先配置 API 资源！', 'error');
      return;
    }

    this.executing = true;

    const runBtn = document.getElementById('btn-run') as HTMLButtonElement;
    const stopBtn = document.getElementById('btn-stop') as HTMLButtonElement;
    if (runBtn) runBtn.style.display = 'none';
    if (stopBtn) stopBtn.style.display = 'inline-flex';

    if (!this.visualExecutor) {
      this.visualExecutor = new VisualWorkflowExecutor();
    }

    this.visualExecutor.loadWorkflow(this.workflow);
    this.nodeOutputs.clear();
    this.setAllNodesStatus('idle');
    this.clearAllWireStates();
    this.showExecutionProgress();

    const nodeStartTimes = new Map<string, number>();

    try {
      await this.visualExecutor.execute({
        maxConcurrency: 4,
        onNodeStart: (nodeId) => {
          this.setNodeStatus(nodeId, 'running');
          nodeStartTimes.set(nodeId, Date.now());
          for (const conn of this.workflow.connections) {
            if (conn.from.startsWith(nodeId + ':')) {
              const [tn] = conn.to.split(':');
              this.animateWire(nodeId, tn);
            }
          }
        },
        onNodeComplete: (nodeId, _nodeType, outputs) => {
          this.setNodeStatus(nodeId, 'completed');
          this.nodeOutputs.set(nodeId, outputs || {});
          for (const conn of this.workflow.connections) {
            if (conn.from.startsWith(nodeId + ':')) {
              const [tn] = conn.to.split(':');
              this.setWireCompleted(nodeId, tn);
            }
          }
          if (this.selectedNodes.has(nodeId)) this.updatePropertiesPanel();
        },
        onNodeError: (nodeId) => {
          this.setNodeStatus(nodeId, 'error');
          for (const conn of this.workflow.connections) {
            if (conn.from.startsWith(nodeId + ':') || conn.to.startsWith(nodeId + ':')) {
              const [fn] = conn.from.split(':');
              const [tn] = conn.to.split(':');
              if (fn === nodeId) this.setWireError(fn, tn);
              if (tn === nodeId) this.setWireError(fn, tn);
            }
          }
        },
        onComplete: (result) => {
          this.clearAllWireStates();
          if (result.success) {
            this.showToast(`执行完成 (${result.completedNodes}/${result.totalNodes})`, 'success');
          } else {
            this.showToast(`完成，${result.errors.length} 个错误`, 'error');
          }
        }
      });
    } catch (e) {
      this.showToast('执行失败', 'error');
    } finally {
      this.executing = false;
      if (runBtn) runBtn.style.display = 'inline-flex';
      if (stopBtn) stopBtn.style.display = 'none';
      this.hideExecutionProgress();
    }
  }

  private stopExecution(): void {
    this.visualExecutor?.abort();
    this.showToast('已停止执行', 'info');
    this.clearAllWireStates();
    this.hideExecutionProgress();
  }

  private setNodeStatus(nodeId: string, status: NodeStatus): void {
    const node = this.workflow.nodes.find(n => n.id === nodeId);
    if (node) {
      node.state = status;
      const el = this.nodes.get(nodeId);
      if (el) {
        const header = el.querySelector('div:first-child') as HTMLElement;
        if (header) header.style.background = STATUS_COLORS[status];
      }
    }
  }

  private setAllNodesStatus(status: NodeStatus): void {
    for (const node of this.workflow.nodes) {
      this.setNodeStatus(node.id, status);
    }
  }

  getWorkflow(): Workflow {
    return {
      ...this.workflow,
      nodes: this.workflow.nodes.map(n => ({ ...n })),
      connections: [...this.workflow.connections]
    };
  }

  setWorkflow(workflow: Workflow): void {
    this.loadWorkflow(workflow);
  }

  destroy(): void {
    if (this.autoSaveInterval) clearInterval(this.autoSaveInterval);
    this.selectionBox?.remove();
    this.nodePicker?.remove();
    this.contextMenu?.remove();
    this.executionProgressPanel?.remove();
    this.helpModal?.remove();
    this.toastContainer?.remove();
    this.container.innerHTML = '';
  }
}

export function createWorkflowEditor(container: HTMLElement, options?: Partial<WorkflowEditorOptions>): WorkflowEditor {
  return new WorkflowEditor({ container, ...options });
}
