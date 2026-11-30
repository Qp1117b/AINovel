    // ║  模块 31：工作流规范（串行 / 并行 / map-reduce / 复用）             ║
    // ║  WorkflowSpec — DAG 校验 / 拓扑排程 / 模板实例化 / 断点续跑           ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module WorkflowSpec
     * 给旧版单体 workflow.js 提供一层可验证、可复用、可排程的规范描述。
     * 不改动旧执行器；设计好的 spec 可通过 toLegacyOrder() 投影成旧版 Agent 顺序。
     *
     * 参考主流方案：GitHub Actions / Temporal 的 DAG 阶段模型，
     * map-reduce 并行扇出，模板化复用与 checkpoint 续跑。
     */

    const WorkflowSpec = (() => {
        const MODES = [
            { value: 'serial', label: '串行', description: '按依赖顺序逐个执行' },
            { value: 'parallel', label: '并行', description: '同一层阶段同时执行' },
            { value: 'map', label: '映射扇出', description: '对 items 逐个并发执行' },
            { value: 'reduce', label: '归并', description: '汇总 map 阶段的结果' },
            { value: 'switch', label: '条件分支', description: '按 cases 选择一条分支' },
            { value: 'reuse', label: '复用模板', description: '引用已保存的阶段模板' },
        ];

        function str(value, fallback) {
            return typeof value === 'string' && value.trim() ? value.trim() : (fallback === undefined ? '' : fallback);
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function num(value, fallback, min, max) {
            const parsed = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, parsed));
        }

        function normalizeStage(raw, index) {
            const source = record(raw);
            return {
                id: str(source.id, `stage-${index + 1}`),
                name: str(source.name, str(source.id, `阶段 ${index + 1}`)),
                mode: MODES.some(item => item.value === source.mode) ? source.mode : 'serial',
                agent: str(source.agent),
                model: str(source.model),
                dependsOn: (() => {
                    const deps = Array.isArray(source.dependsOn) ? source.dependsOn.filter(item => typeof item === 'string') : [];
                    // reduce 天然依赖它汇总的 map 阶段，补进依赖图才能正确排程
                    if (source.mode === 'reduce' && source.from && !deps.includes(source.from)) deps.push(source.from);
                    return deps;
                })(),
                inputs: Array.isArray(source.inputs) ? source.inputs.slice() : [],
                outputs: Array.isArray(source.outputs) ? source.outputs.slice() : [],
                items: source.items === undefined ? null : source.items,
                from: str(source.from),
                cases: record(source.cases),
                template: str(source.template),
                bindings: record(source.bindings),
                when: str(source.when),
                fallback: source.fallback === undefined ? null : source.fallback,
                retries: num(source.retries, 0, 0, 5),
                timeoutMs: num(source.timeoutMs, 120000, 1000, 3600000),
                onError: ['abort', 'skip', 'fallback'].includes(source.onError) ? source.onError : 'abort',
                enabled: source.enabled !== false,
                note: str(source.note, ''),
            };
        }

        function normalizeSpec(raw) {
            const source = record(raw);
            const stages = (Array.isArray(source.stages) ? source.stages : []).map(normalizeStage);
            return {
                id: str(source.id, 'workflow'),
                name: str(source.name, '未命名工作流'),
                version: str(source.version, '1.0'),
                entry: str(source.entry),
                defaults: Object.assign({
                    concurrency: 2,
                    timeoutMs: 120000,
                    onError: 'abort',
                }, record(source.defaults)),
                stages,
                templates: Array.isArray(source.templates) ? source.templates.map(record) : [],
                checkpoints: Array.isArray(source.checkpoints) ? source.checkpoints.slice() : [],
            };
        }

        function graphOf(stages) {
            const ids = new Set(stages.map(stage => stage.id));
            const incoming = new Map();
            const outgoing = new Map();
            for (const stage of stages) {
                incoming.set(stage.id, []);
                outgoing.set(stage.id, []);
            }
            for (const stage of stages) {
                for (const dep of stage.dependsOn) {
                    if (!ids.has(dep)) continue;
                    incoming.get(stage.id).push(dep);
                    outgoing.get(dep).push(stage.id);
                }
            }
            return { ids, incoming, outgoing };
        }

        /** 校验结构；返回 errors / warnings / 拓扑层级 */
        function validateSpec(raw) {
            const spec = normalizeSpec(raw);
            const errors = [];
            const warnings = [];
            const seen = new Set();
            for (const stage of spec.stages) {
                if (seen.has(stage.id)) errors.push(`阶段 id 重复: ${stage.id}`);
                seen.add(stage.id);
            }
            const templateIds = new Set(spec.templates.map(template => template.id));
            for (const stage of spec.stages) {
                for (const dep of stage.dependsOn) {
                    if (!seen.has(dep)) errors.push(`阶段 ${stage.id} 依赖不存在的 ${dep}`);
                }
                if (stage.mode === 'map' && (stage.items === null || stage.items === undefined)) {
                    errors.push(`map 阶段 ${stage.id} 缺少 items`);
                }
                if (stage.mode === 'reduce') {
                    if (!stage.from) errors.push(`reduce 阶段 ${stage.id} 缺少 from`);
                    else if (!seen.has(stage.from)) errors.push(`reduce 阶段 ${stage.id} 指向不存在的 ${stage.from}`);
                    else if (spec.stages.find(item => item.id === stage.from).mode !== 'map') {
                        warnings.push(`reduce 阶段 ${stage.id} 的 from 不是 map 阶段`);
                    }
                }
                if (stage.mode === 'switch' && Object.keys(stage.cases).length === 0) {
                    errors.push(`switch 阶段 ${stage.id} 缺少 cases`);
                }
                if (stage.mode === 'reuse') {
                    if (!stage.template) errors.push(`reuse 阶段 ${stage.id} 缺少 template`);
                    else if (!templateIds.has(stage.template)) errors.push(`reuse 阶段 ${stage.id} 引用不存在的模板 ${stage.template}`);
                }
                if (stage.enabled === false) warnings.push(`阶段 ${stage.id} 已停用，排程时会跳过`);
            }
            if (spec.stages.length === 0) errors.push('工作流没有任何阶段');

            const graph = graphOf(spec.stages);
            const indegree = new Map();
            for (const stage of spec.stages) indegree.set(stage.id, graph.incoming.get(stage.id).length);
            const queue = spec.stages.filter(stage => indegree.get(stage.id) === 0).map(stage => stage.id);
            const levels = [];
            const visited = new Set();
            while (queue.length > 0) {
                const level = queue.splice(0, queue.length);
                levels.push(level);
                for (const id of level) {
                    visited.add(id);
                    for (const next of graph.outgoing.get(id) || []) {
                        indegree.set(next, indegree.get(next) - 1);
                        if (indegree.get(next) === 0) queue.push(next);
                    }
                }
            }
            if (visited.size !== spec.stages.length) errors.push('工作流存在环形依赖');
            return { ok: errors.length === 0, errors, warnings, levels, spec };
        }

        /** 生成可执行的拓扑计划（不执行任何真实任务） */
        function buildPlan(raw) {
            const validation = validateSpec(raw);
            if (!validation.ok) {
                return { ok: false, errors: validation.errors, levels: [], order: [], estimatedMs: 0 };
            }
            const spec = validation.spec;
            const levels = validation.levels.map(level => level.filter(id => {
                const stage = spec.stages.find(item => item.id === id);
                return stage.enabled !== false;
            })).filter(level => level.length > 0);
            const order = [];
            for (const level of levels) {
                const parallel = level.length > 1;
                for (const id of level) {
                    const stage = spec.stages.find(item => item.id === id);
                    order.push({
                        id: stage.id,
                        name: stage.name,
                        mode: stage.mode,
                        agent: stage.agent,
                        parallel,
                        dependsOn: stage.dependsOn.slice(),
                        retries: stage.retries,
                        timeoutMs: stage.timeoutMs,
                    });
                }
            }
            const estimatedMs = order.reduce((sum, step) => sum + step.timeoutMs * (1 + step.retries), 0);
            return {
                ok: true,
                specId: spec.id,
                levels,
                order,
                estimatedMs,
                parallelGroups: levels.filter(level => level.length > 1).length,
                sequentialOnly: levels.every(level => level.length === 1),
            };
        }

        /** 把一组阶段保存成可复用模板 */
        function createTemplate(raw, stageIds, name) {
            const spec = normalizeSpec(raw);
            const ids = Array.isArray(stageIds) ? stageIds : [];
            const stages = spec.stages
                .filter(stage => ids.includes(stage.id))
                .map(stage => Object.assign({}, stage, {
                    dependsOn: stage.dependsOn.filter(dep => ids.includes(dep)),
                }));
            return {
                id: `tpl-${Date.now().toString(36)}`,
                name: str(name, '复用模板'),
                createdAt: Date.now(),
                stages,
                bindings: [],
            };
        }

        /** 实例化模板并接到当前 spec 上 */
        function instantiateTemplate(template, bindings) {
            const source = record(template);
            const map = record(bindings);
            const prefix = `${str(source.id, 'tpl')}`;
            return (Array.isArray(source.stages) ? source.stages : []).map(raw => {
                const stage = normalizeStage(raw);
                return Object.assign({}, stage, {
                    id: `${prefix}:${stage.id}`,
                    name: `${source.name || '模板'} · ${stage.name}`,
                    agent: map[stage.id] && map[stage.id].agent ? map[stage.id].agent : stage.agent,
                    model: map[stage.id] && map[stage.id].model ? map[stage.id].model : stage.model,
                    dependsOn: stage.dependsOn.map(dep => `${prefix}:${dep}`),
                });
            });
        }

        /** 展开 spec 中的 reuse 阶段，得到纯 DAG */
        function expandSpec(raw) {
            const spec = normalizeSpec(raw);
            const templates = new Map(spec.templates.map(template => [template.id, template]));
            const expanded = [];
            for (const stage of spec.stages) {
                if (stage.mode !== 'reuse' || !templates.has(stage.template)) {
                    expanded.push(stage);
                    continue;
                }
                const instances = instantiateTemplate(templates.get(stage.template), stage.bindings);
                for (const instance of instances) {
                    expanded.push(Object.assign({}, instance, {
                        dependsOn: stage.dependsOn.concat(instance.dependsOn.filter(dep => !stage.dependsOn.includes(dep))),
                    }));
                }
            }
            // reuse 阶段后继的依赖重指到模板的最后一个实例
            const replaced = new Map();
            for (const stage of spec.stages) {
                if (stage.mode === 'reuse') {
                    const instances = templates.has(stage.template) ? instantiateTemplate(templates.get(stage.template), stage.bindings) : [];
                    replaced.set(stage.id, instances.length > 0 ? instances[instances.length - 1].id : null);
                }
            }
            for (const stage of expanded) {
                stage.dependsOn = stage.dependsOn.map(dep => replaced.has(dep) && replaced.get(dep) ? replaced.get(dep) : dep);
            }
            return Object.assign({}, spec, { stages: expanded });
        }

        /** 投影成旧版 workflow.js 能用的 Agent 顺序（尽力而为，不保证并行） */
        function toLegacyOrder(raw) {
            const plan = buildPlan(raw);
            if (!plan.ok) return { ok: false, errors: plan.errors, agents: [] };
            return {
                ok: true,
                agents: plan.order.filter(step => step.agent).map(step => step.agent),
                levels: plan.levels,
            };
        }

        /** 断点计算：给定已完成阶段，返回下一步与剩余阶段 */
        function checkpoint(raw, completedIds) {
            const plan = buildPlan(raw);
            if (!plan.ok) return { ok: false, errors: plan.errors, done: false, next: [], remaining: [] };
            const done = new Set(Array.isArray(completedIds) ? completedIds : []);
            const remaining = plan.order.filter(step => !done.has(step.id));
            const next = remaining.filter(step => step.dependsOn.every(dep => done.has(dep)));
            return {
                ok: true,
                done: remaining.length === 0,
                next: next.map(step => step.id),
                remaining: remaining.map(step => step.id),
                progress: Math.round((done.size / Math.max(1, plan.order.length)) * 100),
            };
        }

        const EXAMPLE_SPEC = {
            id: 'novel-studio-example',
            name: '六章连续创作（示例）',
            version: '1.0',
            defaults: { concurrency: 2, timeoutMs: 120000, onError: 'fallback' },
            stages: [
                { id: 'outline', name: '大纲', mode: 'serial', agent: 'outline', outputs: ['outline'] },
                { id: 'characters', name: '角色设定', mode: 'parallel', agent: 'character', dependsOn: ['outline'] },
                { id: 'world', name: '世界观', mode: 'parallel', agent: 'world', dependsOn: ['outline'] },
                {
                    id: 'chapters', name: '分章生成', mode: 'map', dependsOn: ['characters', 'world'],
                    items: [1, 2, 3, 4, 5, 6], bindings: { agent: 'draft' },
                },
                { id: 'polish', name: '统稿', mode: 'reduce', from: 'chapters', agent: 'finalChapter' },
                { id: 'gate', name: '质量门禁', mode: 'serial', agent: 'audit', dependsOn: ['polish'] },
            ],
            templates: [],
        };

        return {
            MODES,
            normalizeStage,
            normalizeSpec,
            validateSpec,
            buildPlan,
            createTemplate,
            instantiateTemplate,
            expandSpec,
            toLegacyOrder,
            checkpoint,
            EXAMPLE_SPEC,
        };
    })();
