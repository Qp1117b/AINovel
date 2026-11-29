    // ║  模块 30：角色卡规范 / 自定义函数 / 接口契约                       ║
    // ║  CharacterCards — chara_card_v2 兼容层 + 函数调用 + 持久化           ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module CharacterCards
     * 参考 SillyTavern chara_card_v2 规范，保留兼容性字段，同时增加：
     *   - nc_profile：外观 / 声音 / 职能 / 绑定 Agent
     *   - functions：可注册的触发器函数（注入提示词、写变量、发事件、调用工具）
     *   - interface：对外暴露的稳定调用契约，供工作流与状态机使用
     *
     * 这个模块不依赖 DOM 之外的东西，可在 Node 沙箱中直接测试。
     */

    const CharacterCards = (() => {
        const STORAGE_KEY = 'novel_creator_character_cards_v1';
        const SPEC_NAME = 'chara_card_v2';
        const SPEC_VERSION = '2.0';

        const TRIGGERS = [
            { value: 'onEnter', label: '进入场景', description: '场景开始时注入角色状态' },
            { value: 'preGenerate', label: '生成前', description: '调用模型前补充约束' },
            { value: 'postGenerate', label: '生成后', description: '生成结束后抽取变量或校验' },
            { value: 'onChoice', label: '选择时', description: '玩家做出选择时修改状态' },
            { value: 'onSave', label: '存档时', description: '保存时快照角色状态' },
        ];

        const ACTIONS = [
            { value: 'injectPrompt', label: '注入提示词', payload: 'text: string' },
            { value: 'setVariable', label: '设置变量', payload: 'name: string, value: any' },
            { value: 'emitEvent', label: '发出事件', payload: 'event: string, data?: object' },
            { value: 'callTool', label: '调用工具', payload: 'tool: string, args?: object' },
        ];

        const ROLE_OPTIONS = [
            { value: 'protagonist', label: '主角' },
            { value: 'supporting', label: '配角' },
            { value: 'antagonist', label: '对手' },
            { value: 'narrator', label: '旁白' },
            { value: 'agent', label: 'Agent 绑定' },
        ];

        /** 对外接口契约：调用方只依赖这里定义的形状 */
        const INTERFACE = {
            version: '1.0',
            methods: [
                { name: 'normalizeCard', input: 'raw: object', output: 'card: object', description: '把任意输入补成完整角色卡' },
                { name: 'validateCard', input: 'card: object', output: '{ok, errors, warnings}', description: '规范与函数契约校验' },
                { name: 'buildCardContext', input: 'card: object, options?: object', output: '{system, snippet, variables, functions}', description: '生成可注入 Agent 的上下文' },
                { name: 'applyFunction', input: 'card: object, trigger: string, context: object', output: 'context: object', description: '执行某个触发器的全部函数' },
                { name: 'bindToAgent', input: 'card: object, agentKey: string', output: 'card: object', description: '绑定到工作流 Agent' },
                { name: 'exportCard / importCard', input: 'card | json', output: 'json | card', description: '导入导出（含扩展字段）' },
            ],
            events: TRIGGERS.map(trigger => trigger.value),
            actions: ACTIONS.map(action => action.value),
        };

        function str(value, fallback) {
            return typeof value === 'string' ? value : (fallback === undefined ? '' : fallback);
        }

        function arr(value) {
            return Array.isArray(value) ? value.slice() : [];
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function normalizeFunction(raw, index) {
            const source = record(raw);
            const id = str(source.id, `fn-${index + 1}`);
            return {
                id,
                name: str(source.name, id),
                trigger: TRIGGERS.some(item => item.value === source.trigger) ? source.trigger : 'onEnter',
                action: ACTIONS.some(item => item.value === source.action) ? source.action : 'injectPrompt',
                payload: record(source.payload),
                enabled: source.enabled !== false,
                note: str(source.note, ''),
            };
        }

        function defaultCard(name) {
            const title = str(name, '新角色') || '新角色';
            return {
                spec: SPEC_NAME,
                spec_version: SPEC_VERSION,
                name: title,
                description: '',
                personality: '',
                scenario: '',
                first_mes: '',
                mes_example: '',
                creator_notes: '',
                system_prompt: '',
                post_history_instructions: '',
                alternate_greetings: [],
                character_book: { entries: [] },
                tags: ['novel-creator'],
                creator: '',
                character_version: '1.0',
                extensions: {},
                nc_profile: {
                    role: 'supporting',
                    appearance: '',
                    voice: { model: '', timbre: '', speed: 1, volume: 0.9 },
                    visual: { artStyle: '', refImage: '', standing: '' },
                    bindings: [],
                    functions: [],
                    interface: { version: INTERFACE.version },
                },
            };
        }

        function normalizeCard(raw) {
            const source = record(raw);
            const base = defaultCard(source.name);
            const profile = record(source.nc_profile);
            const baseProfile = base.nc_profile;
            const functions = arr(profile.functions).map(normalizeFunction);
            const seen = new Set();
            const uniqueFunctions = functions.filter(fn => {
                if (seen.has(fn.id)) return false;
                seen.add(fn.id);
                return true;
            });
            return Object.assign(base, {
                spec: str(source.spec, SPEC_NAME),
                spec_version: str(source.spec_version, SPEC_VERSION),
                name: str(source.name, base.name) || base.name,
                description: str(source.description),
                personality: str(source.personality),
                scenario: str(source.scenario),
                first_mes: str(source.first_mes),
                mes_example: str(source.mes_example),
                creator_notes: str(source.creator_notes),
                system_prompt: str(source.system_prompt),
                post_history_instructions: str(source.post_history_instructions),
                alternate_greetings: arr(source.alternate_greetings).filter(item => typeof item === 'string'),
                character_book: record(source.character_book).entries ? source.character_book : base.character_book,
                tags: arr(source.tags).filter(item => typeof item === 'string'),
                creator: str(source.creator),
                character_version: str(source.character_version, '1.0'),
                extensions: record(source.extensions),
                nc_profile: Object.assign(baseProfile, {
                    role: ROLE_OPTIONS.some(item => item.value === profile.role) ? profile.role : baseProfile.role,
                    appearance: str(profile.appearance),
                    voice: Object.assign(baseProfile.voice, record(profile.voice)),
                    visual: Object.assign(baseProfile.visual, record(profile.visual)),
                    bindings: arr(profile.bindings).filter(item => typeof item === 'string'),
                    functions: uniqueFunctions,
                    interface: Object.assign(baseProfile.interface, record(profile.interface)),
                }),
            });
        }

        function validateCard(raw) {
            const card = normalizeCard(raw);
            const errors = [];
            const warnings = [];
            if (card.spec !== SPEC_NAME) errors.push(`spec 应为 "${SPEC_NAME}"，实际为 "${card.spec}"`);
            if (typeof card.spec_version !== 'string') errors.push('spec_version 应为字符串');
            if (!card.name.trim()) errors.push('name 不能为空');
            if (card.description.length < 20) warnings.push('description 少于 20 字，角色动机可能不够明确');
            if (!card.first_mes.trim()) warnings.push('first_mes 为空，首次出场会缺少台词');

            const seen = new Set();
            for (const fn of card.nc_profile.functions) {
                if (seen.has(fn.id)) errors.push(`函数 id 重复: ${fn.id}`);
                seen.add(fn.id);
                if (!fn.name.trim()) errors.push(`函数 ${fn.id} 缺少 name`);
                if (fn.action === 'setVariable' && !str(fn.payload.name).trim()) errors.push(`函数 ${fn.id} 需要 payload.name`);
                if (fn.action === 'injectPrompt' && !str(fn.payload.text).trim()) errors.push(`函数 ${fn.id} 需要 payload.text`);
                if (fn.action === 'callTool' && !str(fn.payload.tool).trim()) errors.push(`函数 ${fn.id} 需要 payload.tool`);
                if (fn.action === 'emitEvent' && !str(fn.payload.event).trim()) errors.push(`函数 ${fn.id} 需要 payload.event`);
            }
            return { ok: errors.length === 0, errors, warnings, card };
        }

        /**
         * 按指定触发器收集注入片段，供工作流在生成前拼接提示词。
         * 返回纯文本；没有匹配函数时返回空串。
         */
        function injectionFor(raw, trigger, prefix) {
            const card = normalizeCard(raw);
            const ctx = applyFunction(card, trigger, { prompt: '', variables: {}, events: [], toolCalls: [] });
            if (!ctx.prompt) return '';
            const label = prefix === undefined ? `【${card.name}·${trigger}补充】` : String(prefix);
            return `${label}\n${ctx.prompt}`;
        }

        /** 生成可注入 Agent 的上下文；不修改原卡 */
        function buildCardContext(raw, options) {
            const card = normalizeCard(raw);
            const opts = options || {};
            const maxChars = opts.maxChars === undefined ? 1200 : Math.max(100, Number(opts.maxChars) || 1200);
            const parts = [];
            parts.push(`【角色】${card.name}（${card.nc_profile.role}）`);
            if (card.description) parts.push(`设定：${card.description}`);
            if (card.personality) parts.push(`性格：${card.personality}`);
            if (card.nc_profile.appearance) parts.push(`外貌：${card.nc_profile.appearance}`);
            if (card.scenario) parts.push(`场景：${card.scenario}`);
            if (card.system_prompt) parts.push(`约束：${card.system_prompt}`);
            let snippet = parts.join('\n');
            if (snippet.length > maxChars) snippet = snippet.slice(0, maxChars) + '…';
            const variables = {};
            for (const fn of card.nc_profile.functions) {
                if (fn.action === 'setVariable' && fn.payload.name) variables[fn.payload.name] = fn.payload.value;
            }
            const functions = card.nc_profile.functions.map(fn => ({
                id: fn.id,
                trigger: fn.trigger,
                action: fn.action,
            }));
            return {
                cardId: card.name,
                system: card.system_prompt,
                snippet,
                variables,
                functions,
                bindings: card.nc_profile.bindings.slice(),
            };
        }

        /** 执行某个触发器的函数；context 会被就地更新并返回 */
        function applyFunction(raw, trigger, context) {
            const card = normalizeCard(raw);
            const ctx = context && typeof context === 'object' ? context : {};
            ctx.prompt = typeof ctx.prompt === 'string' ? ctx.prompt : '';
            ctx.variables = record(ctx.variables);
            ctx.events = Array.isArray(ctx.events) ? ctx.events : [];
            ctx.toolCalls = Array.isArray(ctx.toolCalls) ? ctx.toolCalls : [];
            for (const fn of card.nc_profile.functions) {
                if (!fn.enabled || fn.trigger !== trigger) continue;
                if (fn.action === 'injectPrompt') {
                    ctx.prompt += (ctx.prompt ? '\n' : '') + str(fn.payload.text);
                } else if (fn.action === 'setVariable' && fn.payload.name) {
                    ctx.variables[fn.payload.name] = fn.payload.value;
                } else if (fn.action === 'emitEvent') {
                    ctx.events.push({ event: fn.payload.event, data: fn.payload.data || {}, card: card.name });
                } else if (fn.action === 'callTool') {
                    ctx.toolCalls.push({ tool: fn.payload.tool, args: fn.payload.args || {}, card: card.name });
                }
            }
            return ctx;
        }

        function bindToAgent(raw, agentKey) {
            const card = normalizeCard(raw);
            if (agentKey && !card.nc_profile.bindings.includes(agentKey)) {
                card.nc_profile.bindings.push(agentKey);
            }
            return card;
        }

        function exportCard(raw) {
            return JSON.stringify(normalizeCard(raw), null, 2);
        }

        function importCard(json) {
            const parsed = typeof json === 'string' ? JSON.parse(json) : json;
            return normalizeCard(parsed);
        }

        function loadCards() {
            try {
                if (typeof localStorage === 'undefined') return [];
                const raw = localStorage.getItem(STORAGE_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed.map(normalizeCard) : [];
            } catch (_) {
                return [];
            }
        }

        function saveCards(cards) {
            try {
                if (typeof localStorage === 'undefined') return false;
                const list = (Array.isArray(cards) ? cards : []).map(normalizeCard);
                localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
                return true;
            } catch (_) {
                return false;
            }
        }

        function cardsForRole(cards, role) {
            return (Array.isArray(cards) ? cards : []).filter(card => normalizeCard(card).nc_profile.role === role);
        }

        function cardsForAgent(cards, agentKey) {
            return (Array.isArray(cards) ? cards : []).filter(card => normalizeCard(card).nc_profile.bindings.includes(agentKey));
        }

        return {
            STORAGE_KEY,
            SPEC_NAME,
            SPEC_VERSION,
            TRIGGERS,
            ACTIONS,
            ROLE_OPTIONS,
            INTERFACE,
            defaultCard,
            normalizeCard,
            validateCard,
            buildCardContext,
            injectionFor,
            applyFunction,
            bindToAgent,
            exportCard,
            importCard,
            loadCards,
            saveCards,
            cardsForRole,
            cardsForAgent,
        };
    })();
