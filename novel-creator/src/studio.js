    // ║  模块 33：专业工作室面板                                           ║
    // ║  StudioPanel — 六形态 / 要素 / 角色卡 / 资源 / 画布 / 工作流 / 状态机 / 体检 ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module StudioPanel
     * 不替代旧版主面板，而是在它之上提供一层“规格与质量”控制台：
     *   - 六形态：逐形态初始属性、质量档位、发布门禁、当前章节审计
     *   - 要素：六形态构成要素对齐矩阵与补齐清单
     *   - 角色卡：chara_card_v2 兼容卡、自定义函数、接口契约
     *   - 资源：统一供应商目录、部署优先级、并发/冷却、连通性探测
     *   - 画布：Galgame 画布入口与专业工具说明
     *   - 工作流：串行 / 并行 / map-reduce / 复用模板的 DAG 规范校验
     *   - 状态机：脱离酒馆的轻量流程机与可视化控制
     *   - 体检：配置/API/存储/门禁的一屏诊断
     */

    const STUDIO_RESOURCE_KEY = 'novel_creator_resource_overrides_v1';

    class StudioPanel {
        constructor() {
            this.root = null;
            this.host = null;
            this.embedded = false;
            this.tab = 'formats';
            this.format = 'text';
            this.chapterNum = '';
            this.profiles = FormatSystem.loadProfiles();
            this.audit = null;
            this.gate = null;
            this.overrides = this._loadOverrides();
            this.deployments = [];
            this.router = null;
            this.probeResults = {};
            this.routeResult = '';

            // 要素对齐
            this.elementForm = 'text';
            this.elementReports = null;
            this.elementMatrix = null;

            // 角色卡
            this.cards = (typeof CharacterCards !== 'undefined') ? CharacterCards.loadCards() : [];
            this.cardDraft = this.cards.length > 0 ? CharacterCards.normalizeCard(this.cards[0]) : CharacterCards.defaultCard('新角色');
            this.cardFunctionTest = null;

            // 工作流规范
            this.workflowText = JSON.stringify((typeof WorkflowSpec !== 'undefined') ? WorkflowSpec.EXAMPLE_SPEC : {}, null, 2);
            this.workflowValidation = null;
            this.workflowPlan = null;
            this.workflowReplay = null;
            this.workflowRunner = null;
            this.workflowRun = null;
            this.workflowRunning = false;

            // 互动试玩
            this.playVars = {};
            this.playGame = null;
            this.playAnalysis = null;
            this.playSimulation = null;
            this.playState = null;
            this.playTrail = [];

            // 成书导出
            this.exportOptions = { title: '', author: '', includeToc: true, embedImages: true };
            this.exportWarnings = [];

            // 形态内容质量
            this.contentQuality = null;

            // 视频生成
            this.videoGen = null;
            this.videoGenerating = false;

            // 语音生成
            this.voiceGen = null;
            this.voiceGenerating = false;

            // 状态机
            this.machine = (typeof StateMachine !== 'undefined')
                ? StateMachine.interpret(StateMachine.buildNovelMachine())
                : null;
            this.machineEvents = [];
            this.machineRunner = null;
            this.machineAuto = false;
            if (this.machine) {
                this.machine.subscribe((snapshot, meta) => {
                    this.machineEvents.push(`[${snapshot.value}] ${meta && meta.event ? meta.event.type : '状态'} · ${snapshot.status}`);
                    if (this.machineEvents.length > 60) this.machineEvents.shift();
                    if ((this.root || this.host) && this.tab === 'machine') this._render();
                });
            }
            // 真实章节执行的状态变化也刷新状态机页
            if (typeof ExecutionControl !== 'undefined' && ExecutionControl.setListener) {
                ExecutionControl.setListener(() => {
                    if ((this.root || this.host) && this.tab === 'machine') this._render();
                });
            }

            this.toast = '';
            this._toastTimer = null;
            this._bound = false;
            this._boundHost = null;
            this._rebuildDeployments();

            // 键盘：Esc 关闭面板（输入焦点时不劫持）
            this._onGlobalKeyDown = (event) => {
                if (event.key !== 'Escape') return;
                if (event.target && /INPUT|TEXTAREA|SELECT/.test(event.target.tagName || '')) return;
                if (this.root && document.body.contains(this.root)) this.close();
            };
            if (typeof window !== 'undefined') window.addEventListener('keydown', this._onGlobalKeyDown);
        }

        // ==================== 生命周期 ====================

        /**
         * 嵌入主面板：把工作室内容挂到已有面板的视图容器里，
         * 复用主面板的头部/标签/底部，不再单独弹一个覆盖层。
         */
        mount(host, tab) {
            if (!host) return this;
            this.host = host;
            this.embedded = true;
            this.profiles = FormatSystem.loadProfiles();
            this._rebuildDeployments();
            if (tab) this.tab = tab;
            if (!WORKFLOW_STATE.activeFormat) WORKFLOW_STATE.activeFormat = this.format;

            if (!host.querySelector('.nc-studio--embedded')) {
                host.innerHTML = `
                    <div class="nc-studio nc-studio--embedded">
                        <div class="nc-studio-body" id="nc-studio-body"></div>
                        <div class="nc-studio-foot">
                            <span class="nc-studio-toast" id="nc-studio-toast"></span>
                            <span class="nc-studio-foot-hint">设置只存本机 localStorage，不写入项目文件</span>
                        </div>
                    </div>
                `;
            }
            if (this._boundHost !== host) {
                host.addEventListener('click', (event) => this._onClick(event));
                host.addEventListener('input', (event) => this._onInput(event));
                host.addEventListener('change', (event) => this._onChange(event));
                this._boundHost = host;
            }
            this._render();
            return this;
        }

        unmount() {
            if (this.host) this.host.innerHTML = '';
            this.host = null;
            this._boundHost = null;
            this.embedded = false;
            return this;
        }

        open() {
            this.embedded = false;
            this.host = null;
            if (this.root && document.body.contains(this.root)) {
                this._render();
                return this;
            }
            this.profiles = FormatSystem.loadProfiles();
            this._rebuildDeployments();
            if (!WORKFLOW_STATE.activeFormat) WORKFLOW_STATE.activeFormat = this.format;
            const overlay = document.createElement('div');
            overlay.id = 'nc-studio-overlay';
            overlay.className = 'nc-overlay nc-font nc-studio-overlay';
            overlay.innerHTML = `
                <div class="nc-studio" role="dialog" aria-label="专业工作室">
                    <header class="nc-studio-head">
                        <div class="nc-studio-title">
                            <span class="nc-studio-mark">🧪</span>
                            <div>
                                <div class="nc-studio-title-main">专业工作室</div>
                                <div class="nc-studio-title-sub">六形态 · 要素 · 角色卡 · 资源 · 画布 · 演出 · 互动 · 导出 · 工作流 · 状态机 · 体检</div>
                            </div>
                        </div>
                        <nav class="nc-studio-tabs">
                            ${this._tabButton('formats', '六形态')}
                            ${this._tabButton('elements', '形态要素')}
                            ${this._tabButton('cards', '角色卡')}
                            ${this._tabButton('resources', '资源与路由')}
                            ${this._tabButton('canvas', '画布')}
                            ${this._tabButton('runtime', '演出预演')}
                            ${this._tabButton('play', '互动试玩')}
                            ${this._tabButton('export', '成书导出')}
                            ${this._tabButton('workflow', '工作流')}
                            ${this._tabButton('machine', '状态机')}
                            ${this._tabButton('health', '体检')}
                        </nav>
                        <button class="nc-studio-close" data-action="close" title="关闭">✕</button>
                    </header>
                    <div class="nc-studio-body" id="nc-studio-body"></div>
                    <footer class="nc-studio-foot">
                        <span class="nc-studio-toast" id="nc-studio-toast"></span>
                        <span class="nc-studio-foot-hint">设置只存本机 localStorage，不写入项目文件</span>
                    </footer>
                </div>
            `;
            document.body.appendChild(overlay);
            this.root = overlay;
            if (!this._bound) {
                overlay.addEventListener('click', (event) => this._onClick(event));
                overlay.addEventListener('input', (event) => this._onInput(event));
                overlay.addEventListener('change', (event) => this._onChange(event));
                overlay.addEventListener('keydown', (event) => {
                    if (event.key === 'Escape') this.close();
                });
                this._bound = true;
            }
            this._render();
            return this;
        }

        close() {
            if (this.embedded) {
                if (typeof UI !== 'undefined' && UI.switchView) UI.switchView('workbench');
                return;
            }
            if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
            this.root = null;
            if (this._toastTimer) clearTimeout(this._toastTimer);
        }

        // ==================== 渲染骨架 ====================

        _tabButton(id, label) {
            return `<button class="nc-studio-tab ${this.tab === id ? 'active' : ''}" data-action="tab" data-tab="${id}">${label}</button>`;
        }

        _render() {
            const scope = this.host || this.root;
            if (!scope) return;
            const body = scope.querySelector('#nc-studio-body') || scope;
            if (!body) return;
            const scrollPosition = body.scrollTop;
            if (this.tab === 'formats') body.innerHTML = this._renderFormats();
            else if (this.tab === 'elements') body.innerHTML = this._renderElements();
            else if (this.tab === 'cards') body.innerHTML = this._renderCards();
            else if (this.tab === 'resources') body.innerHTML = this._renderResources();
            else if (this.tab === 'canvas') body.innerHTML = this._renderCanvas();
            else if (this.tab === 'runtime') body.innerHTML = this._renderRuntime();
            else if (this.tab === 'play') body.innerHTML = this._renderPlay();
            else if (this.tab === 'export') body.innerHTML = this._renderExport();
            else if (this.tab === 'workflow') body.innerHTML = this._renderWorkflow();
            else if (this.tab === 'machine') body.innerHTML = this._renderMachine();
            else body.innerHTML = this._renderHealth();
            if (this.root) {
                const tabs = this.root.querySelectorAll('.nc-studio-tab');
                for (const tab of tabs) {
                    tab.classList.toggle('active', tab.getAttribute('data-tab') === this.tab);
                }
            }
            const toast = scope.querySelector('#nc-studio-toast');
            if (toast) toast.textContent = this.toast;
            body.scrollTop = scrollPosition;
        }

        _notify(message, tone) {
            this.toast = message;
            const scope = this.host || this.root;
            const toast = scope ? scope.querySelector('#nc-studio-toast') : null;
            if (toast) {
                toast.textContent = message;
                toast.className = `nc-studio-toast nc-studio-toast--${tone || 'ok'}`;
            }
            if (this._toastTimer) clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => {
                if (scope) {
                    const el = scope.querySelector('#nc-studio-toast');
                    if (el) el.textContent = '';
                }
            }, 5000);
        }

        _downloadFile(content, filename, type) {
            const blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            link.click();
            URL.revokeObjectURL(url);
        }

        // ==================== 六形态 ====================

        _profile() {
            return this.profiles[this.format];
        }

        _renderFormats() {
            const profile = this._profile();
            const spec = FormatSystem.FORMAT_PROFILE_SPECS[this.format];
            const chapters = this._chapters();
            const audit = this.audit ? this.audit[this.format] : null;
            const gateItem = this.gate ? this.gate.items.find((item) => item.format === this.format) : null;

            const chips = FormatSystem.FORMAT_IDS.map((id) => {
                const item = this.profiles[id];
                const report = this.audit ? this.audit[id] : null;
                const badge = report ? `<span class="nc-studio-mini nc-studio-mini--${report.grade === 'A' ? 'ok' : report.grade === 'D' ? 'bad' : 'warn'}">${report.score}</span>` : '';
                return `<button class="nc-studio-chip ${id === this.format ? 'active' : ''}" data-action="format" data-format="${id}">
                    <span class="nc-studio-chip-icon">${FormatSystem.FORMAT_ICONS[id]}</span>
                    <span class="nc-studio-chip-label">${FormatSystem.FORMAT_LABELS[id]}</span>
                    ${badge}
                </button>`;
            }).join('');

            const qualityButtons = FormatSystem.QUALITY_LEVELS.map((quality) =>
                `<button class="nc-studio-quality ${profile.quality === quality ? 'active' : ''}" data-action="quality" data-quality="${quality}">${FormatSystem.QUALITY_LABELS[quality]}</button>`
            ).join('');

            const groups = spec.groups.map((group) => `
                <div class="nc-studio-card">
                    <div class="nc-studio-card-title">${group.title}</div>
                    <div class="nc-studio-fields">
                        ${group.fields.map((field) => this._fieldHTML(field, profile.values[field.key])).join('')}
                    </div>
                </div>
            `).join('');

            const gateStatuses = FormatSystem.GATE_STATUSES.map((status) => {
                const checked = profile.gate.allowedStatuses.includes(status);
                return `<label class="nc-studio-check"><input type="checkbox" data-gate-status="${status}" ${checked ? 'checked' : ''}> ${FormatSystem.AUDIT_STATUS_LABELS[status]}</label>`;
            }).join('');

            const chapterOptions = chapters.map((chapter) =>
                `<option value="${chapter.num}" ${String(this.chapterNum) === String(chapter.num) ? 'selected' : ''}>第 ${chapter.num} 章 · ${this._esc(chapter.title || '')}</option>`
            ).join('');

            const mediaPreview = (typeof FormatMediaBridge !== 'undefined')
                ? FormatMediaBridge.preview(this.profiles)[this.format]
                : null;
            const mediaHTML = !mediaPreview
                ? '<div class="nc-studio-hint">生成参数桥未加载</div>'
                : ['image', 'video', 'audio'].map((kind) => {
                    const item = mediaPreview[kind];
                    return `<div class="nc-studio-hint"><b>${kind === 'image' ? '图像' : kind === 'video' ? '视频' : '音频'}</b>：${this._esc(FormatMediaBridge.describeChanges(item))}</div>`;
                }).join('') + (mediaPreview.image.promptSuffix
                    ? `<div class="nc-studio-hint">提示词后缀：${this._esc(mediaPreview.image.promptSuffix)}</div>` : '');

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">形态 <span class="nc-studio-hint">选中后用于下一次生成</span></div>
                            <div class="nc-studio-chips">${chips}</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">质量档位 <span class="nc-studio-hint">切换会同步一整套初始属性</span></div>
                            <div class="nc-studio-quality-row">${qualityButtons}</div>
                            <div class="nc-studio-meta">${FormatSystem.describeProfile(profile)}</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">通用规格</div>
                            <div class="nc-studio-fields">
                                <label class="nc-studio-field">
                                    <span>精细度 <b>${profile.detail}</b></span>
                                    <input type="range" min="0" max="100" step="1" value="${profile.detail}" data-profile="detail">
                                </label>
                                <label class="nc-studio-field nc-studio-field--inline">
                                    <span>画布</span>
                                    <input type="number" min="320" max="7680" value="${profile.width}" data-profile="width"> ×
                                    <input type="number" min="240" max="4320" value="${profile.height}" data-profile="height">
                                </label>
                                <label class="nc-studio-field">
                                    <span>发布最低分 <b>${profile.gate.minScore}</b></span>
                                    <input type="range" min="0" max="100" step="1" value="${profile.gate.minScore}" data-gate="minScore">
                                </label>
                                <div class="nc-studio-field">
                                    <span>允许状态</span>
                                    <div class="nc-studio-check-row">${gateStatuses}</div>
                                </div>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">审计</div>
                            <div class="nc-studio-row">
                                <select class="nc-studio-select" data-chapter>
                                    <option value="">全部章节（${chapters.length}）</option>
                                    ${chapterOptions}
                                </select>
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="audit">运行审计</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="preview-prompt">预览注入提示词</button>
                            </div>
                            ${this._renderAudit(audit, gateItem)}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        ${groups}
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">生成参数映射 <span class="nc-studio-hint">${mediaPreview && mediaPreview.image.applied ? '已启用覆盖' : '沿用旧版 API 配置'}</span></div>
                            <p class="nc-studio-p">本形态的画布、精细度、质量、渲染倍率会折算成图像/视频/音频 API 参数。需在「生成参数」组打开「应用到生成参数」才会覆盖；关闭时旧版流程完全不受影响。</p>
                            ${mediaHTML}
                            <div class="nc-studio-row" style="margin-top:10px">
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="media-preview">刷新预览</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">保存</div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="save">保存为默认</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="reset-profiles">恢复出厂</button>
                                <span class="nc-studio-hint">新章节保存时会带上当前规格快照</span>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }

        _fieldHTML(field, value) {
            const label = `<span>${this._esc(field.label)}${field.unit ? ` <i>${this._esc(field.unit)}</i>` : ''}</span>`;
            if (field.type === 'toggle') {
                return `<label class="nc-studio-field nc-studio-field--toggle">${label}
                    <input type="checkbox" data-field="${field.key}" ${value ? 'checked' : ''}>
                </label>`;
            }
            if (field.type === 'select') {
                const options = (field.options || []).map((option) =>
                    `<option value="${this._esc(option.value)}" ${String(value) === String(option.value) ? 'selected' : ''}>${this._esc(option.label)}</option>`
                ).join('');
                return `<label class="nc-studio-field">${label}<select data-field="${field.key}">${options}</select></label>`;
            }
            const min = field.min === undefined ? '' : `min="${field.min}"`;
            const max = field.max === undefined ? '' : `max="${field.max}"`;
            const step = field.step === undefined ? '' : `step="${field.step}"`;
            const display = typeof value === 'number' ? Number(value.toFixed(4)) : value;
            return `<label class="nc-studio-field">${label}
                <div class="nc-studio-range">
                    <input type="range" ${min} ${max} ${step} value="${display}" data-field="${field.key}" data-field-type="range">
                    <output>${display}</output>
                </div>
                ${field.hint ? `<small class="nc-studio-hint">${this._esc(field.hint)}</small>` : ''}
            </label>`;
        }

        _renderAudit(audit, gateItem) {
            if (!audit) {
                return `<div class="nc-studio-empty">还没有审计结果。先运行一次，看看这一形态离“能发布”差多少。</div>`;
            }
            const bars = audit.dimensions.map((dimension) => `
                <div class="nc-studio-dim">
                    <div class="nc-studio-dim-head"><span>${this._esc(dimension.label)}</span><b>${dimension.score}</b></div>
                    <div class="nc-studio-bar"><i style="width:${dimension.score}%"></i></div>
                    <div class="nc-studio-dim-detail">${this._esc(dimension.detail)}</div>
                </div>
            `).join('');
            const findings = audit.findings.length === 0
                ? '<div class="nc-studio-ok">没有发现突出问题</div>'
                : audit.findings.map((finding) => `
                    <div class="nc-studio-finding nc-studio-finding--${finding.severity}">
                        <b>${finding.severity === 'error' ? '失败' : finding.severity === 'warn' ? '警告' : '提示'}</b>
                        <span>${this._esc(finding.message)}</span>
                        ${finding.hint ? `<small>${this._esc(finding.hint)}</small>` : ''}
                    </div>
                `).join('');
            const gate = gateItem
                ? `<div class="nc-studio-gate ${gateItem.passed ? 'pass' : 'blocked'}">
                        ${gateItem.passed ? '✓ 已通过发布门禁' : `✕ 门禁未通过 · ${gateItem.threshold}`}
                        ${gateItem.passed ? '' : `<div class="nc-studio-hint">${gateItem.reasons.slice(0, 4).map((reason) => this._esc(reason.repair)).join('<br>')}</div>`}
                    </div>`
                : '';
            const plan = gateItem ? FormatSystem.buildFormatRepairPlan(audit, gateItem) : null;
            const planHTML = plan ? `
                <div class="nc-studio-card" style="margin-top:10px">
                    <div class="nc-studio-card-title">编排式补齐 <span class="nc-studio-hint">${this._esc(plan.summary)}</span></div>
                    ${plan.stages.length === 0
                        ? '<div class="nc-studio-ok">已通过门禁，无需补齐。</div>'
                        : plan.stages.map(stage => `
                            <div class="nc-studio-repair-stage">
                                <div class="nc-studio-repair-stage-head">
                                    <b>${this._esc(stage.label)}</b>
                                    <span class="nc-studio-badge">${stage.mode === 'parallel' ? '并行 ∥' : '串行'}</span>
                                    <span class="nc-studio-hint">${stage.tasks.length} 项</span>
                                </div>
                                ${stage.tasks.map(task => `
                                    <div class="nc-studio-repair-task nc-studio-repair-task--p${task.priority}">
                                        <span class="nc-studio-badge nc-studio-badge--${task.priority === 1 ? 'bad' : task.priority === 2 ? 'warn' : ''}">P${task.priority}</span>
                                        <div style="flex:1">
                                            <b>${this._esc(task.title)}</b>
                                            <div class="nc-studio-hint">${this._esc(task.action)}</div>
                                            <div class="nc-studio-hint">验收：${this._esc(task.acceptance)}</div>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        `).join('')}
                </div>
            ` : '';
            return `
                <div class="nc-studio-score">
                    <div class="nc-studio-score-num">${audit.score}</div>
                    <div>
                        <div class="nc-studio-score-grade">${audit.grade} · ${FormatSystem.GRADE_LABELS[audit.grade]}</div>
                        <div class="nc-studio-hint">${FormatSystem.AUDIT_STATUS_LABELS[audit.status]} · ${audit.checks.filter((check) => check.status === 'pass').length}/${audit.checks.length} 项通过</div>
                    </div>
                </div>
                ${gate}
                <div class="nc-studio-dims">${bars}</div>
                <div class="nc-studio-findings">${findings}</div>
                ${planHTML}
            `;
        }

        // ==================== 形态要素 ====================

        _currentGraph() {
            const chapters = this._chapters();
            return FormatSystem.chaptersToGraph(chapters, { title: '旧版章节投影' });
        }

        _runElementAlignment() {
            const graph = this._currentGraph();
            const profiles = this.profiles;
            this.elementReports = {};
            for (const id of FormElements.ORDER) {
                this.elementReports[id] = FormElements.evaluate(id, graph, [], profiles[id]);
            }
            this.elementMatrix = FormElements.alignmentMatrix(graph, [], profiles);
            this._notify('六形态要素已重新对齐', 'ok');
        }

        _renderElements() {
            if (!this.elementMatrix) {
                const graph = this._currentGraph();
                this.elementReports = {};
                for (const id of FormElements.ORDER) {
                    this.elementReports[id] = FormElements.evaluate(id, graph, [], this.profiles[id]);
                }
                this.elementMatrix = FormElements.alignmentMatrix(graph, [], this.profiles);
            }
            const chips = FormElements.ORDER.map(id => `
                <button class="nc-studio-chip ${id === this.elementForm ? 'active' : ''}" data-action="element-form" data-format="${id}">
                    <span class="nc-studio-chip-icon">${FormElements.ICONS[id] || ''}</span>
                    <span class="nc-studio-chip-label">${this._esc(FormElements.LABELS[id] || id)}</span>
                    <span class="nc-studio-mini nc-studio-mini--${this.elementMatrix.find(item => item.form === id).ready ? 'ok' : 'warn'}">${this.elementMatrix.find(item => item.form === id).score}</span>
                </button>
            `).join('');

            const matrixRows = this.elementMatrix.map(row => `
                <tr>
                    <td>${row.icon} ${this._esc(row.label)}</td>
                    <td><span class="nc-studio-badge nc-studio-badge--${row.ready ? 'ok' : 'bad'}">${row.ready ? '要素齐备' : row.status}</span></td>
                    <td>${row.score}</td>
                    <td>${row.missing.length ? this._esc(row.missing.join('、')) : '—'}</td>
                    <td>${row.optional}</td>
                </tr>
            `).join('');

            const report = this.elementReports[this.elementForm];
            const elements = report.elements.map(item => {
                const tone = item.status === 'pass' ? 'ok' : item.status === 'warn' ? 'warn' : item.status === 'skip' ? '' : 'bad';
                return `<div class="nc-studio-check-item nc-studio-check-item--${item.status === 'pass' ? 'pass' : item.status === 'warn' ? 'warn' : 'fail'}">
                    <span class="nc-studio-check-dot"></span>
                    <div style="flex:1">
                        <div><b>${this._esc(item.label)}</b> <span class="nc-studio-badge nc-studio-badge--${tone}">${item.kind === 'required' ? '必备' : '加分'}</span></div>
                        <div class="nc-studio-hint">${this._esc(item.detail)}</div>
                        ${item.status !== 'pass' && item.repair ? `<div class="nc-studio-hint">→ ${this._esc(item.repair)}</div>` : ''}
                    </div>
                </div>`;
            }).join('');

            const plan = FormElements.repairPlan(this.elementMatrix.map(row => this.elementReports[row.form]), 12);
            const planHTML = plan.length === 0
                ? '<div class="nc-studio-ok">必备要素全部齐备。</div>'
                : `<ol class="nc-studio-repairs">${plan.map(step => `<li><b>${this._esc(step.formName)} · ${this._esc(step.label)}</b><span>${this._esc(step.repair)}</span></li>`).join('')}</ol>`;

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">跨形态对齐矩阵 <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="align-elements">重新对齐</button></div>
                            <div class="nc-studio-table-wrap"><table class="nc-studio-table">
                                <thead><tr><th>形态</th><th>状态</th><th>要素分</th><th>缺少的必备要素</th><th>加分项</th></tr></thead>
                                <tbody>${matrixRows}</tbody>
                            </table></div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">优先补齐</div>
                            ${planHTML}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">形态选择</div>
                            <div class="nc-studio-chips">${chips}</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">${this._esc(report.label)} · 要素清单 <span class="nc-studio-hint">${report.score} 分 · ${report.ready ? '齐备' : '待补齐'}</span></div>
                            <div class="nc-studio-checks">${elements}</div>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 角色卡 ====================

        _applyCardFnEdit(el) {
            const card = CharacterCards.normalizeCard(this.cardDraft);
            const index = Number(el.getAttribute('data-card-fn'));
            const field = el.getAttribute('data-fn-field');
            const fn = card.nc_profile.functions[index];
            if (!fn) return;
            if (field === 'enabled' || field === 'once') fn[field] = Boolean(el.checked);
            else if (field === 'priority') fn.priority = Number(el.value);
            else if (field === 'payload') {
                const key = { injectPrompt: 'text', setVariable: 'name', callTool: 'tool', emitEvent: 'event' }[fn.action] || 'text';
                fn.payload = Object.assign({}, fn.payload, { [key]: el.value });
            } else fn[field] = el.value;
            this.cardDraft = card;
            this.cardFunctionTest = null;
        }

        _testCardFunctions() {
            if (typeof CharacterCards === 'undefined') return;
            const card = CharacterCards.normalizeCard(this.cardDraft);
            const initial = CharacterCards.toGameState([card]).variables;
            const results = {};
            for (const trigger of CharacterCards.TRIGGERS) {
                const context = {
                    variables: Object.assign({}, initial),
                    events: [],
                    toolCalls: [],
                    executed: [],
                    trace: [],
                    errors: [],
                };
                CharacterCards.applyFunction(card, trigger.value, context);
                results[trigger.value] = {
                    prompt: context.prompt,
                    variables: context.variables,
                    events: context.events,
                    toolCalls: context.toolCalls,
                    trace: context.trace,
                    errors: context.errors,
                };
            }
            this.cardFunctionTest = results;
            this._render();
            const errors = Object.values(results).reduce((sum, item) => sum + item.errors.length, 0);
            this._notify(errors > 0 ? `试运行完成，${errors} 条错误` : '函数试运行完成', errors > 0 ? 'warn' : 'ok');
        }

        _renderCards() {
            if (typeof CharacterCards === 'undefined') {
                return '<div class="nc-studio-empty">角色卡模块未加载</div>';
            }
            const card = CharacterCards.normalizeCard(this.cardDraft);
            const cards = this.cards.map((item, index) => `
                <button class="nc-studio-chip ${item.name === card.name ? 'active' : ''}" data-action="card-select" data-index="${index}">
                    <span class="nc-studio-chip-icon">👤</span><span class="nc-studio-chip-label">${this._esc(item.name)}</span>
                </button>
            `).join('');

            const roleOptions = CharacterCards.ROLE_OPTIONS.map(option =>
                `<option value="${option.value}" ${card.nc_profile.role === option.value ? 'selected' : ''}>${this._esc(option.label)}</option>`
            ).join('');
            const agentKeys = (CONFIG.AGENTS && typeof CONFIG.AGENTS === 'object') ? Object.keys(CONFIG.AGENTS) : [];
            const agentOptions = agentKeys.map(key => `<option value="${this._esc(key)}">${this._esc(key)}</option>`).join('');

            const fnRows = card.nc_profile.functions.map((fn, index) => `
                <tr>
                    <td><input class="nc-studio-input nc-studio-num" value="${this._esc(fn.id)}" data-card-fn="${index}" data-fn-field="id"></td>
                    <td><select class="nc-studio-select" data-card-fn="${index}" data-fn-field="trigger">${CharacterCards.TRIGGERS.map(item => `<option value="${item.value}" ${fn.trigger === item.value ? 'selected' : ''}>${this._esc(item.label)}</option>`).join('')}</select></td>
                    <td><select class="nc-studio-select" data-card-fn="${index}" data-fn-field="action">${CharacterCards.ACTIONS.map(item => `<option value="${item.value}" ${fn.action === item.value ? 'selected' : ''}>${this._esc(item.label)}</option>`).join('')}</select></td>
                    <td><input class="nc-studio-input" value="${this._esc(fn.payload.text || fn.payload.name || fn.payload.tool || fn.payload.event || '')}" data-card-fn="${index}" data-fn-field="payload"></td>
                    <td><input class="nc-studio-input" value="${this._esc(fn.when)}" placeholder="hp > 10" data-card-fn="${index}" data-fn-field="when"></td>
                    <td><input class="nc-studio-input nc-studio-num" type="number" min="0" max="100" value="${fn.priority}" data-card-fn="${index}" data-fn-field="priority"></td>
                    <td><input type="checkbox" data-card-fn="${index}" data-fn-field="once" ${fn.once ? 'checked' : ''}></td>
                    <td><input type="checkbox" data-card-fn="${index}" data-fn-field="enabled" ${fn.enabled ? 'checked' : ''}></td>
                    <td><button class="nc-btn nc-btn-xs nc-btn-danger" data-action="card-remove-fn" data-index="${index}">✕</button></td>
                </tr>
            `).join('');

            const validation = CharacterCards.validateCard(card);
            const validationHTML = validation.ok
                ? `<div class="nc-studio-ok">✓ 规范校验通过${validation.warnings.length ? ` · ${validation.warnings.length} 条提醒：${this._esc(validation.warnings[0])}` : ''}</div>`
                : `<div class="nc-studio-finding nc-studio-finding--error"><b>失败</b><span>${this._esc(validation.errors.join('；'))}</span></div>`;

            const context = CharacterCards.buildCardContext(card, { maxChars: 600 });

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">角色卡列表 <span class="nc-studio-hint">chara_card_v2 · ${this.cards.length} 张</span></div>
                            <div class="nc-studio-chips">${cards || '<span class="nc-studio-hint">还没有保存的角色卡</span>'}</div>
                            <div class="nc-studio-row" style="margin-top:8px">
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="card-new">➕ 新建</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="card-save">💾 保存当前</button>
                                <button class="nc-btn nc-btn-xs nc-btn-danger" data-action="card-delete">🗑 删除</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">基础设定</div>
                            <div class="nc-studio-fields">
                                <label class="nc-studio-field"><span>名称</span><input value="${this._esc(card.name)}" data-card="name"></label>
                                <label class="nc-studio-field"><span>描述</span><textarea rows="3" data-card="description">${this._esc(card.description)}</textarea></label>
                                <label class="nc-studio-field"><span>性格</span><textarea rows="2" data-card="personality">${this._esc(card.personality)}</textarea></label>
                                <label class="nc-studio-field"><span>场景</span><textarea rows="2" data-card="scenario">${this._esc(card.scenario)}</textarea></label>
                                <label class="nc-studio-field"><span>首次台词</span><input value="${this._esc(card.first_mes)}" data-card="first_mes"></label>
                                <label class="nc-studio-field"><span>系统约束</span><textarea rows="2" data-card="system_prompt">${this._esc(card.system_prompt)}</textarea></label>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">自定义档案</div>
                            <div class="nc-studio-fields">
                                <label class="nc-studio-field"><span>职能</span><select data-card-profile="role">${roleOptions}</select></label>
                                <label class="nc-studio-field"><span>外貌</span><input value="${this._esc(card.nc_profile.appearance)}" data-card-profile="appearance"></label>
                                <label class="nc-studio-field"><span>语音模型</span><input value="${this._esc(card.nc_profile.voice.model)}" data-card-voice="model" placeholder="gpt-4o-mini-tts / cosyvoice"></label>
                                <label class="nc-studio-field"><span>插画风格</span><input value="${this._esc(card.nc_profile.visual.artStyle)}" data-card-visual="artStyle"></label>
                                <label class="nc-studio-field"><span>绑定 Agent</span><select data-card-bind><option value="">— 不绑定 —</option>${agentOptions}</select></label>
                            </div>
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">自定义函数 <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="card-add-fn">➕ 添加函数</button></div>
                            <div class="nc-studio-table-wrap"><table class="nc-studio-table">
                                <thead><tr><th>ID</th><th>触发器</th><th>动作</th><th>载荷值</th><th>条件</th><th>优先级</th><th>一次性</th><th>启用</th><th></th></tr></thead>
                                <tbody>${fnRows || '<tr><td colspan="9" class="nc-studio-empty">还没有函数；可以注入提示词、写变量、发事件、调工具</td></tr>'}</tbody>
                            </table></div>
                            <div class="nc-studio-hint" style="margin-top:8px">接口契约：${this._esc(CharacterCards.INTERFACE.version)} · ${CharacterCards.INTERFACE.methods.map(method => this._esc(method.name)).join(' / ')}</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">规范校验</div>
                            ${validationHTML}
                            <div class="nc-studio-row" style="margin-top:8px">
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="card-validate">重新校验</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="card-export">导出 JSON</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="card-import">导入 JSON</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">函数试运行 <span class="nc-studio-hint">条件 / 插值 / 事件 / 工具调用</span></div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="card-test-fn">▶ 试运行全部触发器</button>
                            </div>
                            ${this.cardFunctionTest
                                ? `<pre class="nc-studio-pre">${this._esc(JSON.stringify(this.cardFunctionTest, null, 2))}</pre>`
                                : '<div class="nc-studio-hint" style="margin-top:8px">用角色卡初始变量跑一遍五个触发器，查看提示词、变量变化、事件与工具调用。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">注入上下文预览</div>
                            <pre class="nc-studio-pre">${this._esc(context.snippet)}${context.functions.length ? `\n\n函数：${context.functions.map(fn => `${fn.trigger}/${fn.action}${fn.when ? ` · ${fn.when}` : ''}`).join('、')}` : ''}</pre>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 演出预演 ====================

        _runRuntimePreview() {
            if (typeof RuntimeStages === 'undefined') {
                this._notify('运行时舞台模块未加载', 'bad');
                return;
            }
            const graph = this._currentGraph();
            const galPlan = RuntimeStages.buildGalgameStagePlan(graph, []);
            this.runtimeGal = galPlan.scenes.map(scene => ({
                scene,
                timeline: RuntimeStages.buildGalgameTimeline(scene),
            }));
            const seconds = FormatSystem.profileNumber(this.profiles.video, 'secondsPerShot', 8);
            const shots = RuntimeStages.buildShots(graph, { secondsPerShot: seconds });
            const maxChars = FormatSystem.profileNumber(this.profiles.video, 'subtitleMaxChars', 36);
            this.runtimeVideo = {
                shots,
                cues: RuntimeStages.buildSubtitleCues(shots, { maxChars }),
            };
            this._notify(`预演已生成：${this.runtimeGal.length} 个 Galgame 场景 / ${shots.length} 个镜头`, 'ok');
        }

        _exportGodotProject() {
            if (typeof GodotExport === 'undefined' || typeof BookExport === 'undefined') {
                this._notify('Godot 导出模块未加载', 'bad');
                return;
            }
            if (!this.playGame) this._buildPlayGame();
            if (!this.playGame) return;
            const profile = (this.profiles.game && this.profiles.game.values) || {};
            const result = GodotExport.exportGodot(this.playGame, {
                title: this.playGame.title || '互动小说',
                profile,
            });
            const entries = Object.entries(result.files).map(([name, data]) => ({ name, data }));
            this._downloadFile(
                new Blob([BookExport.zipStore(entries)], { type: 'application/zip' }),
                'novel-creator-godot.zip',
                'application/zip'
            );
            this._notify(`Godot 项目已导出：${result.sceneCount} 场景 · ${result.choiceCount} 选项`, 'ok');
        }

        _exportGalgameHtml() {
            if (typeof StageExport === 'undefined' || !this.runtimeGal) {
                this._notify('请先生成预演', 'warn');
                return;
            }
            const plan = {
                scenes: this.runtimeGal.map(item => item.scene),
                cgGallery: [],
                endings: [],
                warnings: [],
            };
            const timelines = this.runtimeGal.map(item => ({
                sceneId: item.scene.sceneId,
                entries: item.timeline.entries,
            }));
            const profile = (this.profiles.galgame && this.profiles.galgame.values) || {};
            const html = StageExport.galgameHtml(plan, timelines, {
                graph: this._currentGraph(),
                profile,
                title: '画廊演出 · 独立播放器',
                id: `galgame-${WORKFLOW_STATE.currentChapter || 1}`,
            });
            this._downloadFile(html, 'novel-creator-galgame.html', 'text/html;charset=utf-8');
            this._notify(`Galgame 播放器已导出：${timelines.length} 场景`, 'ok');
        }

        _registerGenerated(entries) {
            if (typeof AssetRegistry === 'undefined' || !Array.isArray(entries)) return 0;
            const chapter = WORKFLOW_STATE.currentChapter || Number(this.chapterNum) || 1;
            const clean = entries
                .filter(item => item && item.savedId && !String(item.savedId).startsWith('data:'))
                .map(item => Object.assign({ chapter }, item));
            return AssetRegistry.linkMany(clean);
        }

        async _generateVoices() {
            if (typeof AudioGenerator === 'undefined' || !this.runtimeGal || this.voiceGenerating) {
                this._notify('请先生成预演，或已有语音任务在运行', 'warn');
                return;
            }
            const config = AudioGenerator.findConfig(CONFIG.apiConfigs);
            if (!config) {
                this._notify('没有找到 type=audio 的 TTS 配置，请使用 MiniMax Speech 或 OpenAI 兼容服务', 'bad');
                return;
            }
            const voices = AudioGenerator.cardsToVoices(this.cards);
            const lines = [];
            for (const item of this.runtimeGal) {
                for (const entry of item.timeline.entries) {
                    lines.push({
                        index: lines.length,
                        sceneId: item.scene.sceneId,
                        speaker: entry.speaker || '旁白',
                        text: entry.text || '',
                    });
                }
            }
            if (lines.length === 0) {
                this._notify('没有可配音的台词', 'warn');
                return;
            }
            this.voiceGenerating = true;
            this.voiceGen = { done: 0, total: lines.length, results: [] };
            this._render();
            try {
                const summary = await AudioGenerator.generateLines(lines, {
                    config,
                    voices,
                    concurrency: 2,
                    onEvent: () => {
                        if ((this.root || this.host) && this.tab === 'runtime') this._render();
                    },
                });
                this.voiceGen = summary;
                const linked = this._registerGenerated((summary.results || [])
                    .filter(item => item.status === 'done')
                    .map(item => ({
                        id: item.savedId,
                        kind: 'audio',
                        role: 'voice',
                        sceneId: item.sceneId,
                        label: `${item.speaker}：${String(item.text).slice(0, 24)}`,
                        prompt: item.text,
                    })));
                this._notify(
                    `语音生成完成：${summary.done}/${summary.total} 句成功 · 已登记 ${linked} 项`,
                    summary.done === summary.total ? 'ok' : 'warn'
                );
            } catch (error) {
                this.voiceGen = { done: 0, total: lines.length, results: [] };
                this._notify(`语音生成失败：${error.message}`, 'bad');
            } finally {
                this.voiceGenerating = false;
                this._render();
            }
        }

        async _generateVideoShots() {
            if (typeof VideoGenerator === 'undefined' || !this.runtimeVideo || this.videoGenerating) {
                this._notify('请先生成预演，或已有生成任务在运行', 'warn');
                return;
            }
            const config = VideoGenerator.findConfig(CONFIG.apiConfigs);
            if (!config) {
                this._notify('没有找到 type=video 的 API 配置，请先在配置里添加视频供应商', 'bad');
                return;
            }
            const profile = JSON.parse(JSON.stringify(this.profiles.video));
            profile.values.applyToGeneration = true;
            const params = (typeof FormatMediaBridge !== 'undefined')
                ? FormatMediaBridge.resolve('video', profile, 'video', {}).params
                : { width: profile.width, height: profile.height, fps: 30, duration: 8 };
            const shots = this.runtimeVideo.shots.map((shot, index) => Object.assign({}, shot, {
                index: Number.isFinite(Number(shot.index)) ? Number(shot.index) : index,
                prompt: shot.text || shot.title || `镜头 ${index + 1}`,
            }));
            this.videoGenerating = true;
            this.videoGen = { results: [], summary: null };
            this._render();
            try {
                const summary = await VideoGenerator.generateShots(shots, {
                    config,
                    params,
                    concurrency: 1,
                    onEvent: () => {
                        if ((this.root || this.host) && this.tab === 'runtime') this._render();
                    },
                });
                this.videoGen.summary = summary;
                const linked = this._registerGenerated((summary.results || [])
                    .filter(item => item.status === 'done')
                    .map(item => {
                        const shot = shots.find(entry => Number(entry.index) === item.index) || {};
                        return {
                            id: item.savedId,
                            kind: 'video',
                            role: 'clip',
                            sceneId: item.sceneId,
                            label: item.title || shot.title || `镜头 ${item.index + 1}`,
                            prompt: shot.prompt || item.title || '',
                        };
                    }));
                this._notify(
                    `视频生成完成：${summary.done}/${summary.total} 镜成功 · 已登记 ${linked} 项`,
                    summary.done === summary.total ? 'ok' : 'warn'
                );
            } catch (error) {
                this.videoGen.summary = { done: 0, total: shots.length, failed: shots.length, results: [] };
                this._notify(`视频生成失败：${error.message}`, 'bad');
            } finally {
                this.videoGenerating = false;
                this._render();
            }
        }

        _exportVideoPackage() {
            if (typeof StageExport === 'undefined' || typeof BookExport === 'undefined' || !this.runtimeVideo) {
                this._notify('请先生成预演', 'warn');
                return;
            }
            const profile = (this.profiles.video && this.profiles.video.values) || {};
            const pack = StageExport.videoPackage(this.runtimeVideo.shots, this.runtimeVideo.cues, {
                fps: profile.fps || 30,
                title: '视频分镜交付包',
            });
            const entries = Object.entries(pack.files).map(([name, data]) => ({ name, data }));
            const blob = new Blob([BookExport.zipStore(entries)], { type: 'application/zip' });
            this._downloadFile(blob, 'novel-creator-video-package.zip', 'application/zip');
            this._notify(`视频交付包已导出：${pack.manifest.shots.length} 镜 · ${pack.files.length} 项文件`, 'ok');
        }

        _renderRuntime() {
            if (typeof RuntimeStages === 'undefined') return '<div class="nc-studio-empty">运行时舞台模块未加载</div>';
            if (!this.runtimeGal) {
                return `<div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">演出预演</div>
                            <p class="nc-studio-p">把当前章节按 Galgame 舞台与视频分镜展开成可检查的逐句/逐镜数据。预览与导出共用同一份结果，不会出现“预演一套、导出另一套”。</p>
                            <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="runtime-preview">生成预演</button>
                        </div>
                    </div>
                </div>`;
            }
            const galRows = this.runtimeGal.map((item, index) => `
                <div class="nc-studio-repair-task">
                    <span class="nc-studio-badge">场景 ${index + 1}</span>
                    <div style="flex:1">
                        <b>${this._esc(item.scene.title || item.scene.sceneId)}</b>
                        <div class="nc-studio-hint">${item.timeline.entries.length} 句 · 背景 ${item.scene.background ? '✓' : '✗'} · CG ${item.scene.cg ? '✓' : '✗'} · 立绘 ${item.scene.figures.length} · BGM ${item.scene.bgm ? '✓' : '✗'}</div>
                        ${item.timeline.entries.slice(0, 3).map(entry => `<div class="nc-studio-hint">· ${this._esc(entry.speaker)}：${this._esc(entry.text.slice(0, 30))}${entry.voice ? ' 🔊' : ''}</div>`).join('')}
                        ${item.timeline.warnings.length ? `<div class="nc-studio-hint">⚠ ${this._esc(item.timeline.warnings[0])}</div>` : ''}
                    </div>
                </div>
            `).join('');
            const videoRows = this.runtimeVideo.shots.map((shot, index) => {
                const cues = this.runtimeVideo.cues.filter(cue => cue.shotIndex === shot.index);
                return `<div class="nc-studio-repair-task">
                    <span class="nc-studio-badge">镜 ${index + 1}</span>
                    <div style="flex:1">
                        <b>${this._esc(shot.title || shot.sceneId)}</b>
                        <div class="nc-studio-hint">${RuntimeStages.SHOT_SIZE_LABELS[shot.size]} · ${RuntimeStages.CAMERA_MOVE_LABELS[shot.move]} · ${RuntimeStages.SHOT_TRANSITION_LABELS[shot.transition]} · ${shot.duration}s</div>
                        <div class="nc-studio-hint">${cues.length} 条字幕 · ${cues.map(cue => this._esc(cue.lines.join(' / '))).slice(0, 2).join(' ｜ ')}</div>
                    </div>
                </div>`;
            }).join('');
            const srt = RuntimeStages.srtOf(this.runtimeVideo.cues);
            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">Galgame 逐句时间线 <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="runtime-preview">重新生成</button></div>
                            ${galRows || '<div class="nc-studio-empty">没有场景</div>'}
                            <div class="nc-studio-row" style="margin-top:8px">
                                <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="runtime-export-galgame">导出独立 HTML 播放器</button>
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="runtime-generate-voice">为台词生成语音</button>
                            </div>
                            ${this.voiceGen ? `
                                <div class="nc-studio-hint" style="margin-top:8px">语音进度：${this.voiceGen.done}/${this.voiceGen.total} 句${this.voiceGenerating ? '（进行中）' : ''}</div>
                                ${this.voiceGen.results.slice(0, 6).map(item => `<div class="nc-studio-hint">${this._esc(item.speaker)}：${item.status === 'done' ? this._esc(item.savedId) : this._esc(item.error || item.status)}</div>`).join('')}
                            ` : ''}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">视频逐镜调度与字幕</div>
                            ${videoRows || '<div class="nc-studio-empty">没有镜头</div>'}
                            <div class="nc-studio-row" style="margin-top:8px">
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="runtime-export-srt">导出 SRT 字幕</button>
                                <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="runtime-export-video">导出视频交付包 ZIP</button>
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="runtime-generate-video">按镜头生成视频</button>
                            </div>
                            ${this.videoGen ? `
                                <div class="nc-studio-hint" style="margin-top:8px">生成进度：${this.videoGen.summary ? `${this.videoGen.summary.done}/${this.videoGen.summary.total} 镜成功` : (this.videoGenerating ? '进行中…' : '未开始')}</div>
                                ${this.videoGen.results.slice(0, 8).map(item => `<div class="nc-studio-hint">镜 ${item.index + 1}：${item.status === 'done' ? `已保存 ${this._esc(item.savedId)}` : this._esc(item.error || '失败')}</div>`).join('')}
                            ` : ''}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">SRT 预览</div>
                            <pre class="nc-studio-pre">${this._esc(srt.slice(0, 1200) || '（无字幕）')}</pre>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 互动试玩 ====================

        _parsePlayVars(text) {
            const vars = {};
            for (const raw of String(text || '').split(/\r?\n/)) {
                const line = raw.trim();
                if (!line) continue;
                const match = /^([^=:：]+)\s*[=:：]\s*(.*)$/.exec(line);
                if (!match) continue;
                const key = match[1].trim();
                if (!key) continue;
                const value = match[2].trim();
                if (value === 'true' || value === 'false') vars[key] = value === 'true';
                else if (value !== '' && Number.isFinite(Number(value))) vars[key] = Number(value);
                else vars[key] = value.replace(/^["'「]|["'」]$/g, '');
            }
            return vars;
        }

        _playVarsText() {
            const entries = Object.entries(this.playVars || {});
            if (entries.length === 0) return '';
            return entries.map(([key, value]) => `${key}=${value}`).join('\n');
        }

        _buildPlayGame() {
            if (typeof GameRuntime === 'undefined') return null;
            const graph = this._currentGraph();
            const game = GameRuntime.buildGameGraph(graph, {
                title: `互动试玩 · 第 ${this.chapterNum || '1'} 章`,
                variables: this.playVars,
            });
            this.playGame = game;
            this.playAnalysis = GameRuntime.analyze(game);
            this.playSimulation = null;
            this.playState = GameRuntime.initialState(game);
            this.playTrail = [];
            return game;
        }

        _renderPlay() {
            if (typeof GameRuntime === 'undefined') return '<div class="nc-studio-empty">互动运行时模块未加载</div>';
            const game = this.playGame;
            const analysis = this.playAnalysis;
            const sim = this.playSimulation;
            const state = this.playState;
            const scene = game && state ? game.scenes.find((item) => item.id === state.sceneId) : null;
            const choices = game && state ? GameRuntime.availableChoices(game, state) : [];
            const summary = analysis
                ? `${analysis.sceneCount} 场景 · ${analysis.totalChoices} 选项 · ${analysis.endings.length} 结局 · ${analysis.conditionalChoices} 个条件选项`
                : '尚未解析当前章节';

            const analysisRows = analysis ? [
                { label: '不可达场景', items: analysis.unreachable, tone: 'bad' },
                { label: '死路场景', items: analysis.deadEnds, tone: 'bad' },
                { label: '断链选项', items: analysis.dangling.map((item) => `${item.sceneId}→${item.target || '?'}`), tone: 'bad' },
                { label: '回环', items: analysis.loops.map((item) => `${item.to} 回到 ${item.from}`), tone: 'warn' },
            ].map((row) => `
                <div class="nc-studio-gate-row">
                    <span>${this._esc(row.label)}</span>
                    <span class="nc-studio-badge nc-studio-badge--${row.items.length === 0 ? 'ok' : row.tone}">${row.items.length === 0 ? '通过' : row.items.length}</span>
                    <span class="nc-studio-hint">${this._esc(row.items.slice(0, 6).join('、'))}</span>
                </div>
            `).join('') : '';

            const simHTML = sim ? `
                <div class="nc-studio-card">
                    <div class="nc-studio-card-title">路径模拟 · ${sim.luck === 'lucky' ? '顺利（检定取最大）' : sim.luck === 'unlucky' ? '不顺（检定取最小）' : '固定种子'}${sim.truncated ? ' · 已截断' : ''}</div>
                    <div class="nc-studio-hint">可达结局 ${sim.endingsFound.length}/${(game.endings || []).length}：${this._esc(sim.endingsFound.join('、') || '—')} ｜ 探索节点 ${sim.visitedNodes}</div>
                    ${sim.endingsMissing.length ? `<div class="nc-studio-finding nc-studio-finding--warn"><b>缺失</b><span>${this._esc(sim.endingsMissing.join('、'))} 在当前条件下走不到</span></div>` : ''}
                    ${sim.paths.slice(0, 8).map((path, index) => `<div class="nc-studio-hint">路径 ${index + 1}：${this._esc(path.join(' → '))}</div>`).join('') || '<div class="nc-studio-hint">没有可走通的路径</div>'}
                </div>
            ` : '';

            const playHTML = !game ? '' : `
                <div class="nc-studio-card">
                    <div class="nc-studio-card-title">逐句试玩 ${scene ? `· ${this._esc(scene.title)}` : ''} <span class="nc-studio-hint">第 ${state ? state.steps : 0} 步</span></div>
                    ${!scene
                        ? '<div class="nc-studio-empty">没有可试玩的场景，请先检查章节结构与选项目标</div>'
                        : `
                            ${scene.prose.map((line) => `<p class="nc-studio-p">${this._esc(line)}</p>`).join('') || '<div class="nc-studio-hint">（本场景没有正文）</div>'}
                            ${state.endingLabel ? `<div class="nc-studio-ok">已到达结局：${this._esc(state.endingLabel)}</div>` : ''}
                            <div class="nc-studio-col" style="gap:8px;margin-top:10px">
                                ${choices.map((item, index) => `
                                    <button class="nc-btn nc-btn-sm ${item.enabled ? 'nc-btn-secondary' : ''}" data-action="play-choose" data-index="${index}" ${item.enabled ? '' : 'disabled'}>
                                        ${this._esc(item.choice.text)}
                                        ${item.choice.conditionRaw ? `<span class="nc-studio-hint"> [${this._esc(item.choice.conditionRaw)}]</span>` : ''}
                                        ${item.choice.ending ? `<span class="nc-studio-badge">结局</span>` : ''}
                                    </button>
                                `).join('') || '<div class="nc-studio-hint">本场景没有可选项</div>'}
                            </div>
                            <div class="nc-studio-row" style="margin-top:10px">
                                ${this.playTrail.length > 0 ? '<button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="play-back">回退一步</button>' : ''}
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="play-restart">重新开始</button>
                            </div>
                            <div class="nc-studio-hint">变量：${this._esc(Object.entries(state.vars).map(([key, value]) => `${key}=${value}`).join(' · ') || '—')} ｜ 物品：${this._esc(state.inventory.join('、') || '—')}</div>
                        `}
                </div>
            `;

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">互动小说 / 游戏运行时 <span class="nc-studio-hint">${this._esc(summary)}</span></div>
                            <p class="nc-studio-p">把当前章节解析成可运行的选项图：支持选项条件、变量增减、物品、骰子检定、结局与回环。预览、试玩与导出共用同一份数据。</p>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="play-parse">解析当前章节</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="play-simulate" data-luck="lucky">试运行 · 顺利</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="play-simulate" data-luck="unlucky">试运行 · 不顺</button>
                            </div>
                            <label class="nc-studio-field" style="margin-top:12px">
                                <span>初始变量（每行 key=value）</span>
                                <textarea class="nc-studio-input" id="nc-play-vars" rows="5" spellcheck="false" placeholder="勇气=1&#10;好感=0">${this._esc(this._playVarsText())}</textarea>
                            </label>
                            <div class="nc-studio-hint">写法：<code>[set 勇气 += 1]</code> · <code>[give 钥匙]</code> · <code>[if 勇气 >= 2 && has("钥匙")]</code> · <code>d20 >= 12</code> · <code>-> end:雨停</code></div>
                        </div>
                        ${analysis ? `
                            <div class="nc-studio-card">
                                <div class="nc-studio-card-title">结构检查</div>
                                ${analysisRows}
                                ${game.warnings.length ? `<div class="nc-studio-finding nc-studio-finding--warn"><b>提醒</b><span>${this._esc(game.warnings.slice(0, 3).join('；'))}</span></div>` : ''}
                            </div>
                        ` : ''}
                        ${simHTML}
                    </div>
                    <div class="nc-studio-col">
                        ${playHTML || '<div class="nc-studio-card"><div class="nc-studio-empty">解析后可以在这里逐句试玩</div></div>'}
                        ${game ? `
                            <div class="nc-studio-card">
                                <div class="nc-studio-card-title">导出</div>
                                <div class="nc-studio-row">
                                    <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="play-export-html">独立 HTML（离线可玩）</button>
                                    <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="play-export-json">游戏图 JSON</button>
                                    <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="play-export-godot">Godot 4 项目 ZIP</button>
                                </div>
                                <div class="nc-studio-hint">独立 HTML 内置存档位、回退与变量面板；Godot 包是可直接用 Godot 4 打开的场景骨架（条件与效果已编译成 GDScript）。</div>
                            </div>
                        ` : ''}
                    </div>
                </div>
            `;
        }

        // ==================== 成书导出 ====================

        async _exportBook(kind) {
            if (typeof BookExport === 'undefined') {
                this._notify('成书导出模块未加载', 'bad');
                return;
            }
            const chapters = this._chapters();
            if (chapters.length === 0) {
                this._notify('没有章节可导出', 'warn');
                return;
            }
            const profile = (this.profiles.illustrated && this.profiles.illustrated.values) || {};
            const title = (this.exportOptions.title || '').trim() || '未命名作品';
            const options = {
                title,
                author: (this.exportOptions.author || '').trim(),
                includeToc: this.exportOptions.includeToc !== false,
                fontSize: profile.fontSize,
                lineHeight: profile.lineHeight,
                pageWidth: profile.pageWidth,
                paragraphIndent: profile.paragraphIndent,
                fontFamily: profile.fontFamily,
                align: profile.align,
            };
            const base = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'novel';
            try {
                if (kind === 'txt') {
                    this._downloadFile(BookExport.toText(chapters, options), `${base}.txt`, 'text/plain;charset=utf-8');
                    this._notify(`TXT 已导出：${chapters.length} 章`, 'ok');
                    return;
                }
                if (kind === 'md') {
                    this._downloadFile(BookExport.toMarkdown(chapters, options), `${base}.md`, 'text/markdown;charset=utf-8');
                    this._notify(`Markdown 已导出：${chapters.length} 章`, 'ok');
                    return;
                }
                if (kind === 'html') {
                    this._downloadFile(BookExport.toHtml(chapters, options), `${base}.html`, 'text/html;charset=utf-8');
                    this._notify('独立 HTML 已导出', 'ok');
                    return;
                }
                if (kind === 'epub') {
                    this._notify('正在打包 EPUB…', 'ok');
                    let images = {};
                    let warnings = [];
                    if (this.exportOptions.embedImages !== false) {
                        const resolved = await BookExport.resolveImages(chapters, {});
                        images = resolved.images;
                        warnings = resolved.warnings;
                    }
                    const result = BookExport.toEpub(chapters, Object.assign({}, options, { images }));
                    if (!result.bytes || result.bytes.length === 0) {
                        this._notify('EPUB 打包失败：没有内容', 'bad');
                        return;
                    }
                    this._downloadFile(new Blob([result.bytes], { type: 'application/epub+zip' }), `${base}.epub`, 'application/epub+zip');
                    this.exportWarnings = warnings.concat(result.warnings);
                    this._render();
                    this._notify(
                        this.exportWarnings.length > 0 ? `EPUB 已导出（${this.exportWarnings.length} 条提醒）` : 'EPUB 已导出',
                        this.exportWarnings.length > 0 ? 'warn' : 'ok'
                    );
                }
            } catch (error) {
                this._notify(`导出失败：${error.message}`, 'bad');
            }
        }

        _renderExport() {
            if (typeof BookExport === 'undefined') return '<div class="nc-studio-empty">成书导出模块未加载</div>';
            const chapters = this._chapters();
            const summary = BookExport.summarize(chapters, { title: this.exportOptions.title });
            const profile = (this.profiles.illustrated && this.profiles.illustrated.values) || {};
            const warnings = this.exportWarnings || [];
            const stat = (label, value) => `<div class="nc-studio-stat"><b>${this._esc(value)}</b><span>${this._esc(label)}</span></div>`;
            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">成书导出 <span class="nc-studio-hint">${this._esc(summary.chapters)} 章 · ${this._esc(summary.chars)} 字</span></div>
                            <p class="nc-studio-p">把当前作品导出成可直接交付的成品。EPUB 会按标准目录结构打包，支持封面与内嵌图片，主流阅读器可直接打开。</p>
                            <div class="nc-studio-row" style="gap:10px;flex-wrap:wrap">
                                ${stat('章节', summary.chapters)}
                                ${stat('字数', summary.chars)}
                                ${stat('HTML 章节', summary.htmlChapters)}
                                ${stat('图片', summary.images)}
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">书籍信息</div>
                            <label class="nc-studio-field"><span>书名</span><input class="nc-studio-input" data-export="title" value="${this._esc(this.exportOptions.title)}" placeholder="未命名作品"></label>
                            <label class="nc-studio-field"><span>作者</span><input class="nc-studio-input" data-export="author" value="${this._esc(this.exportOptions.author)}" placeholder="佚名"></label>
                            <label class="nc-studio-field"><span>包含目录</span><input type="checkbox" data-export-toggle="includeToc" ${this.exportOptions.includeToc !== false ? 'checked' : ''}></label>
                            <label class="nc-studio-field"><span>下载并嵌入远程图片</span><input type="checkbox" data-export-toggle="embedImages" ${this.exportOptions.embedImages !== false ? 'checked' : ''}></label>
                            <div class="nc-studio-hint">排版参数来自「富文本小说」形态：字号 ${this._esc(profile.fontSize || 15)}px · 行高 ${this._esc(profile.lineHeight || 1.95)} · 版心 ${this._esc(profile.pageWidth || 760)}px · ${this._esc(profile.fontFamily || 'serif')}</div>
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">导出格式</div>
                            <div class="nc-studio-col" style="gap:10px">
                                <button class="nc-btn nc-btn-primary" data-action="export-book" data-kind="epub">EPUB 3 · 电子书（推荐）</button>
                                <button class="nc-btn nc-btn-secondary" data-action="export-book" data-kind="html">独立 HTML · 单文件阅读</button>
                                <button class="nc-btn nc-btn-secondary" data-action="export-book" data-kind="txt">TXT · 纯文本投稿</button>
                                <button class="nc-btn nc-btn-secondary" data-action="export-book" data-kind="md">Markdown · Git / Obsidian</button>
                            </div>
                            <div class="nc-studio-hint" style="margin-top:10px">导出范围为全部已保存章节。图片为 data URL 时直接内嵌；远程图片会尝试下载，失败则保留引用并给出提醒。</div>
                        </div>
                        ${warnings.length ? `
                            <div class="nc-studio-card">
                                <div class="nc-studio-card-title">上次导出的提醒</div>
                                ${warnings.slice(0, 8).map((warning) => `<div class="nc-studio-hint">⚠ ${this._esc(warning)}</div>`).join('')}
                            </div>
                        ` : ''}
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">导出前检查</div>
                            <div class="nc-studio-hint">· EPUB 要求每章有标题；缺标题会按「第 N 章」补齐。</div>
                            <div class="nc-studio-hint">· 脚本、iframe、事件属性会在导出时移除。</div>
                            <div class="nc-studio-hint">· 富文本章节会保留段落、强调、引用与图片。</div>
                            <div class="nc-studio-hint">· 纯文本章节按行拆段，空行自动合并。</div>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 工作流规范 ====================

        _renderWorkflow() {
            if (typeof WorkflowSpec === 'undefined') {
                return '<div class="nc-studio-empty">工作流规范模块未加载</div>';
            }
            const validation = this.workflowValidation;
            const plan = this.workflowPlan;
            const validationHTML = !validation ? '<div class="nc-studio-empty">先点「校验规范」。</div>'
                : validation.ok
                    ? `<div class="nc-studio-ok">✓ DAG 合法 · ${validation.levels.length} 层${validation.warnings.length ? ` · ${validation.warnings.length} 条提醒` : ''}</div>`
                    : `<div class="nc-studio-finding nc-studio-finding--error"><b>失败</b><span>${this._esc(validation.errors.join('；'))}</span></div>`;
            const warningsHTML = validation && validation.warnings.length > 0
                ? `<div class="nc-studio-finding nc-studio-finding--warn"><b>提醒</b><span>${this._esc(validation.warnings.join('；'))}</span></div>` : '';
            const planHTML = !plan ? ''
                : plan.ok
                    ? `<div class="nc-studio-hint">${plan.order.length} 个步骤 · ${plan.parallelGroups} 个并行组 · 预计 ${Math.round(plan.estimatedMs / 1000)}s（含重试）</div>
                       ${plan.levels.map((level, index) => `<div class="nc-studio-gate-row"><span>第 ${index + 1} 层 ${level.length > 1 ? '（并行）' : ''}</span><span class="nc-studio-hint">${this._esc(level.join(' → '))}</span></div>`).join('')}`
                    : `<div class="nc-studio-finding nc-studio-finding--error"><b>失败</b><span>${this._esc(plan.errors.join('；'))}</span></div>`;
            const replayHTML = this.workflowReplay
                ? `<pre class="nc-studio-pre">${this._esc(JSON.stringify(this.workflowReplay, null, 2))}</pre>` : '';
            const runnerSnapshot = this.workflowRunner ? this.workflowRunner.snapshot() : null;
            const runSummary = this.workflowRun ? {
                status: this.workflowRun.status,
                stageCount: this.workflowRun.stageCount,
                completed: this.workflowRun.completed,
                skipped: this.workflowRun.skipped,
                errors: this.workflowRun.errors,
                outputs: Object.keys(this.workflowRun.outputs || {}),
                elapsedMs: this.workflowRun.elapsedMs,
            } : null;
            const runHTML = !runnerSnapshot && !runSummary
                ? '<div class="nc-studio-empty">点「演练执行」按当前规范跑一遍。</div>'
                : `
                    <div class="nc-studio-hint">${runnerSnapshot ? `${this._esc(runnerSnapshot.specName)} · ${this._esc(runnerSnapshot.status)} · ${runnerSnapshot.progress}%` : '未运行'}</div>
                    <div class="nc-studio-bar"><i style="width:${runnerSnapshot ? runnerSnapshot.progress : 0}%"></i></div>
                    ${runSummary ? `<pre class="nc-studio-pre">${this._esc(JSON.stringify(runSummary, null, 2))}</pre>` : ''}
                    ${runnerSnapshot && runnerSnapshot.journal.length > 0
                        ? `<div class="nc-studio-hint">最近事件：${runnerSnapshot.journal.slice(-6).map(entry => this._esc(entry.type)).join(' → ')}</div>` : ''}
                `;

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">工作流 DAG 规范 <span class="nc-studio-hint">serial / parallel / map / reduce / switch / reuse</span></div>
                            <textarea class="nc-studio-input" id="nc-workflow-text" rows="18" spellcheck="false">${this._esc(this.workflowText)}</textarea>
                            <div class="nc-studio-row" style="margin-top:8px">
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="workflow-validate">校验规范</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="workflow-plan">生成计划</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="workflow-legacy">投影旧版顺序</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="workflow-template">存为复用模板</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="workflow-checkpoint">断点续跑</button>
                                <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="workflow-run">演练执行</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="workflow-run-real">用 Agent 执行</button>
                                <button class="nc-btn nc-btn-xs nc-btn-danger" data-action="workflow-cancel">取消执行</button>
                                <button class="nc-btn nc-btn-xs nc-btn-ghost" data-action="workflow-reset">恢复示例</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">校验结果</div>
                            ${validationHTML}${warningsHTML}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">拓扑排程</div>
                            ${planHTML || '<div class="nc-studio-empty">点「生成计划」查看层级。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">执行器 <span class="nc-studio-hint">${this.workflowRunning ? '运行中' : '空闲'}</span></div>
                            ${runHTML}
                            <div class="nc-studio-hint" style="margin-top:8px">演练只调用本地模拟 handler，不发任何模型请求；「用 Agent 执行」会调用已启用的旧版 Agent，需先完成打开面板与预检。</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">投影 / 续跑结果</div>
                            ${replayHTML || '<div class="nc-studio-empty">点「投影旧版顺序」或「断点续跑」。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">规范约定</div>
                            <ul class="nc-studio-list">
                                <li><b>serial</b>：按 dependsOn 顺序执行，任一步失败按 onError 处理。</li>
                                <li><b>parallel</b>：同一拓扑层同时执行，共享并发池。</li>
                                <li><b>map / reduce</b>：对 items 扇出，再由 reduce 汇总。</li>
                                <li><b>reuse</b>：template 引用模板，bindings 覆盖 agent/model。</li>
                                <li><b>checkpoint</b>：已完成 id 决定下一批可执行阶段。</li>
                                <li><b>switch</b>：按 when 变量选 cases 对应分支，其余分支自动跳过。</li>
                                <li><b>retries / timeoutMs / onError</b>：每阶段独立重试与超时，失败按 abort / skip / fallback 处理。</li>
                                <li><b>concurrency</b>：并行阶段与 map 扇出共享 defaults.concurrency 并发池。</li>
                            </ul>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 状态机 ====================

        _resetMachine() {
            this.machine = StateMachine.interpret(StateMachine.buildNovelMachine());
            this.machineEvents = [];
            this.machineRunner = null;
            this.machineAuto = false;
            this.machine.subscribe((snapshot, meta) => {
                this.machineEvents.push(`[${snapshot.value}] ${meta && meta.event ? meta.event.type : '状态'} · ${snapshot.status}`);
                if (this.machineEvents.length > 60) this.machineEvents.shift();
                if ((this.root || this.host) && this.tab === 'machine') this._render();
            });
        }

        async _runMachineDemo() {
            if (!this.machine) return;
            this.machineAuto = true;
            this._render();
            const handlers = {
                preflight: async () => ({ type: 'OK' }),
                planning: async () => ({ type: 'READY' }),
                generating: async () => ({ type: 'CHUNK_DONE' }),
                reviewing: async () => ({ type: 'DONE' }),
                saving: async () => ({ type: 'SAVED' }),
            };
            this.machineRunner = StateMachine.createRunner(this.machine, handlers, { maxSteps: 16 });
            try {
                await this.machineRunner.run({ type: 'START' });
                this._notify('状态机演示跑完', 'ok');
            } catch (error) {
                this._notify(`状态机出错：${error.message}`, 'bad');
            }
            this.machineAuto = false;
            this._render();
        }

        async _resumeExecution() {
            if (typeof ExecutionControl === 'undefined' || typeof Workflow === 'undefined') {
                this._notify('执行控制模块未加载', 'bad');
                return;
            }
            const info = ExecutionControl.checkpointInfo();
            if (!info.exists) {
                this._notify('没有可恢复的检查点', 'warn');
                return;
            }
            const chapters = this._chapters();
            const chapter = chapters.length > 0 ? Math.max(...chapters.map(item => item.num)) + 1 : 1;
            if (info.chapter !== chapter) {
                this._notify(`检查点是第 ${info.chapter} 章，当前应写第 ${chapter} 章，已取消恢复`, 'bad');
                return;
            }
            if (typeof UI !== 'undefined' && typeof UI.calculateAgentsFromSelection === 'function') {
                const selected = UI.calculateAgentsFromSelection().slice().sort().join(',');
                const saved = info.agents.slice().sort().join(',');
                if (selected !== saved) {
                    this._notify('当前 Agent 选择与检查点不一致，请先恢复原配置再继续', 'bad');
                    return;
                }
            }
            WORKFLOW_STATE.studioResume = true;
            this.close();
            try {
                await Workflow.executeOneChapter();
            } catch (error) {
                this._notify(`恢复执行失败：${error.message}`, 'bad');
            }
        }

        _renderMachine() {
            if (!this.machine) return '<div class="nc-studio-empty">状态机模块未加载</div>';
            const snapshot = this.machine.getSnapshot();
            const events = this.machine.availableEvents;
            const exec = (typeof ExecutionControl !== 'undefined' && ExecutionControl.snapshot)
                ? ExecutionControl.snapshot() : null;
            const cp = exec ? exec.checkpoint : { exists: false };
            const buttons = events.map(event => `
                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="machine-send" data-event="${this._esc(event)}">${this._esc(event)}</button>
            `).join('');
            const log = this.machineEvents.slice(-16).map(line => `<div class="nc-studio-hint">${this._esc(line)}</div>`).join('');
            const states = this.machine.stateNames.map(name => `
                <span class="nc-studio-badge nc-studio-badge--${name === snapshot.value ? 'ok' : ''}">${this._esc(name)}</span>
            `).join(' ');
            const execLog = exec ? exec.journal.slice(-14).map((entry) =>
                `<div class="nc-studio-hint">${new Date(entry.at).toLocaleTimeString()} · ${this._esc(entry.event)} → ${this._esc(entry.state)}</div>`
            ).join('') : '';
            const execBadge = !exec || !exec.active
                ? '未运行'
                : exec.aborted ? '已终止' : exec.state === 'error' ? '异常' : exec.state === 'done' ? '已完成'
                    : exec.paused ? '已暂停' : `执行中 · ${exec.context.message || ''}`;
            const progress = exec ? exec.progress : { percent: 0, doneAgents: 0, totalAgents: 0, doneStages: 0, totalStages: 0 };

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">当前状态</div>
                            <div class="nc-studio-health nc-studio-health--${snapshot.status === 'paused' ? 'warn' : snapshot.status === 'stopped' ? 'fail' : 'pass'}">
                                <div class="nc-studio-health-dot"></div>
                                <div><div class="nc-studio-health-title">${this._esc(snapshot.value)} · ${this._esc(snapshot.status)}</div>
                                <div class="nc-studio-hint">演示机 · 不依赖酒馆</div></div>
                            </div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-xs nc-btn-primary" data-action="machine-start">start</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="machine-pause">pause</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="machine-resume">resume</button>
                                <button class="nc-btn nc-btn-xs nc-btn-danger" data-action="machine-stop">stop</button>
                                <button class="nc-btn nc-btn-xs nc-btn-ghost" data-action="machine-reset">reset</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">真实执行 · 章节工作流</div>
                            <div class="nc-studio-health nc-studio-health--${!exec || !exec.active ? 'warn' : exec.aborted || exec.state === 'error' ? 'fail' : exec.paused ? 'warn' : 'pass'}">
                                <div class="nc-studio-health-dot"></div>
                                <div>
                                    <div class="nc-studio-health-title">${this._esc(execBadge)}</div>
                                    <div class="nc-studio-hint">${exec && exec.run ? `第 ${this._esc(exec.run.chapter)} 章 · ${this._esc(exec.run.format)}${exec.run.resumed ? ' · 恢复执行' : ''}` : '尚未启动章节工作流'}</div>
                                </div>
                            </div>
                            <div class="nc-studio-hint">Agent ${progress.doneAgents}/${progress.totalAgents} · 阶段 ${progress.doneStages}/${progress.totalStages}</div>
                            <div class="nc-studio-bar"><i style="width:${progress.percent}%"></i></div>
                            <div class="nc-studio-row" style="margin-top:10px">
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="exec-pause">暂停执行</button>
                                <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="exec-resume">继续执行</button>
                                <button class="nc-btn nc-btn-xs nc-btn-danger" data-action="exec-abort">终止执行</button>
                            </div>
                            <div class="nc-studio-hint" style="margin-top:8px">暂停门只在 Agent 开始前生效，已在运行的 Agent 会等本轮结束后停下。</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">断点续跑</div>
                            ${cp.exists ? `
                                <div class="nc-studio-hint">第 ${this._esc(cp.chapter)} 章 · ${this._esc(cp.format)} · 已完成 ${cp.doneAgents}/${cp.totalAgents} 个 Agent（${cp.percent}%）</div>
                                <div class="nc-studio-hint">更新于 ${new Date(cp.updatedAt).toLocaleString()} · 输出 ${cp.hasOutputs ? '已保存' : '缺失'} · 状态书快照 ${cp.hasSnapshot ? '已保存' : '缺失'}</div>
                                <div class="nc-studio-row" style="margin-top:10px">
                                    <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="exec-resume-run">恢复这一章</button>
                                    <button class="nc-btn nc-btn-xs nc-btn-ghost" data-action="exec-clear">清除检查点</button>
                                </div>
                                ${!cp.canResume ? '<div class="nc-studio-hint">⚠️ 检查点没有 Agent 输出，恢复后只能重跑全部阶段。</div>' : ''}
                            ` : '<div class="nc-studio-hint">暂无检查点。执行中断或失败时会自动写入。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">可用事件</div>
                            <div class="nc-studio-row">${buttons || '<span class="nc-studio-hint">当前状态没有可执行事件</span>'}</div>
                            <div class="nc-studio-row" style="margin-top:10px">
                                <button class="nc-btn nc-btn-xs nc-btn--teal" data-action="machine-demo" ${this.machineAuto ? 'disabled' : ''}>▶ 跑一遍演示</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">状态图</div>
                            <div class="nc-studio-row">${states}</div>
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">上下文</div>
                            <pre class="nc-studio-pre">${this._esc(JSON.stringify(snapshot.context, null, 2))}</pre>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">演示事件日志</div>
                            <div class="nc-studio-checks">${log || '<div class="nc-studio-hint">暂无事件</div>'}</div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">真实执行事件</div>
                            <div class="nc-studio-checks">${execLog || '<div class="nc-studio-hint">暂无事件</div>'}</div>
                        </div>
                        ${exec && exec.warnings.length ? `<div class="nc-studio-card">
                            <div class="nc-studio-card-title">执行提醒</div>
                            ${exec.warnings.map(warning => `<div class="nc-studio-hint">⚠ ${this._esc(warning)}</div>`).join('')}
                        </div>` : ''}
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">接口约定</div>
                            <p class="nc-studio-p">actor.getSnapshot() / send(event) / subscribe(fn) / serialize()；事件 payload 会传给 guard 与 assign。真实执行由 ExecutionControl 在每个阶段/Agent 边界驱动同一套状态机，检查点落在 localStorage。</p>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 资源与路由 ====================

        _renderResources() {
            const groups = { text: 0, image: 0, audio: 0, video: 0 };
            for (const deployment of this.deployments) groups[deployment.kind] += 1;
            const rows = this.deployments.map((deployment) => {
                const stats = this.router.snapshot().find((item) => item.id === deployment.id) || {};
                const probe = this.probeResults[deployment.id];
                const health = stats.cooldownMs > 0
                    ? `<span class="nc-studio-badge nc-studio-badge--bad">冷却 ${Math.ceil(stats.cooldownMs / 1000)}s</span>`
                    : stats.calls > 0
                        ? `<span class="nc-studio-badge nc-studio-badge--ok">${stats.successRate}% · ${stats.p50LatencyMs}ms</span>`
                        : '<span class="nc-studio-badge">未调用</span>';
                const probeBadge = probe
                    ? `<span class="nc-studio-badge nc-studio-badge--${probe.ok ? 'ok' : 'bad'}">${this._esc(probe.message)}</span>`
                    : '';
                return `<tr>
                    <td><input type="checkbox" data-action="toggle-deployment" data-id="${this._esc(deployment.id)}" ${deployment.enabled ? 'checked' : ''}></td>
                    <td><b>${this._esc(deployment.id)}</b><div class="nc-studio-hint">${this._esc(deployment.name)}</div></td>
                    <td>${ResourceHub.KIND_LABELS[deployment.kind]}</td>
                    <td>${this._esc(deployment.provider)}</td>
                    <td class="nc-studio-model">${this._esc(deployment.model || '—')}</td>
                    <td><input type="number" class="nc-studio-num" value="${deployment.priority}" data-action="priority" data-id="${this._esc(deployment.id)}"></td>
                    <td>${deployment.concurrency}${deployment.rpm ? ` · ${deployment.rpm}/min` : ''}</td>
                    <td>${health} ${probeBadge}</td>
                    <td>
                        <button class="nc-btn nc-btn-xs nc-btn-secondary" data-action="probe" data-id="${this._esc(deployment.id)}">探测</button>
                        <button class="nc-btn nc-btn-xs nc-btn-danger" data-action="remove-deployment" data-id="${this._esc(deployment.id)}">移除</button>
                    </td>
                </tr>`;
            }).join('');

            const catalog = ResourceHub.catalog();
            const providerOptions = (kind) => (catalog[kind] || []).map((preset) =>
                `<option value="${this._esc(preset.id)}">${this._esc(preset.name)}</option>`
            ).join('');

            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">统一部署 <span class="nc-studio-hint">文本 ${groups.text} · 图像 ${groups.image} · 音频 ${groups.audio} · 视频 ${groups.video}</span></div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="probe-all">探测全部文本部署</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="rebuild-resources">从配置重建</button>
                            </div>
                            <div class="nc-studio-table-wrap">
                                <table class="nc-studio-table">
                                    <thead><tr><th>启用</th><th>ID / 名称</th><th>类型</th><th>供应商</th><th>模型</th><th>优先级</th><th>并发</th><th>健康</th><th>操作</th></tr></thead>
                                    <tbody>${rows || '<tr><td colspan="9" class="nc-studio-empty">配置里还没有 API。先在配置编辑器里加一个，或用下面的表单添加。</td></tr>'}</tbody>
                                </table>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">路由测试</div>
                            <div class="nc-studio-row">
                                <input class="nc-studio-input" id="nc-studio-route-input" placeholder="输入一句测试文本，例如：用一句话介绍这座城市" value="${this._esc(this.routeResult ? '' : '')}">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="router-test">运行</button>
                            </div>
                            ${this.routeResult ? `<pre class="nc-studio-pre">${this._esc(this.routeResult)}</pre>` : '<div class="nc-studio-hint">会按优先级依次尝试，失败自动回退并进入冷却。</div>'}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">添加部署</div>
                            <div class="nc-studio-fields">
                                <label class="nc-studio-field"><span>类型</span>
                                    <select id="nc-add-kind">
                                        <option value="text">文本</option>
                                        <option value="image">图像</option>
                                        <option value="audio">音频</option>
                                        <option value="video">视频</option>
                                    </select>
                                </label>
                                <label class="nc-studio-field"><span>供应商预设</span>
                                    <select id="nc-add-provider">
                                        <optgroup label="文本">${providerOptions('text')}</optgroup>
                                        <optgroup label="图像">${providerOptions('image')}</optgroup>
                                        <optgroup label="音频">${providerOptions('audio')}</optgroup>
                                        <optgroup label="视频">${providerOptions('video')}</optgroup>
                                    </select>
                                </label>
                                <label class="nc-studio-field"><span>部署 ID</span><input id="nc-add-id" placeholder="例如 deepseek-main"></label>
                                <label class="nc-studio-field"><span>Base URL</span><input id="nc-add-base" placeholder="https://api.deepseek.com/v1"></label>
                                <label class="nc-studio-field"><span>模型</span><input id="nc-add-model" placeholder="deepseek-chat"></label>
                                <label class="nc-studio-field"><span>API Key</span><input id="nc-add-key" type="password" placeholder="留空表示不需要"></label>
                                <label class="nc-studio-field nc-studio-field--inline"><span>优先级</span><input id="nc-add-priority" type="number" value="100">
                                    <span>并发</span><input id="nc-add-concurrency" type="number" value="2"></label>
                            </div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="add-deployment">添加</button>
                                <span class="nc-studio-hint">添加后立即参与路由，并写入本机覆盖配置</span>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">目录</div>
                            <div class="nc-studio-catalog">
                                ${ResourceHub.KINDS.map((kind) => `
                                    <div class="nc-studio-catalog-group">
                                        <div class="nc-studio-catalog-title">${ResourceHub.KIND_LABELS[kind]} · ${(catalog[kind] || []).length}</div>
                                        ${(catalog[kind] || []).map((preset) => `<div class="nc-studio-catalog-item"><b>${this._esc(preset.name)}</b><span>${this._esc(preset.note)}</span><code>${this._esc(preset.models[0] || '')}</code></div>`).join('')}
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 画布 ====================

        _renderCanvas() {
            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">Galgame 画布</div>
                            <p class="nc-studio-p">旧版画布已经支持多选、框选、吸附、撤销/重做。本分支补齐对齐、等距分布、视口自适应、连线校验和小地图。</p>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="open-galgame">打开 Galgame 制作器</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="fit-view-hint">视口说明</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">快捷键</div>
                            <table class="nc-studio-table">
                                <tbody>
                                    <tr><td>Ctrl / Cmd + A</td><td>全选节点</td></tr>
                                    <tr><td>Ctrl / Cmd + C / V</td><td>复制 / 粘贴（保留相对位置）</td></tr>
                                    <tr><td>Ctrl / Cmd + D</td><td>原地复制选中节点</td></tr>
                                    <tr><td>Ctrl / Cmd + Z / Y</td><td>撤销 / 重做</td></tr>
                                    <tr><td>Delete</td><td>删除选中</td></tr>
                                    <tr><td>方向键</td><td>微移 1px（Shift 10px）</td></tr>
                                    <tr><td>+ / - / 0</td><td>放大 / 缩小 / 适应视口</td></tr>
                                    <tr><td>中键 / 右键拖动</td><td>平移画布</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">专业能力</div>
                            <ul class="nc-studio-list">
                                <li><b>对齐</b>：左/中/右、上/中/下，六向一键对齐。</li>
                                <li><b>分布</b>：水平/垂直等距，保持首尾不动。</li>
                                <li><b>视口</b>：0 键一键装下全部节点，缩放围绕鼠标位置。</li>
                                <li><b>连线校验</b>：自环、重复目标、指向不存在的节点、死路都会提示。</li>
                                <li><b>小地图</b>：右下角实时显示节点分布与当前视口。</li>
                                <li><b>数据安全</b>：保存/导出会保留 resultMap，不再丢分支。</li>
                            </ul>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">设计约定</div>
                            <p class="nc-studio-p">画布只负责“看得懂、改得动”，不参与调度。真正的执行顺序仍由工作流配置决定，避免视觉布局影响生成结果。</p>
                        </div>
                    </div>
                </div>
            `;
        }

        // ==================== 体检 ====================

        _healthChecks() {
            const checks = [];
            const agentCount = CONFIG.AGENTS && typeof CONFIG.AGENTS === 'object' ? Object.keys(CONFIG.AGENTS).length : 0;
            checks.push({
                id: 'config',
                label: '配置文件',
                status: agentCount > 0 ? 'pass' : 'fail',
                detail: agentCount > 0 ? `${agentCount} 个 Agent` : '尚未加载配置文件',
            });
            const apiCount = CONFIG.apiConfigs && typeof CONFIG.apiConfigs === 'object' ? Object.keys(CONFIG.apiConfigs).length : 0;
            checks.push({
                id: 'api',
                label: 'API 配置',
                status: apiCount > 0 ? 'pass' : 'warn',
                detail: apiCount > 0 ? `${apiCount} 个 API 配置` : '没有 API 配置，只能走酒馆助手',
            });
            const helperReady = typeof TavernHelper !== 'undefined' && typeof TavernHelper.generate === 'function';
            checks.push({
                id: 'tavern',
                label: '酒馆助手',
                status: helperReady ? 'pass' : 'warn',
                detail: helperReady ? 'TavernHelper 可用' : '未检测到 TavernHelper，部分功能不可用',
            });
            const chapters = this._chapters();
            checks.push({
                id: 'chapters',
                label: '章节数据',
                status: chapters.length > 0 ? 'pass' : 'warn',
                detail: `${chapters.length} 章`,
            });
            const deployments = this.deployments.filter((item) => item.enabled);
            checks.push({
                id: 'resources',
                label: '资源部署',
                status: deployments.length > 0 ? 'pass' : 'warn',
                detail: `${deployments.length} 个启用部署 · ${this.deployments.length} 个总数`,
            });
            let storageOk = false;
            try {
                const probeKey = 'novel_creator_studio_probe';
                localStorage.setItem(probeKey, '1');
                localStorage.removeItem(probeKey);
                storageOk = true;
            } catch (_) {
                storageOk = false;
            }
            checks.push({
                id: 'storage',
                label: '本地存储',
                status: storageOk ? 'pass' : 'fail',
                detail: storageOk ? 'localStorage 可写' : 'localStorage 不可用，设置无法保存',
            });
            if (this.gate) {
                checks.push({
                    id: 'gate',
                    label: '发布门禁',
                    status: this.gate.passed ? 'pass' : 'warn',
                    detail: this.gate.passed ? '六形态全部通过' : `阻塞 ${this.gate.blocked.length} 个形态：${this.gate.blocked.map((id) => FormatSystem.FORMAT_LABELS[id]).join('、')}`,
                });
            }
            return checks;
        }

        _artifactSummary(report) {
            const artifact = (report && report.artifacts && typeof report.artifacts === 'object') ? report.artifacts : {};
            const format = report && report.format;
            if (format === 'galgame' || format === 'interactive') {
                const directives = Object.entries(artifact.directives || {});
                return `演出指令 ${directives.reduce((sum, item) => sum + item[1], 0)} 条 · 台词 ${artifact.lines || 0} 行`
                    + (directives.length > 0 ? ` · ${directives.slice(0, 3).map(([key, value]) => `${key} ${value}`).join(' / ')}` : '');
            }
            if (format === 'video') {
                return `镜头 ${artifact.shots || 0} · 字幕 ${artifact.cues || 0} · 覆盖率 ${Math.round((artifact.subtitleCoverage || 0) * 100)}%`;
            }
            if (format === 'game') {
                const game = artifact.game || {};
                return `场景 ${game.scenes || 0} · 选择 ${game.choices || 0} · 结局 ${game.endings || 0} · 不可达 ${game.unreachable || 0}`;
            }
            if (format === 'illustrated' || format === 'text') {
                return `图片 ${artifact.images || 0} · 图注 ${artifact.captioned || 0} · 标题 ${artifact.headings || 0}`;
            }
            return `章节 ${artifact.chapters || 0} · 媒体 ${artifact.assets || 0}`;
        }

        _renderMigrationReport() {
            const report = (typeof CONFIG !== 'undefined' && CONFIG.configMigrationReport) ? CONFIG.configMigrationReport : null;
            if (!report) return '<div class="nc-studio-empty">尚未加载配置文件，或本次加载无需迁移。</div>';
            const fixed = Array.isArray(report.fixed) ? report.fixed : [];
            const warnings = Array.isArray(report.warnings) ? report.warnings : [];
            const skipped = Array.isArray(report.skipped) ? report.skipped : [];
            const block = (items, level, label) => items.length === 0 ? '' : `
                <div class="nc-studio-findings">
                    ${items.map(item => `<div class="nc-studio-finding nc-studio-finding--${level}"><b>${label}</b><span>${this._esc(item)}</span></div>`).join('')}
                </div>`;
            return `
                <div class="nc-studio-hint">已修复 ${fixed.length} 项 · 提醒 ${warnings.length} 项 · 隔离 ${skipped.length} 项</div>
                ${block(fixed, 'info', '修复')}
                ${block(warnings, 'warn', '提醒')}
                ${block(skipped, 'error', '隔离')}
            `;
        }

        _renderHealth() {            const checks = this._healthChecks();
            const failed = checks.filter((check) => check.status === 'fail').length;
            const warned = checks.filter((check) => check.status === 'warn').length;
            const overall = failed > 0 ? 'fail' : warned > 0 ? 'warn' : 'pass';
            const assetSummary = (typeof AssetRegistry !== 'undefined') ? AssetRegistry.summary() : null;
            return `
                <div class="nc-studio-grid">
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">总体状态</div>
                            <div class="nc-studio-health nc-studio-health--${overall}">
                                <div class="nc-studio-health-dot"></div>
                                <div>
                                    <div class="nc-studio-health-title">${overall === 'pass' ? '可以开工' : overall === 'warn' ? '可以开工，但有缺口' : '有阻塞项'}</div>
                                    <div class="nc-studio-hint">${failed} 个失败 · ${warned} 个警告 · ${checks.length - failed - warned} 个通过</div>
                                </div>
                            </div>
                            <div class="nc-studio-row">
                                <button class="nc-btn nc-btn-primary nc-btn-sm" data-action="run-health">重新体检</button>
                                <button class="nc-btn nc-btn-secondary nc-btn-sm" data-action="audit-all">审计全部章节</button>
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">检查项</div>
                            <div class="nc-studio-checks">
                                ${checks.map((check) => `
                                    <div class="nc-studio-check-item nc-studio-check-item--${check.status}">
                                        <span class="nc-studio-check-dot"></span>
                                        <div><b>${this._esc(check.label)}</b><div class="nc-studio-hint">${this._esc(check.detail)}</div></div>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">配置兼容层 <span class="nc-studio-hint">不合法条目会被修复或隔离</span></div>
                            ${this._renderMigrationReport()}
                        </div>
                    </div>
                    <div class="nc-studio-col">
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">门禁总览</div>
                            ${this.gate ? FormatSystem.FORMAT_IDS.map((id) => {
                                const item = this.gate.items.find((entry) => entry.format === id);
                                const report = this.audit ? this.audit[id] : null;
                                return `<div class="nc-studio-gate-row">
                                    <span>${FormatSystem.FORMAT_ICONS[id]} ${FormatSystem.FORMAT_LABELS[id]}</span>
                                    <span class="nc-studio-badge nc-studio-badge--${item.passed ? 'ok' : 'bad'}">${report ? report.score : '—'}</span>
                                    <span class="nc-studio-hint">${item.passed ? '通过' : item.threshold}</span>
                                </div>`;
                            }).join('') : '<div class="nc-studio-empty">先运行一次审计。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">形态内容质量 <span class="nc-studio-hint">从正文还原真实产物</span></div>
                            ${assetSummary && assetSummary.exists
                                ? `<div class="nc-studio-hint">已登记生成资产 ${assetSummary.total} 项：${Object.entries(assetSummary.byKind).map(([kind, count]) => `${kind} ${count}`).join(' · ')}（已计入下方质量分数）</div>`
                                : '<div class="nc-studio-hint">尚无生成资产登记；语音/视频生成成功后会自动登记。</div>'}
                            ${this.contentQuality ? FormatSystem.FORMAT_IDS.map((id) => {
                                const report = this.contentQuality[id];
                                const errors = (report.findings || []).filter(item => item.level === 'error').length;
                                return `<div class="nc-studio-gate-row">
                                    <span>${FormatSystem.FORMAT_ICONS[id]} ${FormatSystem.FORMAT_LABELS[id]}</span>
                                    <span class="nc-studio-badge nc-studio-badge--${errors > 0 ? 'bad' : 'ok'}">${report.score}</span>
                                    <span class="nc-studio-hint">${this._esc(this._artifactSummary(report))}</span>
                                </div>`;
                            }).join('') : '<div class="nc-studio-empty">点「审计全部章节」后显示形态产物指标。</div>'}
                        </div>
                        <div class="nc-studio-card">
                            <div class="nc-studio-card-title">优先补齐</div>
                            ${this.gate && this.gate.repairs.length > 0 ? `
                                <ol class="nc-studio-repairs">
                                    ${this.gate.repairs.slice(0, 8).map((step) => `<li><b>${this._esc(step.formatName)} · ${this._esc(step.label)}</b><span>${this._esc(step.repair)}</span></li>`).join('')}
                                </ol>
                            ` : '<div class="nc-studio-ok">没有需要补齐的项。</div>'}
                        </div>
                    </div>
                </div>
            `;
        }

        async _runWorkflow(kind) {
            if (typeof WorkflowRunner === 'undefined') {
                this._notify('工作流执行器未加载', 'bad');
                return;
            }
            if (this.workflowRunning) {
                this._notify('已有工作流正在执行', 'warn');
                return;
            }
            const parsed = this._parseWorkflow();
            if (!parsed) return;
            if (kind === 'real' && typeof window !== 'undefined'
                && !window.confirm('用真实 Agent 执行当前规范？这会发起模型请求并可能修改状态书。')) {
                return;
            }
            this.workflowRunner = WorkflowRunner.create(parsed, {
                onEvent: () => {
                    if ((this.root || this.host) && this.tab === 'workflow') this._render();
                },
            });
            this.workflowRun = null;
            this.workflowRunning = true;
            this._render();

            const handler = kind === 'real'
                ? async ({ stage }) => this._invokeSpecAgent(stage)
                : async ({ stage, item, index }) => {
                    await new Promise(resolve => setTimeout(resolve, 25));
                    return item === undefined ? `${stage.id}@${index}` : `${stage.id}#${item}`;
                };

            try {
                const result = await this.workflowRunner.run(handler);
                this.workflowRun = result;
                this._notify(result.ok ? '工作流执行完成' : `工作流未完成：${result.status}`, result.ok ? 'ok' : 'bad');
            } catch (error) {
                this.workflowRun = { status: 'failed', errors: [{ message: error.message }], journal: [] };
                this._notify(`执行失败：${error.message}`, 'bad');
            } finally {
                this.workflowRunning = false;
                this._render();
            }
        }

        async _invokeSpecAgent(stage) {
            const agentKey = stage.agent || (stage.bindings && stage.bindings.agent);
            if (!agentKey || typeof CONFIG === 'undefined' || !CONFIG.AGENTS || !CONFIG.AGENTS[agentKey]) {
                return { skipped: true, reason: '未绑定可用 Agent' };
            }
            if (typeof Workflow === 'undefined' || typeof WORKFLOW_STATE === 'undefined') {
                return { skipped: true, reason: '旧版工作流不可用' };
            }
            const enabled = WORKFLOW_STATE.enabledAgents || [];
            if (enabled.length > 0 && !enabled.includes(agentKey)) {
                return { skipped: true, reason: 'Agent 未启用', agent: agentKey };
            }
            if (!WORKFLOW_STATE.outputs || typeof WORKFLOW_STATE.outputs !== 'object') WORKFLOW_STATE.outputs = {};
            await Workflow._executeAgentByRole(agentKey, false, {
                userInput: WORKFLOW_STATE.currentUserInput || '',
                isParallel: false,
            });
            return WORKFLOW_STATE.outputs[agentKey] !== undefined ? WORKFLOW_STATE.outputs[agentKey] : { agent: agentKey };
        }

        _parseWorkflow() {
            const scope = this.host || this.root;
            const element = scope ? scope.querySelector('#nc-workflow-text') : null;
            if (element) this.workflowText = element.value;
            try {
                return JSON.parse(this.workflowText);
            } catch (error) {
                this._notify(`工作流 JSON 解析失败：${error.message}`, 'bad');
                return null;
            }
        }

        // ==================== 事件 ====================

        _onClick(event) {
            const target = event.target.closest('[data-action]');
            if (!target) return;
            const action = target.getAttribute('data-action');
            if (action === 'close') {
                this.close();
            } else if (target.classList.contains('nc-studio-overlay')) {
                this.close();
            } else if (action === 'tab') {
                this.tab = target.getAttribute('data-tab');
                this._render();
            } else if (action === 'format') {
                this.format = target.getAttribute('data-format');
                // 选中的形态就是下一次生成的规格；callAgent 会读取它
                WORKFLOW_STATE.activeFormat = this.format;
                this._render();
            } else if (action === 'quality') {
                const quality = target.getAttribute('data-quality');
                this.profiles[this.format] = FormatSystem.applyQualityPreset(this.format, this._profile(), quality);
                this._render();
            } else if (action === 'media-preview') {
                this._render();
                this._notify('生成参数预览已刷新', 'ok');
            } else if (action === 'audit') {
                this._runAudit(false);
                this._render();
            } else if (action === 'audit-all') {
                this._runAudit(true);
                this.tab = 'health';
                this._render();
            } else if (action === 'save') {
                const ok = FormatSystem.saveProfiles(this.profiles);
                this._notify(ok ? '六形态规格已保存为默认' : '保存失败：localStorage 不可用', ok ? 'ok' : 'bad');
            } else if (action === 'preview-prompt') {
                const text = window.NovelCreator && window.NovelCreator.buildGenerationContext
                    ? window.NovelCreator.buildGenerationContext(this.format, {
                        cards: this.cards,
                        trigger: 'preGenerate',
                        note: `当前审计分数 ${this.audit ? this.audit[this.format].score : '未审计'}`,
                    })
                    : '提示词拼装器未加载';
                this._notify('已生成生成前提示词预览', 'ok');
                // 用浏览器原生 prompt 展示，方便直接复制；关闭后不会丢失面板状态
                window.prompt('生成前提示词预览（可复制）', text);
            } else if (action === 'reset-profiles') {
                this.profiles = FormatSystem.defaultFormatProfiles();
                FormatSystem.saveProfiles(this.profiles);
                this._render();
                this._notify('已恢复出厂规格', 'ok');
            } else if (action === 'runtime-preview') {
                this._runRuntimePreview();
                this._render();
            } else if (action === 'runtime-export-srt') {
                const srt = RuntimeStages.srtOf(this.runtimeVideo.cues);
                if (!srt) {
                    this._notify('没有可导出的字幕', 'warn');
                    return;
                }
                const blob = new Blob([srt], { type: 'application/x-subrip;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = 'novel-creator-subtitles.srt';
                link.click();
                URL.revokeObjectURL(url);
                this._notify('SRT 字幕已导出', 'ok');
            } else if (action === 'runtime-export-galgame') {
                this._exportGalgameHtml();
            } else if (action === 'runtime-export-video') {
                this._exportVideoPackage();
            } else if (action === 'runtime-generate-video') {
                this._generateVideoShots();
            } else if (action === 'runtime-generate-voice') {
                this._generateVoices();
            } else if (action === 'play-parse') {
                const game = this._buildPlayGame();
                this._render();
                this._notify(game ? `已解析：${game.scenes.length} 场景 / ${game.endings.length} 结局` : '互动运行时未加载', game ? 'ok' : 'bad');
            } else if (action === 'play-simulate') {
                if (!this.playGame) this._buildPlayGame();
                if (!this.playGame) return;
                const luck = target.getAttribute('data-luck') || 'lucky';
                this.playSimulation = GameRuntime.simulate(this.playGame, { luck });
                this._render();
                const sim = this.playSimulation;
                this._notify(
                    sim.endingsMissing.length > 0
                        ? `有 ${sim.endingsMissing.length} 个结局在当前条件下走不到`
                        : `走通 ${sim.endingsFound.length} 个结局`,
                    sim.endingsMissing.length > 0 ? 'warn' : 'ok'
                );
            } else if (action === 'play-choose') {
                if (!this.playGame || !this.playState) return;
                const index = Number(target.getAttribute('data-index'));
                try {
                    const next = GameRuntime.step(this.playGame, this.playState, index);
                    this.playTrail.push(this.playState);
                    this.playState = next;
                    this._render();
                } catch (error) {
                    this._notify(error.message, 'warn');
                }
            } else if (action === 'play-back') {
                if (this.playTrail.length === 0) return;
                this.playState = this.playTrail.pop();
                this._render();
            } else if (action === 'play-restart') {
                if (!this.playGame) return;
                this.playState = GameRuntime.initialState(this.playGame);
                this.playTrail = [];
                this._render();
            } else if (action === 'play-export-html') {
                if (!this.playGame) this._buildPlayGame();
                if (!this.playGame) return;
                const profile = this.profiles.interactive || {};
                const html = GameRuntime.exportPlayableHtml(this.playGame, {
                    showVariables: profile.values ? profile.values.showVariables !== false : true,
                    allowBack: profile.values ? profile.values.allowBack !== false : true,
                    saveSlots: profile.values ? profile.values.saveSlots : 6,
                    choiceLayout: profile.values ? profile.values.choiceLayout : 'stacked',
                });
                this._downloadFile(html, 'novel-creator-interactive.html', 'text/html;charset=utf-8');
                this._notify('独立 HTML 已导出', 'ok');
            } else if (action === 'play-export-json') {
                if (!this.playGame) this._buildPlayGame();
                if (!this.playGame) return;
                this._downloadFile(GameRuntime.exportJson(this.playGame), 'novel-creator-game.json', 'application/json;charset=utf-8');
                this._notify('游戏图 JSON 已导出', 'ok');
            } else if (action === 'play-export-godot') {
                this._exportGodotProject();
            } else if (action === 'export-book') {
                this._exportBook(target.getAttribute('data-kind') || 'epub');
            } else if (action === 'align-elements') {
                this._runElementAlignment();
                this._render();
            } else if (action === 'element-form') {
                this.elementForm = target.getAttribute('data-format');
                this._render();
            } else if (action === 'card-new') {
                this.cardDraft = CharacterCards.defaultCard('新角色');
                this._render();
            } else if (action === 'card-select') {
                const index = Number(target.getAttribute('data-index'));
                if (this.cards[index]) {
                    this.cardDraft = CharacterCards.normalizeCard(this.cards[index]);
                    this._render();
                }
            } else if (action === 'card-save') {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                const validation = CharacterCards.validateCard(card);
                if (!validation.ok) {
                    this._notify(`角色卡有 ${validation.errors.length} 个错误，未保存`, 'bad');
                    return;
                }
                const index = this.cards.findIndex(item => item.name === card.name);
                if (index >= 0) this.cards[index] = card;
                else this.cards.push(card);
                const ok = CharacterCards.saveCards(this.cards);
                this._notify(ok ? `已保存角色卡 ${card.name}` : '保存失败：localStorage 不可用', ok ? 'ok' : 'bad');
                this._render();
            } else if (action === 'card-delete') {
                const name = CharacterCards.normalizeCard(this.cardDraft).name;
                this.cards = this.cards.filter(card => card.name !== name);
                CharacterCards.saveCards(this.cards);
                this.cardDraft = this.cards.length > 0 ? CharacterCards.normalizeCard(this.cards[0]) : CharacterCards.defaultCard('新角色');
                this._render();
                this._notify(`已删除 ${name}`, 'ok');
            } else if (action === 'card-add-fn') {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card.nc_profile.functions.push({
                    id: `fn-${card.nc_profile.functions.length + 1}`,
                    name: '新函数',
                    trigger: 'onEnter',
                    action: 'injectPrompt',
                    payload: { text: '' },
                    when: '',
                    priority: 50,
                    once: false,
                    enabled: true,
                });
                this.cardDraft = card;
                this._render();
            } else if (action === 'card-remove-fn') {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                const index = Number(target.getAttribute('data-index'));
                card.nc_profile.functions.splice(index, 1);
                this.cardDraft = card;
                this._render();
            } else if (action === 'card-test-fn') {
                this._testCardFunctions();
            } else if (action === 'card-validate') {
                const validation = CharacterCards.validateCard(this.cardDraft);
                this._notify(validation.ok ? '角色卡规范校验通过' : `有 ${validation.errors.length} 个错误`, validation.ok ? 'ok' : 'bad');
                this._render();
            } else if (action === 'card-export') {
                const json = CharacterCards.exportCard(this.cardDraft);
                const blob = new Blob([json], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `${CharacterCards.normalizeCard(this.cardDraft).name}.json`;
                link.click();
                URL.revokeObjectURL(url);
                this._notify('角色卡已导出', 'ok');
            } else if (action === 'card-import') {
                const json = window.prompt('粘贴 chara_card_v2 JSON：');
                if (json) {
                    try {
                        this.cardDraft = CharacterCards.importCard(json);
                        this._render();
                        this._notify('角色卡已导入', 'ok');
                    } catch (error) {
                        this._notify(`导入失败：${error.message}`, 'bad');
                    }
                }
            } else if (action === 'workflow-validate') {
                const parsed = this._parseWorkflow();
                if (!parsed) return;
                this.workflowValidation = WorkflowSpec.validateSpec(parsed);
                this._notify(this.workflowValidation.ok ? '工作流规范校验通过' : '工作流规范有错误', this.workflowValidation.ok ? 'ok' : 'bad');
                this._render();
            } else if (action === 'workflow-plan') {
                const parsed = this._parseWorkflow();
                if (!parsed) return;
                this.workflowPlan = WorkflowSpec.buildPlan(parsed);
                this.workflowValidation = WorkflowSpec.validateSpec(parsed);
                this._render();
            } else if (action === 'workflow-legacy') {
                const parsed = this._parseWorkflow();
                if (!parsed) return;
                this.workflowReplay = WorkflowSpec.toLegacyOrder(parsed);
            } else if (action === 'workflow-template') {
                const parsed = this._parseWorkflow();
                if (!parsed) return;
                const spec = WorkflowSpec.normalizeSpec(parsed);
                const template = WorkflowSpec.createTemplate(spec, spec.stages.slice(0, 3).map(stage => stage.id), '复用模板');
                spec.templates.push(template);
                this.workflowText = JSON.stringify(spec, null, 2);
                this.workflowReplay = { template };
                this._notify('已存为复用模板（前 3 个阶段）', 'ok');
            } else if (action === 'workflow-checkpoint') {
                const parsed = this._parseWorkflow();
                if (!parsed) return;
                const plan = WorkflowSpec.buildPlan(parsed);
                const completed = plan.ok ? plan.order.slice(0, 1).map(step => step.id) : [];
                this.workflowReplay = WorkflowSpec.checkpoint(parsed, completed);
            } else if (action === 'workflow-reset') {
                this.workflowText = JSON.stringify(WorkflowSpec.EXAMPLE_SPEC, null, 2);
                this.workflowValidation = null;
                this.workflowPlan = null;
                this.workflowReplay = null;
                this.workflowRunner = null;
                this.workflowRun = null;
                this._render();
            } else if (action === 'workflow-run') {
                this._runWorkflow('dry');
            } else if (action === 'workflow-run-real') {
                this._runWorkflow('real');
            } else if (action === 'workflow-cancel') {
                if (this.workflowRunner) {
                    this.workflowRunner.cancel();
                    this._render();
                }
            } else if (action === 'machine-send') {
                if (this.machine) this.machine.send({ type: target.getAttribute('data-event') });
            } else if (action === 'machine-start') {
                if (this.machine) this.machine.start();
            } else if (action === 'machine-pause') {
                if (this.machine) this.machine.pause();
            } else if (action === 'machine-resume') {
                if (this.machine) this.machine.resume();
            } else if (action === 'machine-stop') {
                if (this.machineRunner) this.machineRunner.cancel();
                if (this.machine) this.machine.stop();
            } else if (action === 'machine-reset') {
                this._resetMachine();
                this._render();
            } else if (action === 'machine-demo') {
                this._runMachineDemo();
            } else if (action === 'exec-pause') {
                if (typeof ExecutionControl !== 'undefined') {
                    ExecutionControl.pause();
                    this._notify('已请求暂停：下一个 Agent 开始前生效', 'warn');
                    this._render();
                }
            } else if (action === 'exec-resume') {
                if (typeof ExecutionControl !== 'undefined') {
                    ExecutionControl.resume();
                    this._notify('已继续执行', 'ok');
                    this._render();
                }
            } else if (action === 'exec-abort') {
                if (typeof ExecutionControl !== 'undefined') {
                    ExecutionControl.abort('工作室终止');
                    if (typeof WORKFLOW_STATE !== 'undefined') WORKFLOW_STATE.shouldStop = true;
                    this._notify('已终止执行', 'warn');
                    this._render();
                }
            } else if (action === 'exec-clear') {
                if (typeof ExecutionControl !== 'undefined') {
                    ExecutionControl.clearCheckpoint();
                    this._notify('检查点已清除', 'ok');
                    this._render();
                }
            } else if (action === 'exec-resume-run') {
                this._resumeExecution();
            } else if (action === 'toggle-deployment') {
                const id = target.getAttribute('data-id');
                const deployment = this.deployments.find((item) => item.id === id);
                if (deployment) {
                    deployment.enabled = Boolean(target.checked);
                    this.router.setEnabled(id, deployment.enabled);
                    this._upsertOverride({ id, enabled: deployment.enabled });
                }
            } else if (action === 'priority') {
                const id = target.getAttribute('data-id');
                const value = Number(target.value);
                const deployment = this.deployments.find((item) => item.id === id);
                if (deployment && Number.isFinite(value)) {
                    deployment.priority = value;
                    this.router.setPriority(id, value);
                    this._upsertOverride({ id, priority: value });
                }
            } else if (action === 'probe') {
                this._probe(target.getAttribute('data-id'));
            } else if (action === 'probe-all') {
                this._probeAll();
            } else if (action === 'remove-deployment') {
                const id = target.getAttribute('data-id');
                this.deployments = this.deployments.filter((item) => item.id !== id);
                this.router.remove(id);
                this.overrides = this.overrides.filter((item) => item.id !== id);
                this._saveOverrides();
                this._render();
                this._notify(`已移除 ${id}`, 'ok');
            } else if (action === 'rebuild-resources') {
                this.overrides = [];
                this._saveOverrides();
                this._rebuildDeployments();
                this._render();
                this._notify('已从配置重建部署', 'ok');
            } else if (action === 'add-deployment') {
                this._addDeployment();
            } else if (action === 'router-test') {
                this._routerTest();
            } else if (action === 'open-galgame') {
                this.close();
                if (typeof UI !== 'undefined' && typeof UI.showGalgameEditor === 'function') {
                    UI.showGalgameEditor();
                } else {
                    Notify.warning('Galgame 编辑器不可用');
                }
            } else if (action === 'fit-view-hint') {
                this._notify('在 Galgame 画布按 0 即可一键适应视口', 'ok');
            } else if (action === 'run-health') {
                this._runAudit(true);
                this._render();
            }
        }

        _onInput(event) {
            const el = event.target;
            if (el.hasAttribute('data-profile')) {
                const key = el.getAttribute('data-profile');
                const value = Number(el.value);
                if (Number.isFinite(value)) {
                    this.profiles[this.format][key] = value;
                    if (key === 'detail') {
                        const output = el.parentElement ? el.parentElement.querySelector('b') : null;
                        if (output) output.textContent = value;
                    }
                }
                return;
            }
            if (el.hasAttribute('data-gate')) {
                const value = Number(el.value);
                if (Number.isFinite(value)) {
                    this.profiles[this.format].gate.minScore = value;
                    const output = el.parentElement ? el.parentElement.querySelector('b') : null;
                    if (output) output.textContent = value;
                }
                return;
            }
            if (el.hasAttribute('data-field')) {
                const key = el.getAttribute('data-field');
                const type = el.getAttribute('data-field-type');
                if (type === 'range') {
                    const value = Number(el.value);
                    this.profiles[this.format].values[key] = value;
                    const output = el.parentElement ? el.parentElement.querySelector('output') : null;
                    if (output) output.textContent = Number(value.toFixed(4));
                }
            }
        }

        _onChange(event) {
            const el = event.target;
            if (el.hasAttribute('data-card-fn')) {
                this._applyCardFnEdit(el);
                return;
            }
            if (el.hasAttribute('data-export-toggle')) {
                this.exportOptions[el.getAttribute('data-export-toggle')] = Boolean(el.checked);
                return;
            }
            if (el.hasAttribute('data-export')) {
                this.exportOptions[el.getAttribute('data-export')] = el.value;
                return;
            }
            if (el.hasAttribute('data-field')) {
                const key = el.getAttribute('data-field');
                if (el.type === 'checkbox') {
                    this.profiles[this.format].values[key] = Boolean(el.checked);
                } else if (el.tagName === 'SELECT') {
                    this.profiles[this.format].values[key] = el.value;
                } else if (el.type === 'number' || el.type === 'range') {
                    this.profiles[this.format].values[key] = Number(el.value);
                }
                if ((this.root || this.host) && this.tab === 'formats') this._render();
                return;
            }
            if (el.hasAttribute('data-gate-status')) {
                const status = el.getAttribute('data-gate-status');
                const list = this.profiles[this.format].gate.allowedStatuses.filter((item) => item !== status);
                if (el.checked) list.push(status);
                this.profiles[this.format].gate.allowedStatuses = list.length > 0 ? list : ['ready'];
                return;
            }
            if (el.hasAttribute('data-chapter')) {
                this.chapterNum = el.value;
            }
            if (el.id === 'nc-workflow-text') {
                this.workflowText = el.value;
                return;
            }
            if (el.id === 'nc-play-vars') {
                this.playVars = this._parsePlayVars(el.value);
                return;
            }
            if (el.hasAttribute('data-export')) {
                this.exportOptions[el.getAttribute('data-export')] = el.value;
                return;
            }
            if (el.hasAttribute('data-export-toggle')) {
                this.exportOptions[el.getAttribute('data-export-toggle')] = Boolean(el.checked);
                return;
            }
            if (el.hasAttribute('data-card')) {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card[el.getAttribute('data-card')] = el.value;
                this.cardDraft = card;
                return;
            }
            if (el.hasAttribute('data-card-profile')) {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card.nc_profile[el.getAttribute('data-card-profile')] = el.value;
                this.cardDraft = card;
                return;
            }
            if (el.hasAttribute('data-card-voice')) {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card.nc_profile.voice[el.getAttribute('data-card-voice')] = el.value;
                this.cardDraft = card;
                return;
            }
            if (el.hasAttribute('data-card-visual')) {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card.nc_profile.visual[el.getAttribute('data-card-visual')] = el.value;
                this.cardDraft = card;
                return;
            }
            if (el.hasAttribute('data-card-bind')) {
                const card = CharacterCards.normalizeCard(this.cardDraft);
                card.nc_profile.bindings = el.value ? [el.value] : [];
                this.cardDraft = card;
                return;
            }
            if (el.hasAttribute('data-card-fn')) {
                this._applyCardFnEdit(el);
                return;
            }
            if (el.hasAttribute('data-action') && el.getAttribute('data-action') === 'priority') {
                const id = el.getAttribute('data-id');
                const value = Number(el.value);
                const deployment = this.deployments.find((item) => item.id === id);
                if (deployment && Number.isFinite(value)) {
                    deployment.priority = value;
                    this.router.setPriority(id, value);
                    this._upsertOverride({ id, priority: value });
                }
                return;
            }
            if (el.id === 'nc-add-kind') {
                const providerSelect = (this.host || this.root).querySelector('#nc-add-provider');
                if (providerSelect) {
                    const presets = ResourceHub.catalog()[el.value] || [];
                    providerSelect.innerHTML = presets.map((preset) =>
                        `<option value="${this._esc(preset.id)}">${this._esc(preset.name)}</option>`
                    ).join('');
                    this._onChange({ target: providerSelect });
                }
                return;
            }
            if (el.id === 'nc-add-provider') {
                const kind = (this.host || this.root).querySelector('#nc-add-kind').value;
                const preset = ResourceHub.presetById(kind, el.value);
                if (preset) {
                    const base = (this.host || this.root).querySelector('#nc-add-base');
                    const model = (this.host || this.root).querySelector('#nc-add-model');
                    const id = (this.host || this.root).querySelector('#nc-add-id');
                    if (base && !base.value) base.value = preset.baseUrl || '';
                    if (model && !model.value) model.value = preset.models[0] || '';
                    if (id && !id.value) id.value = `${preset.id}-main`;
                }
            }
        }

        // ==================== 动作实现 ====================

        _chapters() {
            try {
                if (typeof Storage !== 'undefined' && typeof Storage.loadChapters === 'function') {
                    return Storage.loadChapters();
                }
            } catch (_) {
                return [];
            }
            return [];
        }

        _runAudit(all) {
            const chapters = this._chapters();
            const selected = !all && this.chapterNum !== '' ? chapters.filter((chapter) => String(chapter.num) === String(this.chapterNum)) : chapters;
            const source = selected.length > 0 ? selected : chapters;
            const graph = FormatSystem.chaptersToGraph(source, { title: '旧版章节投影' });
            // 关键修复：旧版章节不写 chapter.media，审计要从正文/演出指令/输出里还原真实资产
            const assets = (typeof ContentQuality !== 'undefined' && ContentQuality.collectAssets)
                ? ContentQuality.collectAssets(source, { outputs: WORKFLOW_STATE.outputs })
                : [];
            this.audit = FormatSystem.auditChapterFormats(graph, assets, this.profiles);
            const policies = {};
            for (const id of FormatSystem.FORMAT_IDS) policies[id] = this.profiles[id].gate;
            this.gate = FormatSystem.evaluateFormatGate(this.audit, { policies });
            if (typeof ContentQuality !== 'undefined' && ContentQuality.compare) {
                this.contentQuality = ContentQuality.compare(source, this.profiles, {
                    graph,
                    assets,
                    outputs: WORKFLOW_STATE.outputs,
                });
            }
            const total = selected.length;
            this._notify(total > 0 ? `已审计 ${total} 章 · 还原 ${assets.length} 项媒体` : '没有章节可审计', total > 0 ? 'ok' : 'warn');
        }

        _loadOverrides() {
            try {
                const raw = localStorage.getItem(STUDIO_RESOURCE_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed : [];
            } catch (_) {
                return [];
            }
        }

        _saveOverrides() {
            try {
                localStorage.setItem(STUDIO_RESOURCE_KEY, JSON.stringify(this.overrides));
            } catch (_) {
                // localStorage 不可用时只影响本机记忆
            }
        }

        _upsertOverride(patch) {
            const index = this.overrides.findIndex((item) => item.id === patch.id);
            if (index >= 0) this.overrides[index] = Object.assign({}, this.overrides[index], patch);
            else this.overrides.push(patch);
            this._saveOverrides();
        }

        _rebuildDeployments() {
            const base = ResourceHub.deploymentsFromApiConfigs((CONFIG && CONFIG.apiConfigs) || {});
            this.deployments = ResourceHub.mergeDeployments(base, this.overrides);
            this.router = new ResourceHub.ModelRouter({ deployments: this.deployments });
            this.probeResults = {};
        }

        _addDeployment() {
            const read = (id) => {
                const el = (this.host || this.root).querySelector(id);
                return el ? String(el.value || '').trim() : '';
            };
            const kind = read('#nc-add-kind') || 'text';
            const providerId = read('#nc-add-provider');
            const preset = ResourceHub.presetById(kind, providerId);
            const id = read('#nc-add-id') || `${providerId || 'custom'}-${Date.now()}`;
            const deployment = ResourceHub.normalizeDeployment({
                id,
                kind,
                provider: providerId || 'custom',
                name: preset ? preset.name : id,
                baseUrl: read('#nc-add-base') || (preset ? preset.baseUrl : ''),
                path: preset ? preset.path : (kind === 'text' ? '/chat/completions' : ''),
                model: read('#nc-add-model') || (preset ? preset.models[0] : ''),
                apiKey: read('#nc-add-key'),
                priority: Number(read('#nc-add-priority')) || 100,
                concurrency: Number(read('#nc-add-concurrency')) || 2,
            }, this.deployments.length);
            const existing = this.deployments.findIndex((item) => item.id === id);
            if (existing >= 0) this.deployments[existing] = deployment;
            else this.deployments.push(deployment);
            this.router = new ResourceHub.ModelRouter({ deployments: this.deployments });
            this._upsertOverride(deployment);
            this._render();
            this._notify(`已添加部署 ${id}`, 'ok');
        }

        async _probe(id) {
            const deployment = this.deployments.find((item) => item.id === id);
            if (!deployment) return;
            this.probeResults[id] = { ok: false, message: '探测中…' };
            this._render();
            const result = await ResourceHub.probeDeployment(deployment);
            this.probeResults[id] = result;
            if (result.ok) this.router.recordSuccess(deployment, result.latencyMs || 0);
            else if (!result.skipped) this.router.recordFailure(deployment, new Error(result.message), result.latencyMs || 0);
            this._render();
            this._notify(`${id}: ${result.message}`, result.ok ? 'ok' : 'bad');
        }

        async _probeAll() {
            const textDeployments = this.deployments.filter((item) => item.kind === 'text');
            if (textDeployments.length === 0) {
                this._notify('没有文本部署可探测', 'warn');
                return;
            }
            this._notify(`开始探测 ${textDeployments.length} 个文本部署…`, 'ok');
            for (const deployment of textDeployments) {
                const result = await ResourceHub.probeDeployment(deployment);
                this.probeResults[deployment.id] = result;
                if (result.ok) this.router.recordSuccess(deployment, result.latencyMs || 0);
                else if (!result.skipped) this.router.recordFailure(deployment, new Error(result.message), result.latencyMs || 0);
            }
            this._render();
            this._notify('探测完成', 'ok');
        }

        async _routerTest() {
            const input = (this.host || this.root).querySelector('#nc-studio-route-input');
            const message = input && input.value.trim() ? input.value.trim() : '用一句话介绍这座城市。';
            if (typeof fetch !== 'function') {
                this._notify('当前环境没有 fetch', 'bad');
                return;
            }
            this.routeResult = '路由中…';
            this._render();
            try {
                const result = await this.router.chat(message, { request: { kind: 'text' } });
                const attempts = result.attempts.length > 0
                    ? `\n\n回退记录：\n${result.attempts.map((item) => `- ${item.id} (${item.provider}): ${item.error}`).join('\n')}`
                    : '';
                this.routeResult = `命中：${result.deployment.id} · ${result.deployment.model}\n\n${result.value}${attempts}`;
                this._notify(`路由成功：${result.deployment.id}`, 'ok');
            } catch (error) {
                const attempts = error && error.attempts && error.attempts.length > 0
                    ? `\n\n尝试记录：\n${error.attempts.map((item) => `- ${item.id}: ${item.error}`).join('\n')}`
                    : '';
                this.routeResult = `失败：${error && error.message ? error.message : String(error)}${attempts}`;
                this._notify('路由失败，查看下方记录', 'bad');
            }
            this._render();
        }

        _esc(value) {
            return String(value === undefined || value === null ? '' : value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }
    }
