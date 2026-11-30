    // ║  模块 38：执行控制                                                ║
    // ║  ExecutionControl — 状态机桥接 / 阶段事件 / 暂停门 / 断点续跑      ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module ExecutionControl
     *
     * 把 StateMachine 接到旧版 Workflow.executeWorkflow 的真实阶段循环上：
     *   - 每个阶段/Agent 的边界都会驱动 actor 并写入事件日志
     *   - waitForGate() 在 Agent 开始前形成暂停门，支持暂停/继续/终止
     *   - 检查点写入 localStorage，记录已完成阶段、Agent 输出与章节开始时的状态书快照
     *   - 恢复时按签名校验章节与 Agent 配置，跳过已完成 Agent，并把输出/状态书还原到中断处
     *
     * 不依赖 DOM、TavernHelper 或任何网络 API；所有外部副作用由调用方提供。
     */

    const ExecutionControl = (() => {
        const CHECKPOINT_KEY = 'novelCreator.executionCheckpoint.v1';
        const MAX_JOURNAL = 100;
        const MAX_SNAPSHOT_CHARS = 900000;
        const MAX_CHECKPOINT_CHARS = 1800000;

        let actor = null;
        let run = null;
        let paused = false;
        let aborted = false;
        let gateWaiters = [];
        let journal = [];
        let lastCheckpoint = null;
        let listener = null;
        const warnings = [];

        function hasStateMachine() {
            return typeof StateMachine !== 'undefined' && StateMachine && typeof StateMachine.createMachine === 'function';
        }

        function storage() {
            try {
                if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
            } catch (_) {
                // 隐私模式可能直接抛错
            }
            return null;
        }

        function text(value, fallback) {
            if (typeof value === 'string') return value;
            if (value === null || value === undefined) return fallback || '';
            return String(value);
        }

        function number(value, fallback) {
            const parsed = typeof value === 'number' ? value : Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        }

        function pushWarning(message) {
            warnings.push(message);
            if (warnings.length > 20) warnings.shift();
        }

        function normalizeStage(source) {
            const item = source && typeof source === 'object' ? source : {};
            const agents = Array.isArray(item.agents) ? item.agents.map((key) => text(key)).filter(Boolean) : [];
            return {
                stage: number(item.stage, 0),
                name: text(item.name, `阶段 ${number(item.stage, 0)}`),
                mode: item.mode === 'parallel' ? 'parallel' : 'serial',
                agents: [...new Set(agents)].sort(),
                done: Boolean(item.done),
            };
        }

        function signatureOf(agents, stages) {
            const agentPart = [...new Set((Array.isArray(agents) ? agents : []).map((key) => text(key)))].sort().join(',');
            const stagePart = (Array.isArray(stages) ? stages : [])
                .map(normalizeStage)
                .map((stage) => `${stage.stage}:${stage.mode}:${stage.agents.join('+')}`)
                .join(';');
            return `${agentPart}|${stagePart}`;
        }

        // ==================== 状态机定义 ====================

        function createExecutionMachine(context) {
            const patch = (fn) => ({ type: 'assign', assign: fn });
            const complete = (list, key) => list.includes(key) ? list : [...list, key];
            return StateMachine.createMachine({
                id: 'novel-execution',
                initial: 'idle',
                context: Object.assign({
                    chapter: 0,
                    format: 'text',
                    stage: 0,
                    stageName: '',
                    mode: 'serial',
                    agent: '',
                    agentVisits: 0,
                    completedStages: [],
                    completedAgents: [],
                    resumed: false,
                    message: '',
                }, context || {}),
                states: {
                    idle: {
                        on: {
                            START: { target: 'preflight', actions: patch(() => ({ message: '开始预检' })) },
                        },
                    },
                    preflight: {
                        on: {
                            OK: { target: 'planning', actions: patch(() => ({ message: '预检通过' })) },
                            FAIL: { target: 'error', actions: patch((ctx, event) => ({ message: text(event && event.message, '预检失败') })) },
                            ABORT: { target: 'aborted', actions: patch(() => ({ message: '已终止' })) },
                        },
                    },
                    planning: {
                        on: {
                            READY: { target: 'generating', actions: patch(() => ({ message: '进入阶段执行' })) },
                            RESTORE: {
                                target: 'planning',
                                actions: patch((ctx, event) => ({
                                    completedStages: Array.isArray(event.completedStages) ? event.completedStages : ctx.completedStages,
                                    completedAgents: Array.isArray(event.completedAgents) ? event.completedAgents : ctx.completedAgents,
                                    message: '从检查点恢复',
                                })),
                            },
                            FAIL: { target: 'error', actions: patch((ctx, event) => ({ message: text(event && event.message, '计划失败') })) },
                            ABORT: { target: 'aborted' },
                        },
                    },
                    generating: {
                        on: {
                            STAGE_START: {
                                target: 'generating',
                                actions: patch((ctx, event) => ({
                                    stage: number(event && event.stage, ctx.stage),
                                    stageName: text(event && event.name, ctx.stageName),
                                    mode: text(event && event.mode, ctx.mode),
                                    agent: '',
                                    message: `进入阶段 ${text(event && event.name, '')}`,
                                })),
                            },
                            AGENT_START: {
                                target: 'generating',
                                actions: patch((ctx, event) => ({
                                    agent: text(event && event.agent),
                                    agentVisits: ctx.agentVisits + 1,
                                    message: `执行 ${text(event && event.agent)}`,
                                })),
                            },
                            AGENT_DONE: {
                                target: 'generating',
                                actions: patch((ctx, event) => ({
                                    agent: '',
                                    completedAgents: complete(ctx.completedAgents, text(event && event.agent)),
                                    message: `${text(event && event.agent)} 完成`,
                                })),
                            },
                            STAGE_DONE: {
                                target: 'generating',
                                actions: patch((ctx, event) => ({
                                    completedStages: complete(ctx.completedStages, number(event && event.stage, ctx.stage)),
                                    agent: '',
                                    message: `阶段 ${number(event && event.stage, ctx.stage)} 完成`,
                                })),
                            },
                            RESTORE: {
                                target: 'generating',
                                actions: patch((ctx, event) => ({
                                    completedStages: Array.isArray(event.completedStages) ? event.completedStages : ctx.completedStages,
                                    completedAgents: Array.isArray(event.completedAgents) ? event.completedAgents : ctx.completedAgents,
                                    message: '从检查点恢复',
                                })),
                            },
                            PAUSE: { target: 'paused', actions: patch(() => ({ message: '暂停' })) },
                            ALL_DONE: { target: 'saving', actions: patch(() => ({ message: '全部阶段完成' })) },
                            FAIL: { target: 'error', actions: patch((ctx, event) => ({ message: text(event && event.message, '执行失败') })) },
                            ABORT: { target: 'aborted', actions: patch(() => ({ message: '已终止' })) },
                        },
                    },
                    paused: {
                        on: {
                            RESUME: { target: 'generating', actions: patch(() => ({ message: '继续执行' })) },
                            ABORT: { target: 'aborted', actions: patch(() => ({ message: '已终止' })) },
                            FAIL: { target: 'error', actions: patch((ctx, event) => ({ message: text(event && event.message, '执行失败') })) },
                        },
                    },
                    saving: {
                        on: {
                            SAVED: { target: 'done', actions: patch(() => ({ message: '章节已保存' })) },
                            FAIL: { target: 'error', actions: patch((ctx, event) => ({ message: text(event && event.message, '保存失败') })) },
                            ABORT: { target: 'aborted' },
                        },
                    },
                    error: {
                        on: {
                            RETRY: { target: 'planning', actions: patch(() => ({ message: '重试' })) },
                            ABORT: { target: 'aborted' },
                        },
                    },
                    done: {
                        on: { RESET: { target: 'idle', actions: patch(() => ({ message: '就绪' })) } },
                    },
                    aborted: {
                        on: { RESET: { target: 'idle', actions: patch(() => ({ message: '就绪' })) } },
                    },
                },
            });
        }

        function attachListener(instance) {
            instance.subscribe((snapshot, meta) => {
                const event = meta && meta.event ? meta.event.type : 'SNAPSHOT';
                journal.push({
                    at: Date.now(),
                    event,
                    from: meta ? meta.from : null,
                    state: snapshot.value,
                    status: snapshot.status,
                });
                if (journal.length > MAX_JOURNAL) journal.shift();
                if (typeof listener === 'function') {
                    try { listener(snapshot, meta); } catch (_) { /* UI 刷新失败不影响执行 */ }
                }
            });
        }

        // ==================== 检查点 ====================

        function loadCheckpoint() {
            const store = storage();
            if (!store) return null;
            try {
                const raw = store.getItem(CHECKPOINT_KEY);
                if (!raw) return null;
                const data = JSON.parse(raw);
                if (!data || data.version !== 1) return null;
                if (!Number.isFinite(data.chapter) || typeof data.signature !== 'string') return null;
                if (!Array.isArray(data.stages) || !Array.isArray(data.agents)) return null;
                return data;
            } catch (error) {
                pushWarning(`检查点读取失败：${error.message}`);
                return null;
            }
        }

        function saveCheckpoint() {
            if (!run) return null;
            const data = {
                version: 1,
                chapter: run.chapter,
                format: run.format,
                signature: run.signature,
                agents: run.agents.slice(),
                stages: run.stages.map((stage) => Object.assign({}, stage)),
                completedAgents: (run.completedAgents || []).slice(),
                completedStages: run.stages.filter((stage) => stage.done).map((stage) => stage.stage),
                outputs: Object.assign({}, run.outputs || {}),
                snapshot: run.snapshot || null,
                actor: actor ? actor.serialize() : null,
                updatedAt: Date.now(),
            };
            const store = storage();
            if (!store) {
                pushWarning('当前环境没有 localStorage，检查点仅保存在内存中');
                lastCheckpoint = data;
                return data;
            }
            let serialized = JSON.stringify(data);
            if (serialized.length > MAX_CHECKPOINT_CHARS && data.snapshot) {
                data.snapshot = null;
                data.snapshotOmitted = true;
                serialized = JSON.stringify(data);
                pushWarning('状态书快照过大，检查点已省略快照（输出与进度仍保留）');
            }
            if (serialized.length > MAX_CHECKPOINT_CHARS) {
                const outputs = {};
                for (const [key, value] of Object.entries(data.outputs)) {
                    const piece = text(value);
                    outputs[key] = piece.length > 80000 ? `${piece.slice(0, 80000)}\n…（已截断）` : piece;
                }
                data.outputs = outputs;
                serialized = JSON.stringify(data);
                pushWarning('输出过大，检查点中的长输出已截断');
            }
            try {
                store.setItem(CHECKPOINT_KEY, serialized);
                lastCheckpoint = data;
            } catch (error) {
                pushWarning(`检查点写入失败：${error.message}`);
                lastCheckpoint = data;
            }
            return data;
        }

        function clearCheckpoint() {
            lastCheckpoint = null;
            const store = storage();
            if (!store) return;
            try { store.removeItem(CHECKPOINT_KEY); } catch (_) { /* 忽略 */ }
        }

        function checkpointInfo() {
            const data = lastCheckpoint || loadCheckpoint();
            if (!data) return { exists: false, canResume: false };
            const totalAgents = data.agents.length;
            const doneAgents = (data.completedAgents || []).length;
            return {
                exists: true,
                chapter: data.chapter,
                format: text(data.format, 'text'),
                agents: data.agents.slice(),
                stages: Array.isArray(data.stages) ? data.stages.map(normalizeStage) : [],
                completedAgents: (data.completedAgents || []).slice(),
                completedStages: (data.completedStages || []).slice(),
                totalAgents,
                totalStages: Array.isArray(data.stages) ? data.stages.length : 0,
                doneAgents,
                percent: totalAgents > 0 ? Math.round((doneAgents / totalAgents) * 100) : 0,
                updatedAt: data.updatedAt || 0,
                signature: data.signature,
                hasSnapshot: Boolean(data.snapshot),
                hasOutputs: Boolean(data.outputs && Object.keys(data.outputs).length > 0),
                canResume: Boolean(data.outputs && Object.keys(data.outputs).length > 0),
                warnings: warnings.slice(-5),
            };
        }

        /** 开始真正执行前调用：校验检查点是否属于当前章节和 Agent 组合 */
        function consumeResume(chapter, agents, stages) {
            const data = loadCheckpoint();
            if (!data) return null;
            if (data.chapter !== number(chapter, 0)) return null;
            const expected = signatureOf(agents, stages);
            if (data.signature !== expected) return null;
            lastCheckpoint = data;
            return {
                chapter: data.chapter,
                outputs: Object.assign({}, data.outputs || {}),
                snapshot: data.snapshot || null,
                completedAgents: (data.completedAgents || []).slice(),
                completedStages: (data.completedStages || []).slice(),
            };
        }

        // ==================== 执行控制 ====================

        function beginRun(options) {
            if (!hasStateMachine()) return null;
            const opts = options || {};
            const chapter = number(opts.chapter, 1);
            const agents = Array.isArray(opts.agents) ? opts.agents.map((key) => text(key)) : [];
            const stages = Array.isArray(opts.stages) ? opts.stages.map(normalizeStage) : [];
            const resumeData = opts.resume ? (lastCheckpoint || consumeResume(chapter, agents, stages)) : null;

            run = {
                chapter,
                agents: [...new Set(agents)],
                stages: stages.map((stage) => Object.assign({}, stage, { agents: stage.agents.slice() })),
                format: text(opts.format, 'text'),
                signature: signatureOf(agents, stages),
                outputs: {},
                snapshot: opts.snapshot || null,
                completedAgents: resumeData ? resumeData.completedAgents.slice() : [],
                startedAt: Date.now(),
                updatedAt: Date.now(),
                resumed: Boolean(resumeData),
            };
            if (resumeData && resumeData.outputs) run.outputs = Object.assign({}, resumeData.outputs);
            if (resumeData && resumeData.snapshot) run.snapshot = resumeData.snapshot;
            if (resumeData) {
                for (const stage of run.stages) {
                    if (resumeData.completedStages.includes(stage.stage)) stage.done = true;
                }
            }

            paused = false;
            aborted = false;
            gateWaiters = [];
            journal = [];

            actor = StateMachine.interpret(createExecutionMachine({
                chapter,
                format: run.format,
                resumed: run.resumed,
                totalStages: run.stages.length,
                totalAgents: run.agents.length,
                completedStages: resumeData ? resumeData.completedStages.slice() : [],
                completedAgents: resumeData ? resumeData.completedAgents.slice() : [],
            }));
            attachListener(actor);
            actor.start();
            actor.send({ type: 'START' });
            actor.send({ type: 'OK' });
            actor.send({ type: 'READY' });
            if (resumeData) {
                actor.send({
                    type: 'RESTORE',
                    completedStages: resumeData.completedStages,
                    completedAgents: resumeData.completedAgents,
                });
            }
            saveCheckpoint();
            return snapshot();
        }

        function releaseGate() {
            const waiters = gateWaiters;
            gateWaiters = [];
            for (const waiter of waiters) {
                if (aborted) waiter.reject(new Error(waiter.reason || '用户终止执行'));
                else waiter.resolve();
            }
        }

        function waitForGate(agentKey, shouldAbort, errorFactory) {
            const makeError = (message) => {
                if (typeof errorFactory === 'function') {
                    try { return errorFactory(message); } catch (_) { /* 退回通用错误 */ }
                }
                return new Error(message);
            };
            if (aborted) return Promise.reject(makeError('用户终止执行'));
            if (typeof shouldAbort === 'function' && shouldAbort()) {
                abort('用户中断');
                return Promise.reject(makeError('用户终止执行'));
            }
            if (!paused) return Promise.resolve();
            return new Promise((resolve, reject) => {
                gateWaiters.push({
                    agentKey: text(agentKey),
                    resolve,
                    reject: (reason) => reject(makeError(reason || '用户终止执行')),
                });
            });
        }

        function pause() {
            if (!actor || aborted) return snapshot();
            if (actor.value === 'done' || actor.value === 'aborted' || actor.value === 'error') return snapshot();
            paused = true;
            actor.send({ type: 'PAUSE' });
            saveCheckpoint();
            return snapshot();
        }

        function resume() {
            if (!actor) return snapshot();
            paused = false;
            if (actor.value === 'paused') actor.send({ type: 'RESUME' });
            releaseGate();
            saveCheckpoint();
            return snapshot();
        }

        function abort(reason) {
            aborted = true;
            paused = false;
            if (actor) actor.send({ type: 'ABORT' });
            for (const waiter of gateWaiters) waiter.reject(new Error(text(reason, '用户终止执行')));
            gateWaiters = [];
            if (run) {
                run.updatedAt = Date.now();
                saveCheckpoint();
            }
            return snapshot();
        }

        function stageStart(stage, name, mode) {
            if (!actor) return;
            actor.send({ type: 'STAGE_START', stage, name, mode });
        }

        function agentStart(agentKey) {
            if (!actor) return;
            actor.send({ type: 'AGENT_START', agent: agentKey });
        }

        function agentDone(agentKey) {
            if (!run) return;
            const key = text(agentKey);
            if (key && !run.completedAgents.includes(key)) run.completedAgents.push(key);
            run.updatedAt = Date.now();
            if (actor) actor.send({ type: 'AGENT_DONE', agent: key });
            saveCheckpoint();
        }

        function stageDone(stage) {
            if (!run) return;
            const numberStage = number(stage, 0);
            const definition = run.stages.find((item) => item.stage === numberStage);
            if (definition) definition.done = true;
            run.updatedAt = Date.now();
            if (actor) actor.send({ type: 'STAGE_DONE', stage: numberStage });
            saveCheckpoint();
        }

        function shouldSkipStage(stage) {
            if (!run || !run.resumed) return false;
            const numberStage = number(stage, 0);
            const definition = run.stages.find((item) => item.stage === numberStage);
            if (!definition) return false;
            return definition.done || definition.agents.every((key) => run.completedAgents.includes(key));
        }

        function shouldSkipAgent(stage, agentKey) {
            if (!run || !run.resumed) return false;
            return run.completedAgents.includes(text(agentKey));
        }

        function syncOutputs(outputs) {
            if (!run) return;
            const source = outputs && typeof outputs === 'object' ? outputs : {};
            const safe = {};
            for (const [key, value] of Object.entries(source)) {
                if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') safe[key] = value;
                else {
                    try { safe[key] = JSON.stringify(value); } catch (_) { safe[key] = ''; }
                }
            }
            run.outputs = safe;
            run.updatedAt = Date.now();
            saveCheckpoint();
        }

        function allDone() {
            if (actor) actor.send({ type: 'ALL_DONE' });
        }

        function saved() {
            if (actor) actor.send({ type: 'SAVED' });
            clearCheckpoint();
        }

        function fail(message) {
            if (actor) actor.send({ type: 'FAIL', message: text(message, '执行失败') });
            if (run) {
                run.updatedAt = Date.now();
                saveCheckpoint();
            }
        }

        function finish(options) {
            const opts = options || {};
            if (!run) return snapshot();
            run.updatedAt = Date.now();
            if (opts.discarded || opts.aborted) {
                abort('章节已废弃');
                clearCheckpoint();
            } else if (actor && !['done', 'aborted', 'error'].includes(actor.value)) {
                // 正常退出但没走到 saved()：保留检查点，允许下一次恢复
                saveCheckpoint();
            }
            return snapshot();
        }

        function reset() {
            clearCheckpoint();
            actor = null;
            run = null;
            paused = false;
            aborted = false;
            gateWaiters = [];
            journal = [];
            lastCheckpoint = null;
        }

        function snapshot() {
            const snap = actor ? actor.getSnapshot() : null;
            const context = snap ? snap.context : {};
            const totalAgents = run ? run.agents.length : (context.totalAgents || 0);
            const totalStages = run ? run.stages.length : (context.totalStages || 0);
            const doneAgents = Array.isArray(context.completedAgents) ? context.completedAgents.length : 0;
            const doneStages = Array.isArray(context.completedStages) ? context.completedStages.length : 0;
            return {
                active: Boolean(actor),
                state: snap ? snap.value : 'idle',
                status: snap ? snap.status : 'ready',
                context,
                paused,
                aborted,
                availableEvents: actor ? actor.availableEvents.slice() : [],
                progress: {
                    totalAgents,
                    doneAgents,
                    totalStages,
                    doneStages,
                    percent: totalAgents > 0 ? Math.round((doneAgents / totalAgents) * 100) : 0,
                },
                journal: journal.slice(-40),
                checkpoint: checkpointInfo(),
                run: run ? {
                    chapter: run.chapter,
                    format: run.format,
                    resumed: run.resumed,
                    startedAt: run.startedAt,
                    updatedAt: run.updatedAt,
                } : null,
                warnings: warnings.slice(-5),
            };
        }

        return {
            CHECKPOINT_KEY,
            setListener(fn) { listener = typeof fn === 'function' ? fn : null; },
            isAvailable: hasStateMachine,
            signatureOf,
            beginRun,
            waitForGate,
            pause,
            resume,
            abort,
            stageStart,
            agentStart,
            agentDone,
            stageDone,
            shouldSkipStage,
            shouldSkipAgent,
            syncOutputs,
            allDone,
            saved,
            fail,
            finish,
            consumeResume,
            loadCheckpoint,
            saveCheckpoint,
            clearCheckpoint,
            checkpointInfo,
            snapshot,
            getJournal: () => journal.slice(),
            reset,
        };
    })();
