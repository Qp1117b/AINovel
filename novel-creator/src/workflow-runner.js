    // ║  模块 39：工作流执行器                                            ║
    // ║  WorkflowRunner — 按 spec 真实执行 serial/parallel/map/reduce/switch/reuse ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module WorkflowRunner
     *
     * WorkflowSpec 负责“描述与排程”，WorkflowRunner 负责“按描述执行”。
     * 参考 Temporal / GitHub Actions / Airflow 的执行语义：
     *   - 拓扑层级驱动，serial 层内顺序执行，parallel 层受并发池限制
     *   - map 扇出、reduce 汇总、switch 按变量跳过未选分支、reuse 先展开模板
     *   - 每阶段独立 retries + timeout，onError 支持 abort / skip / fallback
     *   - 暂停门、取消、事件日志、已完成阶段续跑
     *
     * 执行器不认识酒馆 API：具体工作通过 handler({ stage, item, index, input, context, signal }) 回调。
     */

    const WorkflowRunner = (() => {

        function num(value, fallback, min, max) {
            const parsed = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, parsed));
        }

        function create(raw, options) {
            const opts = options || {};
            const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
            const sleep = typeof opts.sleep === 'function' ? opts.sleep : (ms) => new Promise(resolve => setTimeout(resolve, ms));
            const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;

            const expanded = (typeof WorkflowSpec !== 'undefined')
                ? WorkflowSpec.expandSpec(raw || {})
                : { stages: [], defaults: {}, name: '', id: 'workflow' };
            const validation = (typeof WorkflowSpec !== 'undefined')
                ? WorkflowSpec.validateSpec(expanded)
                : { ok: false, errors: ['WorkflowSpec 未加载'], warnings: [], levels: [] };
            const validationErrors = validation.errors.slice();
            const spec = validation.spec || expanded;
            const stages = Array.isArray(spec.stages) ? spec.stages : [];
            const byId = new Map(stages.map(stage => [stage.id, stage]));
            const levels = validation.levels || [];
            const defaults = spec.defaults && typeof spec.defaults === 'object' ? spec.defaults : {};
            const concurrency = num(defaults.concurrency, 2, 1, 16);

            const ctx = {
                vars: Object.assign({}, opts.vars || {}),
                results: Object.assign({}, opts.results || {}),
                outputs: Object.assign({}, opts.outputs || {}),
                errors: [],
                journal: [],
                currentStage: '',
                startedAt: 0,
                endedAt: 0,
                status: 'ready',
            };
            const completed = new Set(Array.isArray(opts.completed) ? opts.completed : []);
            const skipped = new Set(Array.isArray(opts.skipped) ? opts.skipped : []);
            let status = 'ready';
            let paused = false;
            let cancelled = false;
            let gateWaiters = [];
            let controller = null;

            function emit(type, detail) {
                const entry = Object.assign({ at: now(), type, status }, detail || {});
                ctx.journal.push(entry);
                if (ctx.journal.length > 300) ctx.journal.shift();
                if (onEvent) {
                    try { onEvent(entry, snapshot()); } catch (_) { /* UI 回调不影响执行 */ }
                }
            }

            function releaseGate() {
                const waiters = gateWaiters;
                gateWaiters = [];
                for (const waiter of waiters) {
                    if (cancelled) waiter.reject(new Error('工作流已取消'));
                    else waiter.resolve();
                }
            }

            function gate() {
                if (cancelled) return Promise.reject(new Error('工作流已取消'));
                if (!paused) return Promise.resolve();
                return new Promise((resolve, reject) => {
                    gateWaiters.push({ resolve, reject });
                });
            }

            function resolveInput(stage) {
                const input = {};
                for (const key of stage.inputs || []) {
                    if (!key) continue;
                    if (key.charAt(0) === '$') {
                        const name = key.slice(1);
                        input[name] = ctx.vars[name];
                    } else {
                        input[key] = ctx.results[key] !== undefined
                            ? ctx.results[key]
                            : (ctx.outputs[key] !== undefined ? ctx.outputs[key] : null);
                    }
                }
                return input;
            }

            async function withTimeout(promise, timeoutMs, signal) {
                const ms = num(timeoutMs, num(defaults.timeoutMs, 120000), 0, 3600000);
                if (!ms && !signal) return promise;
                let timer = null;
                const guards = [];
                const cleanups = [];
                if (ms > 0) {
                    guards.push(new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error(`阶段超时（${ms}ms）`)), ms);
                    }));
                }
                if (signal && typeof signal.addEventListener === 'function') {
                    guards.push(new Promise((_, reject) => {
                        const onAbort = () => reject(new Error('工作流已取消'));
                        signal.addEventListener('abort', onAbort, { once: true });
                        cleanups.push(() => signal.removeEventListener('abort', onAbort));
                    }));
                }
                try {
                    return await Promise.race([promise, ...guards]);
                } finally {
                    if (timer) clearTimeout(timer);
                    for (const cleanup of cleanups) cleanup();
                }
            }

            async function invoke(handler, stage, extra) {
                const payload = Object.assign({
                    stage,
                    context: ctx,
                    signal: controller ? controller.signal : null,
                }, extra || {});
                const attempts = stage.retries + 1;
                let lastError = null;
                for (let attempt = 1; attempt <= attempts; attempt += 1) {
                    if (cancelled) throw new Error('工作流已取消');
                    try {
                        return await withTimeout(
                            Promise.resolve().then(() => handler(payload)),
                            stage.timeoutMs,
                            controller ? controller.signal : null
                        );
                    } catch (error) {
                        lastError = error;
                        emit('stage-error', { id: stage.id, attempt, message: error.message });
                        if (attempt >= attempts || cancelled) break;
                        await sleep(Math.min(2000, 100 * Math.pow(2, attempt - 1)));
                    }
                }
                throw lastError || new Error(`${stage.id} 执行失败`);
            }

            async function mapLimit(items, limit, worker) {
                const output = new Array(items.length);
                let cursor = 0;
                const size = Math.min(Math.max(1, limit), Math.max(1, items.length));
                const workers = Array.from({ length: size }, async () => {
                    while (cursor < items.length && !cancelled) {
                        const index = cursor;
                        cursor += 1;
                        output[index] = await worker(items[index], index);
                    }
                });
                await Promise.all(workers);
                return output;
            }

            function storeOutputs(stage, value) {
                ctx.results[stage.id] = value;
                ctx.vars[stage.id] = value;
                for (const name of stage.outputs || []) ctx.outputs[name] = value;
            }

            async function executeSwitch(stage) {
                const key = stage.when ? ctx.vars[stage.when] : ctx.results[stage.id];
                const cases = stage.cases || {};
                const chosen = Object.prototype.hasOwnProperty.call(cases, key)
                    ? cases[key]
                    : cases.$default;
                ctx.vars[stage.id] = chosen || null;
                storeOutputs(stage, chosen || null);
                for (const [branchKey, target] of Object.entries(cases)) {
                    if (target && target !== chosen) skipped.add(target);
                }
                emit('switch', { id: stage.id, key, chosen: chosen || null, skipped: [...skipped] });
            }

            async function executeStage(stage, handler) {
                if (status !== 'running') return;
                if (completed.has(stage.id)) {
                    emit('skipped', { id: stage.id, reason: 'completed' });
                    return;
                }
                if (skipped.has(stage.id) || stage.enabled === false) {
                    emit('skipped', { id: stage.id, reason: skipped.has(stage.id) ? 'switch' : 'disabled' });
                    return;
                }
                await gate();
                ctx.currentStage = stage.id;
                emit('stage-start', { id: stage.id, name: stage.name, mode: stage.mode });

                try {
                    if (stage.mode === 'switch') {
                        await executeSwitch(stage);
                    } else if (stage.mode === 'map') {
                        const items = Array.isArray(stage.items)
                            ? stage.items.slice()
                            : Array.from(
                                { length: num(stage.items, 0, 0, 1000) },
                                (_, index) => index + 1
                            );
                        const value = await mapLimit(items, concurrency, (item, index) =>
                            invoke(handler, stage, { item, index, input: resolveInput(stage) })
                        );
                        storeOutputs(stage, value);
                        emit('stage-done', { id: stage.id, count: value.length });
                    } else if (stage.mode === 'reduce') {
                        const items = Array.isArray(ctx.results[stage.from]) ? ctx.results[stage.from] : [];
                        const input = Object.assign(resolveInput(stage), { items });
                        const value = await invoke(handler, stage, { input, items });
                        storeOutputs(stage, value);
                        emit('stage-done', { id: stage.id, items: items.length });
                    } else {
                        const value = await invoke(handler, stage, { input: resolveInput(stage) });
                        storeOutputs(stage, value);
                        emit('stage-done', { id: stage.id });
                    }
                    completed.add(stage.id);
                } catch (error) {
                    ctx.errors.push({ id: stage.id, message: error.message });
                    emit('stage-failed', { id: stage.id, message: error.message });
                    if (stage.onError === 'abort') throw error;
                    if (stage.onError === 'fallback') {
                        const value = stage.fallback === undefined ? null : stage.fallback;
                        storeOutputs(stage, value);
                        completed.add(stage.id);
                        emit('fallback', { id: stage.id });
                        return;
                    }
                    skipped.add(stage.id);
                    emit('skipped', { id: stage.id, reason: 'onError=skip' });
                } finally {
                    ctx.currentStage = '';
                }
            }

            function result() {
                return {
                    ok: status === 'done',
                    status,
                    specId: spec.id,
                    specName: spec.name,
                    results: Object.assign({}, ctx.results),
                    outputs: Object.assign({}, ctx.outputs),
                    errors: ctx.errors.slice(),
                    journal: ctx.journal.slice(),
                    completed: [...completed],
                    skipped: [...skipped],
                    elapsedMs: ctx.endedAt && ctx.startedAt ? ctx.endedAt - ctx.startedAt : 0,
                    stageCount: stages.length,
                    validationErrors: validationErrors.slice(),
                };
            }

            function snapshot() {
                const total = Math.max(1, stages.length);
                return {
                    valid: validation.ok,
                    status,
                    specId: spec.id,
                    specName: spec.name,
                    stageCount: stages.length,
                    currentStage: ctx.currentStage,
                    completed: [...completed],
                    skipped: [...skipped],
                    progress: Math.round((completed.size / total) * 100),
                    results: Object.keys(ctx.results),
                    outputs: Object.keys(ctx.outputs),
                    errors: ctx.errors.slice(-10),
                    journal: ctx.journal.slice(-30),
                    paused,
                    cancelled,
                    validationErrors: validationErrors.slice(),
                };
            }

            const runner = {
                create,
                get spec() { return spec; },
                get status() { return status; },
                plan() {
                    return (typeof WorkflowSpec !== 'undefined')
                        ? WorkflowSpec.buildPlan(expanded)
                        : { ok: validation.ok, levels, order: [] };
                },
                async run(handler, options) {
                    const runOptions = options || {};
                    if (!validation.ok) {
                        status = 'failed';
                        ctx.status = status;
                        emit('run-failed', { message: validationErrors.join('；') });
                        return result();
                    }
                    if (typeof handler !== 'function') {
                        status = 'failed';
                        ctx.status = status;
                        emit('run-failed', { message: 'handler 必须是函数' });
                        return result();
                    }
                    if (runOptions.vars) Object.assign(ctx.vars, runOptions.vars);
                    if (runOptions.results) Object.assign(ctx.results, runOptions.results);
                    if (runOptions.outputs) Object.assign(ctx.outputs, runOptions.outputs);
                    if (Array.isArray(runOptions.completed)) {
                        for (const id of runOptions.completed) completed.add(id);
                    }

                    status = 'running';
                    paused = false;
                    cancelled = false;
                    ctx.status = status;
                    ctx.errors = [];
                    ctx.startedAt = now();
                    ctx.endedAt = 0;
                    controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                    emit('run-start', { stages: stages.length, completed: completed.size });

                    try {
                        for (const level of levels) {
                            if (cancelled) break;
                            const stageIds = level.filter(id => byId.has(id));
                            const serial = stageIds.filter(id => {
                                const mode = byId.get(id).mode;
                                return mode === 'serial' || mode === 'switch' || mode === 'reduce';
                            });
                            const concurrent = stageIds.filter(id => {
                                const mode = byId.get(id).mode;
                                return mode !== 'serial' && mode !== 'switch' && mode !== 'reduce';
                            });
                            for (const id of serial) {
                                if (cancelled) break;
                                await executeStage(byId.get(id), handler);
                            }
                            if (concurrent.length > 0 && !cancelled) {
                                await mapLimit(concurrent, concurrency, id => executeStage(byId.get(id), handler));
                            }
                        }
                        status = cancelled ? 'cancelled' : 'done';
                    } catch (error) {
                        status = 'failed';
                        ctx.errors.push({ id: 'run', message: error.message });
                        emit('run-failed', { message: error.message });
                    } finally {
                        ctx.endedAt = now();
                        ctx.status = status;
                        emit('run-end', { status });
                    }
                    return result();
                },
                pause() {
                    if (status !== 'running' || paused) return snapshot();
                    paused = true;
                    emit('paused');
                    return snapshot();
                },
                resume() {
                    if (!paused) return snapshot();
                    paused = false;
                    emit('resumed');
                    releaseGate();
                    return snapshot();
                },
                cancel() {
                    cancelled = true;
                    paused = false;
                    if (controller) controller.abort();
                    releaseGate();
                    if (status === 'running') emit('cancelled');
                    return snapshot();
                },
                snapshot,
                reset() {
                    completed.clear();
                    skipped.clear();
                    ctx.vars = {};
                    ctx.results = {};
                    ctx.outputs = {};
                    ctx.errors = [];
                    ctx.journal = [];
                    status = 'ready';
                    paused = false;
                    cancelled = false;
                    return snapshot();
                },
            };
            return runner;
        }

        return { create };
    })();
