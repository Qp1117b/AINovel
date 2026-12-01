    // ║  模块 24：全局暴露与初始化                                        ║
    // ║  window.NovelCreator / baseInit / 启动守卫                       ║
    // ║  入口：baseInit() → injectStyles → Storage.init → UI.createPanel ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /** @module Init — window.NovelCreator 暴露 + baseInit 启动守卫 */

    // ==================== 全局暴露 ====================

    window.NovelCreator = {
        version: CONFIG.VERSION,

        /** 主面板 UI 对象（切换视图、打开面板等） */
        ui: (typeof UI !== 'undefined') ? UI : null,

        /** 从控制台载入配置对象；返回是否成功 */
        loadConfig: (json, fileName, fileSize) => loadConfigFromJson(json, fileName || 'console.json', fileSize || 0),

        /** 打开主面板（默认强制重新检测，不会被上次失败状态挡住） */
        openPanel: (force = true) => openPanelWithCheck(force),

        /** 运行时配置（只读查看用，修改请走 loadConfig） */
        config: (typeof CONFIG !== 'undefined') ? CONFIG : null,

        // Agent 工坊入口
        openAgentWorkshop: () => {
            if (typeof AgentWorkshop !== 'undefined') {
                const workshop = new AgentWorkshop();
                workshop.openWorkshop();
                return workshop;
            }
            Notify.error('Agent 工坊模块未加载');
            return null;
        },

        // ===== 专业工作室 =====
        openStudio: (view) => {
            if (typeof StudioPanel === 'undefined') {
                Notify.error('专业工作室模块未加载');
                return null;
            }
            const target = typeof view === 'string' ? view : 'formats';
            const panel = document.getElementById(CONFIG.UI.panelId);
            if (panel && typeof UI !== 'undefined' && UI.switchView) {
                UI.switchView(target);
                return UI._studioPanel || window.NCStudio || null;
            }
            if (!window.NCStudio) window.NCStudio = new StudioPanel();
            window.NCStudio.tab = target;
            return window.NCStudio.open();
        },

        /** 配置兼容层：迁移报告与归一化 */
        configCompat: (typeof ConfigCompat !== 'undefined') ? ConfigCompat : null,

        /** 六形态底层能力：规格 / 质量 / 审计 / 门禁，可在控制台直接调用 */
        formats: (typeof FormatSystem !== 'undefined') ? FormatSystem : null,

        /** 六形态要素对齐与内容质量 */
        elements: (typeof FormElements !== 'undefined') ? FormElements : null,

        /** 形态初始属性 → 生成 API 参数 */
        mediaBridge: (typeof FormatMediaBridge !== 'undefined') ? FormatMediaBridge : null,

        /** 长上下文预算装配 */
        contextBudget: (typeof ContextBudget !== 'undefined') ? ContextBudget : null,

        /** Galgame 舞台时间线 / 视频分镜与字幕 */
        runtime: (typeof RuntimeStages !== 'undefined') ? RuntimeStages : null,

        /** Galgame 独立播放器 / 视频分镜交付包 */
        stageExport: (typeof StageExport !== 'undefined') ? StageExport : null,

        /** 视频 API 生成调度 */
        videoGenerator: (typeof VideoGenerator !== 'undefined') ? VideoGenerator : null,

        /** TTS 语音生成与角色卡音色桥接 */
        audioGenerator: (typeof AudioGenerator !== 'undefined') ? AudioGenerator : null,

        /** 互动小说 / 游戏运行时 */
        gameRuntime: (typeof GameRuntime !== 'undefined') ? GameRuntime : null,

        /** 游戏形态：Godot 4 场景骨架导出 */
        godotExport: (typeof GodotExport !== 'undefined') ? GodotExport : null,

        /** 成书导出（TXT / Markdown / HTML / EPUB） */
        bookExport: (typeof BookExport !== 'undefined') ? BookExport : null,

        /** 形态内容质量：真实媒体/演出/游戏结构还原与评分 */
        contentQuality: (typeof ContentQuality !== 'undefined') ? ContentQuality : null,

        /** 生成资产登记：把 IndexedDB 产物回灌到质量审计与导出 */
        assetRegistry: (typeof AssetRegistry !== 'undefined') ? AssetRegistry : null,

        /** 角色卡规范与函数接口 */
        cards: (typeof CharacterCards !== 'undefined') ? CharacterCards : null,

        /** 工作流 DAG 规范 */
        workflow: (typeof WorkflowSpec !== 'undefined') ? WorkflowSpec : null,

        /** 按 DAG 规范执行的引擎（串并行 / map-reduce / switch / reuse） */
        workflowRunner: (typeof WorkflowRunner !== 'undefined') ? WorkflowRunner : null,

        /** 创建一条可暂停、可取消、可续跑的工作流执行器 */
        createWorkflowRunner: (spec, options) => {
            if (typeof WorkflowRunner === 'undefined') return null;
            return WorkflowRunner.create(spec, options);
        },

        /** 轻量状态机 */
        stateMachine: (typeof StateMachine !== 'undefined') ? StateMachine : null,

        /** 真实执行控制：阶段事件 / 暂停门 / 断点续跑 */
        executionControl: (typeof ExecutionControl !== 'undefined') ? ExecutionControl : null,

        /** 从最近检查点恢复当前章节工作流 */
        resumeExecution: async () => {
            if (typeof ExecutionControl === 'undefined' || typeof Workflow === 'undefined') return null;
            const info = ExecutionControl.checkpointInfo();
            if (!info.exists) {
                if (typeof Notify !== 'undefined' && Notify.warning) Notify.warning('没有可恢复的检查点');
                return null;
            }
            const chapters = (typeof Storage !== 'undefined') ? Storage.loadChapters() : [];
            const chapter = chapters.length > 0 ? Math.max(...chapters.map(item => item.num)) + 1 : 1;
            if (info.chapter !== chapter) {
                if (typeof Notify !== 'undefined' && Notify.error) Notify.error(`检查点是第 ${info.chapter} 章，当前是第 ${chapter} 章`);
                return null;
            }
            WORKFLOW_STATE.studioResume = true;
            return Workflow.executeOneChapter();
        },

        /** 创建一条不依赖酒馆的小说流程机 */
        createNovelMachine: (context) => {
            if (typeof StateMachine === 'undefined') return null;
            return StateMachine.interpret(StateMachine.buildNovelMachine({ context }));
        },

        /**
         * 生成前提示词拼装器：把六形态规格 + 角色卡函数 + 自定义 note 合成一段约束。
         * 调用方可把它加到任意 Agent 的 prompt 前面，让面板里的设置真正影响生成。
         */
        buildGenerationContext: (format, options) => {
            const opts = options || {};
            const formatSpec = (typeof FormatSystem !== 'undefined' && FormatSystem)
                ? FormatSystem.formatPrompt(FormatSystem.loadProfiles()[format], format, { note: opts.note })
                : '';
            const sections = [];
            if (formatSpec) sections.push({ id: 'format-spec', priority: 0, content: formatSpec, required: true });
            if (typeof CharacterCards !== 'undefined' && Array.isArray(opts.cards)) {
                opts.cards.forEach((card, index) => {
                    const text = CharacterCards.injectionFor(card, opts.trigger || 'preGenerate');
                    if (text) sections.push({ id: `card-${index}`, priority: 10 + index, content: text, required: false });
                });
            }
            if (typeof ContextBudget !== 'undefined' && opts.maxTokens) {
                return ContextBudget.assemble(sections, opts.maxTokens);
            }
            return {
                text: sections.map(section => section.content).join('\n\n'),
                report: null,
            };
        },

        /** 统一资源与路由底层能力 */
        resources: (typeof ResourceHub !== 'undefined') ? ResourceHub : null,

        /** 创建独立路由器，供脚本/自动化调用 */
        createRouter: (overrides) => {
            if (typeof ResourceHub === 'undefined') return null;
            return ResourceHub.createRouter(CONFIG.apiConfigs, overrides);
        },

        /** 用当前章节跑一次确定性审计，不打开面板 */
        auditChapters: (chapters) => {
            if (typeof FormatSystem === 'undefined') return null;
            const list = chapters || (typeof Storage !== 'undefined' && Storage.loadChapters ? Storage.loadChapters() : []);
            const graph = FormatSystem.chaptersToGraph(list, { title: 'NovelCreator.auditChapters' });
            const profiles = FormatSystem.loadProfiles();
            const audit = FormatSystem.auditChapterFormats(graph, [], profiles);
            const policies = {};
            for (const id of FormatSystem.FORMAT_IDS) policies[id] = profiles[id].gate;
            return { graph, audit, gate: FormatSystem.evaluateFormatGate(audit, { policies }) };
        },
    };

    // 主初始化函数
    async function baseInit() {

        injectStyles();

        let ready = false;
        for (let i = 0; i < 60; i++) {
            try {
                API.getContext();
                ready = true;
                break;
            } catch (_) {
                await API.sleep(1000);
            }
        }
        if (!ready) {
            Notify.error('无法获取 SillyTavern 上下文', '初始化失败');
            return;
        }

        const helperKeys = ['getWorldbook', 'updateWorldbookWith', 'triggerSlash', 'stopAllGeneration', 'generate'];
        let helperReady = false;
        for (let i = 0; i < 60; i++) {
            if (typeof TavernHelper !== 'undefined' && helperKeys.every(k => typeof TavernHelper[k] === 'function')) {
                helperReady = true;
                break;
            }
            await API.sleep(1000);
        }
        if (!helperReady) {
            Notify.error('酒馆助手 (TavernHelper) 未正确加载', '初始化失败');
            return;
        }

        try {
            const saved = localStorage.getItem(CONFIG.TOKEN_STATS_KEY);
            if (saved) WORKFLOW_STATE.tokenStats = JSON.parse(saved);
        } catch (_) {
            // localStorage 损坏或不可用，使用默认 tokenStats，不影响启动
        }

        // 加载保存的预选状态（此时可能为空）
        const savedSelection = Storage.loadSelectionState();
        WORKFLOW_STATE.selectionState = { ...WORKFLOW_STATE.selectionState, ...savedSelection };

        // 在 baseInit 中，找到 Storage.init 调用之后（约第9800行）
        try {
            await Storage.init();
        } catch (e) {
            console.error('[Storage] 初始化失败，但仍尝试继续', e);
            HISTORY_CACHE = { chapters: [], lastUpdate: Date.now() };
        }

        try {
            await MappingManager.loadAll();

        } catch (e) {
            console.error('[baseInit] 加载映射表失败', e);
        }

        const settings = Storage.loadSettings();
        WORKFLOW_STATE.currentProfile = settings.profile || 'standard';

        WORKFLOW_STATE.autoMode = Storage.loadAutoMode();

        if (!CONFIG.AGENTS || typeof CONFIG.AGENTS !== 'object') {
            CONFIG.AGENTS = {};
        }

        if (!WORKFLOW_STATE.isRunning) {
            AgentStateManager.init(); // 未运行时重置为idle
        } else {
            // 运行时保留现有状态，但确保所有配置中的agent都有状态（防止遗漏）
            for (const key of Object.keys(CONFIG.AGENTS)) {
                if (AgentStateManager.states[key] === undefined) {
                    AgentStateManager.states[key] = 'idle';
                }
            }
        }

        UI.createFloatButton();
        localStorage.removeItem(CONFIG.SETTINGS_KEY);  // 清除保存的设置

        Notify.success(`${CONFIG.NAME} v${CONFIG.VERSION} 已加载，请先加载配置文件`, '', { timeOut: 2000 });
    }

    if (!window.__novelCreatorInit) {
        window.__novelCreatorInit = true;
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', baseInit);
        } else {
            setTimeout(baseInit, 100);
        }
    }
