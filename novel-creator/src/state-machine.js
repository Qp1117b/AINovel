    // ║  模块 32：脱离酒馆的轻量状态机                                     ║
    // ║  StateMachine — XState 风格 state/on/guard/action + 异步 runner     ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module StateMachine
     * 小说创作流程的状态机内核：不依赖 SillyTavern / TavernHelper / DOM。
     *
     * 设计取舍：
     *   - 配置形状贴近 XState（states / on / guard / actions / context），但实现只有几百行
     *   - 事件驱动，异步副作用交给 runner；actor 本身保持同步、可测试、可序列化
     *   - 内置小说创作机（idle → preflight → planning → generating → reviewing → saving → done）
     */

    const StateMachine = (() => {
        const TERMINAL_STATES = ['done', 'aborted'];

        function isFunction(value) { return typeof value === 'function'; }

        function createMachine(config) {
            const source = config && typeof config === 'object' ? config : {};
            const states = source.states && typeof source.states === 'object' ? source.states : {};
            if (!states[source.initial || 'idle']) {
                states[source.initial || 'idle'] = { on: {} };
            }
            return {
                id: source.id || 'machine',
                initial: source.initial || 'idle',
                context: source.context && typeof source.context === 'object' ? source.context : {},
                states,
                meta: source.meta || {},
            };
        }

        function interpret(machine, options) {
            const opts = options || {};
            const definition = machine || createMachine({});
            let value = definition.initial;
            let context = Object.assign({}, definition.context);
            let status = 'ready';
            const listeners = new Set();
            const history = [];

            function snapshot() {
                return {
                    value,
                    status,
                    context: JSON.parse(JSON.stringify(context)),
                    history: history.slice(),
                    matches: (state) => value === state,
                    can: (event) => Boolean((definition.states[value].on || {})[event]),
                };
            }

            function notify(previous, event) {
                const snap = snapshot();
                history.push({ from: previous, to: value, event: event && event.type, at: opts.now ? opts.now() : Date.now() });
                if (history.length > 100) history.shift();
                for (const listener of listeners) {
                    try { listener(snap, { from: previous, event }); } catch (error) {
                        if (opts.onListenerError) opts.onListenerError(error);
                    }
                }
            }

            function runActions(actions, event) {
                if (!actions) return;
                const list = Array.isArray(actions) ? actions : [actions];
                for (const action of list) {
                    try {
                        if (isFunction(action)) action(context, event);
                        else if (action && action.type === 'assign' && isFunction(action.assign)) {
                            context = Object.assign({}, context, action.assign(context, event));
                        }
                    } catch (error) {
                        if (opts.onActionError) opts.onActionError(error);
                    }
                }
            }

            function send(event) {
                const type = typeof event === 'string' ? event : event && event.type;
                // 保留完整事件对象：guard / assign / 订阅者都应看到 payload，而不只是 type
                const payload = typeof event === 'string' ? { type: event } : (event || { type });
                if (!type) return snapshot();
                const state = definition.states[value] || {};
                const on = state.on || {};
                const transition = on[type] || on['*'];
                const previous = value;
                if (!transition) {
                    notify(previous, payload);
                    return snapshot();
                }
                const branches = Array.isArray(transition) ? transition : [transition];
                let chosen = null;
                for (const branch of branches) {
                    if (branch.guard && !branch.guard(context, event)) continue;
                    chosen = branch;
                    break;
                }
                if (!chosen) {
                    notify(previous, payload);
                    return snapshot();
                }
                const target = typeof chosen === 'string' ? chosen : (chosen.target || chosen.targetState);
                if (target && definition.states[target]) {
                    runActions(state.exit, payload);
                    value = target;
                    runActions(definition.states[target].entry, payload);
                }
                runActions(typeof chosen === 'string' ? null : chosen.actions, payload);
                if (TERMINAL_STATES.includes(value)) status = 'done';
                notify(previous, payload);
                return snapshot();
            }

            const actor = {
                id: definition.id,
                getSnapshot: snapshot,
                get value() { return value; },
                get status() { return status; },
                get context() { return context; },
                send,
                start() {
                    status = 'running';
                    runActions(definition.states[value].entry, { type: 'START' });
                    notify(value, { type: 'START' });
                    return actor;
                },
                pause() {
                    if (status !== 'running') return actor;
                    status = 'paused';
                    notify(value, { type: 'PAUSE' });
                    return actor;
                },
                resume() {
                    if (status !== 'paused') return actor;
                    status = 'running';
                    notify(value, { type: 'RESUME' });
                    return actor;
                },
                stop() {
                    status = 'stopped';
                    notify(value, { type: 'STOP' });
                    return actor;
                },
                subscribe(listener) {
                    if (!isFunction(listener)) return () => {};
                    listeners.add(listener);
                    listener(snapshot(), { from: null, event: { type: 'SUBSCRIBE' } });
                    return () => listeners.delete(listener);
                },
                isIn(state) { return value === state; },
                get availableEvents() { return Object.keys((definition.states[value] && definition.states[value].on) || {}); },
                get stateNames() { return Object.keys(definition.states); },
                /** 仅供 restore() 使用：受控地把快照写回实例 */
                _restore(data) {
                    if (data.context && typeof data.context === 'object') context = JSON.parse(JSON.stringify(data.context));
                    if (data.value && definition.states[data.value]) value = data.value;
                    if (typeof data.status === 'string') status = data.status;
                    history.length = 0;
                    if (Array.isArray(data.history)) history.push(...data.history.slice(-30));
                    return actor;
                },
                serialize() {
                    return { id: definition.id, value, status, context: JSON.parse(JSON.stringify(context)), history: history.slice(-30) };
                },
            };
            return actor;
        }

        /** 异步驱动器：按当前状态调用 handler，把返回的事件送回 actor */
        function createRunner(actor, handlers, options) {
            const opts = options || {};
            const map = handlers || {};
            let cancelled = false;
            return {
                cancel() { cancelled = true; },
                async run(initialEvent) {
                    if (initialEvent) actor.send(initialEvent);
                    if (actor.status === 'ready') actor.start();
                    let steps = 0;
                    const maxSteps = opts.maxSteps || 200;
                    while (steps < maxSteps && !cancelled && actor.status === 'running') {
                        steps += 1;
                        const state = actor.value;
                        if (TERMINAL_STATES.includes(state)) break;
                        const handler = map[state];
                        try {
                            const result = handler ? await handler(actor.context, actor.getSnapshot(), actor) : null;
                            const event = typeof result === 'string' ? { type: result } : result;
                            if (event && event.type) actor.send(event);
                            else if (!handler) break; // 没有 handler 的状态等待外部事件
                        } catch (error) {
                            actor.send({ type: 'FAIL', error: error && error.message ? error.message : String(error) });
                        }
                        if (actor.status === 'paused') break;
                    }
                    return actor.getSnapshot();
                },
            };
        }

        function restore(machine, serialized) {
            const actor = interpret(machine);
            if (!serialized || typeof serialized !== 'object') return actor;
            actor._restore(serialized);
            return actor;
        }

        function buildNovelMachine(options) {
            const opts = options || {};
            const log = (message) => (context) => {
                context.log = Array.isArray(context.log) ? context.log : [];
                context.log.push(message);
                if (context.log.length > 50) context.log.shift();
            };
            return createMachine({
                id: 'novel-workflow',
                initial: 'idle',
                context: {
                    chapter: 0,
                    progress: 0,
                    attempt: 0,
                    log: [],
                    ...(opts.context || {}),
                },
                states: {
                    idle: {
                        entry: log('就绪'),
                        on: { START: { target: 'preflight', actions: log('开始预检') } },
                    },
                    preflight: {
                        on: {
                            OK: { target: 'planning', actions: log('预检通过') },
                            FAIL: { target: 'error', actions: log('预检失败') },
                            ABORT: 'aborted',
                        },
                    },
                    planning: {
                        entry: log('生成执行计划'),
                        on: {
                            READY: { target: 'generating', actions: log('进入生成') },
                            FAIL: 'error',
                            ABORT: 'aborted',
                        },
                    },
                    generating: {
                        on: {
                            CHUNK_DONE: { target: 'reviewing', actions: log('一段生成完成') },
                            DONE: { target: 'saving', actions: log('全部生成完成') },
                            PAUSE: { target: 'paused', actions: log('暂停') },
                            FAIL: { target: 'error', actions: log('生成失败') },
                            ABORT: 'aborted',
                        },
                    },
                    reviewing: {
                        on: {
                            PASS: { target: 'generating', actions: log('审校通过，继续') },
                            NEED_REPAIR: { target: 'generating', actions: log('需要修补，重新生成') },
                            DONE: { target: 'saving', actions: log('审校完成') },
                            FAIL: 'error',
                            ABORT: 'aborted',
                        },
                    },
                    saving: {
                        on: {
                            SAVED: { target: 'done', actions: log('章节已保存') },
                            FAIL: 'error',
                        },
                    },
                    paused: {
                        on: {
                            RESUME: { target: 'generating', actions: log('恢复生成') },
                            ABORT: 'aborted',
                        },
                    },
                    error: {
                        on: {
                            RETRY: { target: 'planning', actions: log('重试') },
                            ABORT: 'aborted',
                        },
                    },
                    done: {
                        on: { RESET: { target: 'idle', actions: log('重置') } },
                    },
                    aborted: {
                        on: { RESET: 'idle' },
                    },
                },
            });
        }

        return {
            TERMINAL_STATES,
            createMachine,
            interpret,
            createRunner,
            restore,
            buildNovelMachine,
        };
    })();
