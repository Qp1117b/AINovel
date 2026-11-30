    // ║  模块 36：互动小说 / 游戏 运行时                                ║
    // ║  GameRuntime — 选项解析 / 条件变量 / 可达性 / 路径模拟 / 导出     ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module GameRuntime
     * 让「互动小说」与「游戏」两种形态从“只有章节”变成“能试玩、能验证、能导出”。
     *
     * 设计取舍：
     *   - 条件表达式自己解析，不调用 eval / new Function，导出到独立 HTML 也不会执行任意代码
     *   - 结构分析（可达性/死路/环）与仿真（穷举路径）都是确定性纯函数，可单测、可回归
     *   - 导出的独立 HTML 单文件离线可玩，内置存档、回退与变量面板
     *
     * 正文约定（写在章节内容里即可）：
     *   【选项】
     *   - 推开门 -> ch2
     *   - 留在原地 [if 勇气 >= 2] -> ch3
     *   - 转身离开 [set 勇气 += 1] -> end:雨停
     *   [set 勇气 = 1]
     *   [give 钥匙]
     *   【结局：天亮了】
     */

    const GameRuntime = (() => {
        const ARROW = /(?:->|→|⇒)/;
        const OPTION_MARKER = /^【\s*(选项|选择)\s*】$/;
        const ENDING_LINE = /^【\s*结局\s*[:：]?\s*([^】]*)\s*】$/;
        const CHOICE_PREFIX = /^[\s\-*—>]+/;

        function str(value, fallback) {
            if (typeof value === 'string') return value;
            if (value === null || value === undefined) return fallback === undefined ? '' : fallback;
            return String(value);
        }

        function num(value, fallback) {
            const parsed = typeof value === 'number' ? value : Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function stripQuotes(text) {
            return str(text).trim().replace(/^["'「『“”]([\s\S]*)["'」』“”]$/, '$1').trim();
        }

        function escapeHtml(text) {
            return str(text)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        // ==================== 表达式 ====================

        function tokenize(source) {
            const text = str(source);
            const tokens = [];
            let index = 0;
            while (index < text.length) {
                const ch = text[index];
                if (/\s/.test(ch)) { index += 1; continue; }
                if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[index + 1] || ''))) {
                    let end = index;
                    while (end < text.length && /[0-9.]/.test(text[end])) end += 1;
                    tokens.push({ type: 'number', value: Number(text.slice(index, end)) });
                    index = end;
                    continue;
                }
                if (ch === '"' || ch === "'" || ch === '“' || ch === '”' || ch === '「') {
                    const close = ch === '「' ? '」' : (ch === '“' ? '”' : ch);
                    let end = index + 1;
                    let value = '';
                    while (end < text.length && text[end] !== close) { value += text[end]; end += 1; }
                    tokens.push({ type: 'string', value });
                    index = end + 1;
                    continue;
                }
                const two = text.slice(index, index + 2);
                if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
                    tokens.push({ type: 'op', value: two });
                    index += 2;
                    continue;
                }
                if ('><!+-*/%()=,'.includes(ch)) {
                    tokens.push({ type: 'op', value: ch });
                    index += 1;
                    continue;
                }
                if (/[A-Za-z_$\u4e00-\u9fa5]/.test(ch)) {
                    let end = index;
                    while (end < text.length && /[A-Za-z0-9_$\u4e00-\u9fa5]/.test(text[end])) end += 1;
                    tokens.push({ type: 'ident', value: text.slice(index, end) });
                    index = end;
                    continue;
                }
                tokens.push({ type: 'op', value: ch });
                index += 1;
            }
            return tokens;
        }

        /** 解析条件表达式为 AST；调用方负责判断空条件 */
        function parseCondition(source) {
            const tokens = tokenize(source);
            let cursor = 0;
            const peek = () => tokens[cursor];
            const isOp = (value) => {
                const token = peek();
                return Boolean(token && token.type === 'op' && token.value === value);
            };
            const eat = (value) => {
                if (!isOp(value)) return false;
                cursor += 1;
                return true;
            };

            function parseOr() {
                let left = parseAnd();
                while (isOp('||')) { cursor += 1; left = { t: 'or', a: left, b: parseAnd() }; }
                return left;
            }
            function parseAnd() {
                let left = parseNot();
                while (isOp('&&')) { cursor += 1; left = { t: 'and', a: left, b: parseNot() }; }
                return left;
            }
            function parseNot() {
                if (isOp('!')) { cursor += 1; return { t: 'not', a: parseNot() }; }
                return parseComparison();
            }
            function parseComparison() {
                const left = parseSum();
                const token = peek();
                if (token && token.type === 'op' && ['>=', '<=', '==', '!=', '>', '<'].includes(token.value)) {
                    cursor += 1;
                    return { t: 'cmp', op: token.value, a: left, b: parseSum() };
                }
                return left;
            }
            function parseSum() {
                let left = parseProduct();
                while (isOp('+') || isOp('-')) {
                    const op = tokens[cursor].value;
                    cursor += 1;
                    left = { t: 'bin', op, a: left, b: parseProduct() };
                }
                return left;
            }
            function parseProduct() {
                let left = parseUnary();
                while (isOp('*') || isOp('/') || isOp('%')) {
                    const op = tokens[cursor].value;
                    cursor += 1;
                    left = { t: 'bin', op, a: left, b: parseUnary() };
                }
                return left;
            }
            function parseUnary() {
                if (isOp('-')) { cursor += 1; return { t: 'neg', a: parseUnary() }; }
                return parsePrimary();
            }
            function parsePrimary() {
                const token = peek();
                if (!token) return { t: 'num', v: 0 };
                if (token.type === 'number') { cursor += 1; return { t: 'num', v: token.value }; }
                if (token.type === 'string') { cursor += 1; return { t: 'str', v: token.value }; }
                if (token.type === 'op' && token.value === '(') {
                    cursor += 1;
                    const inner = parseOr();
                    eat(')');
                    return inner;
                }
                if (token.type === 'ident') {
                    cursor += 1;
                    const name = token.value;
                    if (isOp('(')) {
                        cursor += 1;
                        const args = [];
                        if (!isOp(')')) {
                            args.push(parseOr());
                            while (eat(',')) args.push(parseOr());
                        }
                        eat(')');
                        return { t: 'call', n: name, args };
                    }
                    if (name === 'true') return { t: 'bool', v: true };
                    if (name === 'false') return { t: 'bool', v: false };
                    const dice = /^d(\d+)$/i.exec(name);
                    if (dice) return { t: 'call', n: 'roll', args: [{ t: 'num', v: Number(dice[1]) }] };
                    return { t: 'var', n: name };
                }
                cursor += 1;
                return { t: 'num', v: 0 };
            }

            const ast = parseOr();
            return { raw: str(source), ast, ok: cursor >= tokens.length, consumed: cursor, total: tokens.length };
        }

        function rollValue(ctx, sides) {
            if (ctx.luck === 'lucky') return sides;
            if (ctx.luck === 'unlucky') return 1;
            const rng = typeof ctx.rng === 'function' ? ctx.rng : Math.random;
            return 1 + Math.floor(rng() * sides);
        }

        /** 求值 AST，返回原始值（用于赋值右值） */
        function evaluateValue(node, ctx) {
            if (!node) return undefined;
            switch (node.t) {
                case 'num': return node.v;
                case 'str': return node.v;
                case 'bool': return node.v;
                case 'var': {
                    const value = ctx.vars ? ctx.vars[node.n] : undefined;
                    return value === undefined ? 0 : value;
                }
                case 'neg': return -Number(evaluateValue(node.a, ctx));
                case 'not': return !evaluateValue(node.a, ctx);
                case 'and': return evaluateValue(node.a, ctx) && evaluateValue(node.b, ctx);
                case 'or': return evaluateValue(node.a, ctx) || evaluateValue(node.b, ctx);
                case 'cmp': {
                    const a = evaluateValue(node.a, ctx);
                    const b = evaluateValue(node.b, ctx);
                    switch (node.op) {
                        case '==': return String(a) === String(b);
                        case '!=': return String(a) !== String(b);
                        case '>': return Number(a) > Number(b);
                        case '<': return Number(a) < Number(b);
                        case '>=': return Number(a) >= Number(b);
                        case '<=': return Number(a) <= Number(b);
                        default: return false;
                    }
                }
                case 'bin': {
                    const a = Number(evaluateValue(node.a, ctx));
                    const b = Number(evaluateValue(node.b, ctx));
                    switch (node.op) {
                        case '+': return a + b;
                        case '-': return a - b;
                        case '*': return a * b;
                        case '/': return b === 0 ? 0 : a / b;
                        case '%': return b === 0 ? 0 : a % b;
                        default: return 0;
                    }
                }
                case 'call': {
                    const name = str(node.n).toLowerCase();
                    const args = Array.isArray(node.args) ? node.args : [];
                    if (name === 'roll') {
                        const sides = Math.max(1, Math.round(Number(evaluateValue(args[0], ctx)) || 20));
                        return rollValue(ctx, sides);
                    }
                    if (name === 'has' || name === '物品') {
                        const key = str(evaluateValue(args[0], ctx));
                        return Boolean(ctx.inventory && ctx.inventory.has && ctx.inventory.has(key));
                    }
                    if (name === 'visited' || name === '到访') {
                        const key = str(evaluateValue(args[0], ctx));
                        return Boolean(ctx.visited && ctx.visited.has && ctx.visited.has(key));
                    }
                    if (name === 'min' || name === 'max') {
                        const values = args.map((arg) => Number(evaluateValue(arg, ctx)) || 0);
                        if (values.length === 0) return 0;
                        return name === 'min' ? Math.min(...values) : Math.max(...values);
                    }
                    return 0;
                }
                default: return undefined;
            }
        }

        function evaluateCondition(condition, ctx) {
            if (!condition || !condition.ast) return true;
            return Boolean(evaluateValue(condition.ast, ctx));
        }

        // ==================== 正文解析 ====================

        function parseEffect(raw) {
            const text = str(raw).trim().replace(/^(set|设定|赋值)\s+/i, '');
            const give = /^(give|获得|物品)\s*[:：]?\s*([\s\S]+)$/i.exec(text);
            if (give) return { type: 'give', key: stripQuotes(give[2]) };
            const take = /^(take|失去|移除)\s*[:：]?\s*([\s\S]+)$/i.exec(text);
            if (take) return { type: 'take', key: stripQuotes(take[2]) };
            const assign = /^([A-Za-z_$\u4e00-\u9fa5][\w$\u4e00-\u9fa5]*)\s*(\+=|-=|\*=|\/=|=)\s*([\s\S]+)$/.exec(text);
            if (!assign) return null;
            return { type: 'assign', key: assign[1], op: assign[2], expr: parseCondition(assign[3]).ast };
        }

        /** 抽出方括号指令，返回剩余文本与解析结果 */
        function extractBlocks(line) {
            const conditions = [];
            const effects = [];
            const unknown = [];
            let ending = null;
            let target = null;
            const rest = str(line).replace(/\[([^\[\]]{0,160})\]/g, (match, inner) => {
                const text = str(inner).trim();
                if (!text) return '';
                const condition = /^(if|条件)\s+([\s\S]+)$/i.exec(text);
                if (condition) { conditions.push(condition[2].trim()); return ''; }
                const effect = parseEffect(text);
                if (effect) { effects.push(effect); return ''; }
                const end = /^(end|结局)\s*[:：]?\s*([\s\S]*)$/i.exec(text);
                if (end) { ending = (end[2] || '').trim() || '结局'; return ''; }
                const goto = /^(goto|跳转|前往)\s*[:：]?\s*([\s\S]+)$/i.exec(text);
                if (goto) { target = goto[2].trim(); return ''; }
                unknown.push(text);
                return '';
            });
            return { rest, conditions, effects, unknown, ending, target };
        }

        function parseChoice(line, sceneId, index, warnings) {
            const cleaned = str(line).replace(CHOICE_PREFIX, '').trim();
            const blocks = extractBlocks(cleaned);
            for (const note of blocks.unknown) warnings.push(`场景 ${sceneId}：未知指令 [${note}]，已忽略`);
            const parts = blocks.rest.split(ARROW);
            const text = str(parts.shift()).trim();
            let target = blocks.target || str(parts.join('->')).trim();
            target = target.replace(/^[「『"'（(【\[]|[」』"'）)】\]]$/g, '').trim();
            const endingTarget = /^(end|结局)\s*[:：]?\s*([\s\S]*)$/i.exec(target);
            const ending = blocks.ending || (endingTarget ? ((endingTarget[2] || '').trim() || '结局') : null);
            if (!ending && !target) warnings.push(`场景 ${sceneId}：选项「${text || '(空)'}」没有目标`);
            const conditionRaw = blocks.conditions.length > 0
                ? blocks.conditions.map((part) => `(${part})`).join(' && ')
                : '';
            return {
                id: `${sceneId}#${index + 1}`,
                text: text || '(未命名选项)',
                target,
                targetId: null,
                conditionRaw,
                condition: conditionRaw ? parseCondition(conditionRaw) : null,
                effects: blocks.effects,
                ending: ending || null,
                unresolved: false,
            };
        }

        function parseScene(storyScene, warnings) {
            const source = record(storyScene);
            const id = str(source.id);
            const title = str(source.title) || id;
            const lines = str(source.content).split(/\r?\n/);
            const prose = [];
            const choices = [];
            const entryEffects = [];
            let ending = null;

            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line) continue;
                if (OPTION_MARKER.test(line)) continue;
                const endLine = ENDING_LINE.exec(line);
                if (endLine) {
                    ending = { label: (endLine[1] || '').trim() || '结局' };
                    continue;
                }
                if (ARROW.test(line)) {
                    choices.push(parseChoice(line, id, choices.length, warnings));
                    continue;
                }
                const blocks = extractBlocks(line);
                for (const note of blocks.unknown) warnings.push(`场景 ${id}：未知指令 [${note}]，已忽略`);
                entryEffects.push(...blocks.effects);
                if (blocks.ending && !ending) ending = { label: blocks.ending };
                if (blocks.rest.trim()) prose.push(blocks.rest.trim());
            }

            return { id, title, prose, choices, entryEffects, ending, warnings: [] };
        }

        // ==================== 游戏图 ====================

        function resolveTarget(target, index) {
            const key = stripQuotes(str(target)).replace(/^[「『"'《]|[」』"'》]$/g, '').trim();
            if (!key) return null;
            if (index.byId.has(key)) return key;
            if (index.byLowerId.has(key.toLowerCase())) return index.byLowerId.get(key.toLowerCase());
            if (index.byTitle.has(key)) return index.byTitle.get(key);
            const numeric = /^#?(\d+)$/.exec(key);
            if (numeric) {
                const candidate = `ch${numeric[1]}`;
                if (index.byId.has(candidate)) return candidate;
            }
            return null;
        }

        /**
         * 故事图 → 可运行的游戏图。
         * 解析选项/条件/效果；没有显式选项的场景用原有边补一条“继续”，保持线性章节可玩。
         */
        function buildGameGraph(graph, options) {
            const opts = record(options);
            const source = record(graph);
            const storyScenes = Array.isArray(source.scenes) ? source.scenes : [];
            const storyEdges = Array.isArray(source.edges) ? source.edges : [];
            const warnings = [];
            const scenes = storyScenes.map((scene) => parseScene(scene, warnings));
            const byId = new Map(scenes.map((scene) => [scene.id, scene]));
            const byTitle = new Map();
            const byLowerId = new Map();
            for (const scene of scenes) {
                if (scene.title && !byTitle.has(scene.title)) byTitle.set(scene.title, scene.id);
                byLowerId.set(scene.id.toLowerCase(), scene.id);
            }
            const index = { byId, byTitle, byLowerId };

            // 线性章节：没有写选项时，用章节边补“继续”
            for (const scene of scenes) {
                if (scene.choices.length > 0 || scene.ending) continue;
                const outgoing = storyEdges.filter((edge) => str(edge.from) === scene.id);
                outgoing.forEach((edge, position) => {
                    scene.choices.push({
                        id: `${scene.id}#auto-${position + 1}`,
                        text: str(edge.label) || '继续',
                        target: str(edge.to),
                        targetId: null,
                        conditionRaw: str(edge.condition),
                        condition: str(edge.condition) ? parseCondition(edge.condition) : null,
                        effects: Array.isArray(edge.effects) ? edge.effects.slice() : [],
                        ending: null,
                        unresolved: false,
                    });
                });
            }

            const endings = [];
            for (const scene of scenes) {
                if (scene.ending) {
                    if (!endings.includes(scene.ending.label)) endings.push(scene.ending.label);
                }
                for (const choice of scene.choices) {
                    if (choice.ending) {
                        if (!endings.includes(choice.ending)) endings.push(choice.ending);
                        choice.targetId = null;
                        continue;
                    }
                    const resolved = resolveTarget(choice.target, index);
                    if (resolved) {
                        choice.targetId = resolved;
                    } else {
                        choice.unresolved = true;
                        warnings.push(`场景 ${scene.id}：选项「${choice.text}」指向未知目标「${choice.target}」`);
                    }
                }
            }

            const start = resolveTarget(source.entrySceneId, index) || (scenes[0] ? scenes[0].id : null);
            const vars = {};
            const declared = Array.isArray(opts.vars) ? opts.vars : (Array.isArray(source.variables) ? source.variables : []);
            for (const item of declared) {
                if (typeof item === 'string') {
                    vars[item] = 0;
                    continue;
                }
                const def = record(item);
                const key = str(def.name || def.key);
                if (!key) continue;
                vars[key] = def.value === undefined ? 0 : def.value;
            }
            Object.assign(vars, record(opts.variables));

            return {
                id: str(source.id) || 'interactive-story',
                title: str(opts.title) || str(source.title) || '互动故事',
                start,
                vars,
                scenes,
                endings,
                warnings,
            };
        }

        // ==================== 结构与模拟 ====================

        function analyze(game) {
            const source = record(game);
            const scenes = Array.isArray(source.scenes) ? source.scenes : [];
            const byId = new Map(scenes.map((scene) => [scene.id, scene]));
            const reachable = new Set();
            const queue = source.start ? [source.start] : [];
            while (queue.length > 0) {
                const id = queue.shift();
                if (reachable.has(id) || !byId.has(id)) continue;
                reachable.add(id);
                for (const choice of byId.get(id).choices) {
                    if (choice.targetId && !reachable.has(choice.targetId)) queue.push(choice.targetId);
                }
            }

            const unreachable = scenes.filter((scene) => !reachable.has(scene.id)).map((scene) => scene.id);
            const deadEnds = [];
            const dangling = [];
            let conditionalChoices = 0;
            let effectCount = 0;
            let totalChoices = 0;
            for (const scene of scenes) {
                totalChoices += scene.choices.length;
                if (scene.choices.length === 0 && !scene.ending) deadEnds.push(scene.id);
                for (const choice of scene.choices) {
                    if (choice.condition) conditionalChoices += 1;
                    if (choice.effects && choice.effects.length > 0) effectCount += choice.effects.length;
                    if (choice.unresolved) dangling.push({ sceneId: scene.id, text: choice.text, target: choice.target });
                }
            }

            const loops = [];
            const mark = new Map();
            const stack = [];
            function visit(id) {
                mark.set(id, 1);
                stack.push(id);
                const scene = byId.get(id);
                if (scene) {
                    for (const choice of scene.choices) {
                        const to = choice.targetId;
                        if (!to || !byId.has(to)) continue;
                        if (mark.get(to) === 1) {
                            const at = stack.indexOf(to);
                            loops.push({ from: id, to, path: stack.slice(at).concat(to) });
                        } else if (!mark.get(to)) {
                            visit(to);
                        }
                    }
                }
                stack.pop();
                mark.set(id, 2);
            }
            if (source.start && byId.has(source.start)) visit(source.start);

            const sceneCount = scenes.length;
            const avgChoices = sceneCount === 0 ? 0 : totalChoices / sceneCount;
            return {
                sceneCount,
                totalChoices,
                avgChoices,
                conditionalChoices,
                effectCount,
                reachable: reachable.size,
                unreachable,
                deadEnds,
                dangling,
                loops,
                endings: (source.endings || []).slice(),
                ok: sceneCount > 0 && unreachable.length === 0 && deadEnds.length === 0 && dangling.length === 0,
            };
        }

        function makeContext(state, luck, rng) {
            const inventory = new Set(Array.isArray(state.inventory) ? state.inventory : []);
            const visited = new Set(Array.isArray(state.visited) ? state.visited : []);
            return {
                vars: state.vars,
                inventory: { has: (key) => inventory.has(str(key)) },
                visited: { has: (key) => visited.has(str(key)) },
                luck,
                rng,
            };
        }

        function applyEffects(state, effects, options) {
            const opts = record(options);
            const list = Array.isArray(effects) ? effects : [];
            for (const effect of list) {
                if (!effect || typeof effect !== 'object') continue;
                if (effect.type === 'give') {
                    if (!state.inventory.includes(effect.key)) state.inventory.push(effect.key);
                    continue;
                }
                if (effect.type === 'take') {
                    state.inventory = state.inventory.filter((key) => key !== effect.key);
                    continue;
                }
                if (effect.type !== 'assign') continue;
                const ctx = makeContext(state, opts.luck, opts.rng);
                const value = evaluateValue(effect.expr, ctx);
                const current = state.vars[effect.key] === undefined ? 0 : state.vars[effect.key];
                switch (effect.op) {
                    case '=': state.vars[effect.key] = value; break;
                    case '+=': state.vars[effect.key] = Number(current) + Number(value); break;
                    case '-=': state.vars[effect.key] = Number(current) - Number(value); break;
                    case '*=': state.vars[effect.key] = Number(current) * Number(value); break;
                    case '/=': state.vars[effect.key] = Number(value) === 0 ? current : Number(current) / Number(value); break;
                    default: break;
                }
            }
            return state;
        }

        function initialState(game, options) {
            const opts = record(options);
            const state = {
                sceneId: game.start,
                vars: Object.assign({}, record(game.vars), record(opts.vars)),
                inventory: Array.isArray(opts.inventory) ? opts.inventory.slice() : [],
                visited: game.start ? [game.start] : [],
                steps: 0,
                endingLabel: null,
            };
            const scene = sceneOf(game, game.start);
            if (scene && scene.entryEffects.length > 0) applyEffects(state, scene.entryEffects, opts);
            if (scene && scene.ending) state.endingLabel = scene.ending.label;
            return state;
        }

        function cloneState(state) {
            return {
                sceneId: state.sceneId,
                vars: Object.assign({}, state.vars),
                inventory: state.inventory.slice(),
                visited: state.visited.slice(),
                steps: state.steps,
                endingLabel: state.endingLabel || null,
            };
        }

        function sceneOf(game, id) {
            return (game.scenes || []).find((scene) => scene.id === id) || null;
        }

        /** 当前可选项，附带禁用原因；不修改状态 */
        function availableChoices(game, state, options) {
            const scene = sceneOf(game, state.sceneId);
            if (!scene) return [];
            const ctx = makeContext(state, record(options).luck, record(options).rng);
            return scene.choices.map((choice, index) => ({
                index,
                choice,
                enabled: !choice.condition || evaluateCondition(choice.condition, ctx),
            }));
        }

        /** 单步推进：返回新状态，非法选择抛错 */
        function step(game, state, choiceIndex, options) {
            const list = availableChoices(game, state, options);
            const entry = list[choiceIndex];
            if (!entry) throw new Error(`选项 ${choiceIndex} 不存在`);
            if (!entry.enabled) throw new Error(`选项「${entry.choice.text}」条件不满足`);
            const next = cloneState(state);
            const choice = entry.choice;
            applyEffects(next, choice.effects, options);
            if (choice.ending) {
                next.endingLabel = choice.ending;
                next.steps += 1;
                return next;
            }
            if (!choice.targetId) throw new Error(`选项「${choice.text}」没有可跳转的目标`);
            next.sceneId = choice.targetId;
            if (!next.visited.includes(next.sceneId)) next.visited.push(next.sceneId);
            next.steps += 1;
            const scene = sceneOf(game, next.sceneId);
            if (scene && scene.entryEffects.length > 0) applyEffects(next, scene.entryEffects, options);
            if (scene && scene.ending) next.endingLabel = scene.ending.label;
            return next;
        }

        function mulberry32(seed) {
            let value = seed >>> 0;
            return function random() {
                value += 0x6D2B79F5;
                let t = value;
                t = Math.imul(t ^ (t >>> 15), t | 1);
                t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }

        /**
         * 穷举路径：同一场景+变量+物品+到访集合只走一次，避免环导致爆炸。
         * luck: 'lucky' 表示随机检定全部取最大值，'unlucky' 全取 1，'seeded' 用固定种子。
         */
        function simulate(game, options) {
            const opts = record(options);
            const luck = opts.luck === 'lucky' || opts.luck === 'unlucky' ? opts.luck : 'seeded';
            const rng = mulberry32(num(opts.seed, 20240101));
            const maxPaths = Math.max(1, Math.round(num(opts.maxPaths, 200)));
            const maxDepth = Math.max(1, Math.round(num(opts.maxDepth, 60)));
            const byId = new Map((game.scenes || []).map((scene) => [scene.id, scene]));
            const found = new Set();
            const paths = [];
            const broken = [];
            const seen = new Set();
            let truncated = false;
            let visitedNodes = 0;

            const startScene = byId.get(game.start);
            if (!startScene) {
                return { luck, endingsFound: [], endingsMissing: (game.endings || []).slice(), paths: [], broken, truncated: false, visitedNodes: 0 };
            }

            function walk(sceneId, state, trail, depth) {
                if (paths.length >= maxPaths) { truncated = true; return; }
                if (depth > maxDepth) { truncated = true; return; }
                const scene = byId.get(sceneId);
                if (!scene) { broken.push(sceneId); return; }
                const local = cloneState(state);
                // 起始场景的入口效果已由 initialState 执行，避免重复
                if (depth > 0 && scene.entryEffects.length > 0) applyEffects(local, scene.entryEffects, { luck, rng });
                if (!local.visited.includes(sceneId)) local.visited.push(sceneId);
                visitedNodes += 1;
                const signature = `${sceneId}|${JSON.stringify(local.vars)}|${local.inventory.slice().sort().join(',')}|${local.visited.slice().sort().join(',')}`;
                if (seen.has(signature)) return;
                seen.add(signature);

                if (scene.ending) {
                    found.add(scene.ending.label);
                    if (paths.length < maxPaths) paths.push(trail.concat(`END:${scene.ending.label}`));
                    return;
                }
                const ctx = makeContext(local, luck, rng);
                const live = scene.choices.filter((choice) => !choice.condition || evaluateCondition(choice.condition, ctx));
                const nextTrail = trail.concat(sceneId);
                if (live.length === 0) {
                    if (scene.choices.length > 0) broken.push(sceneId);
                    else paths.push(nextTrail.concat('DEAD_END'));
                    return;
                }
                for (const choice of live) {
                    if (paths.length >= maxPaths) { truncated = true; return; }
                    if (choice.ending) {
                        found.add(choice.ending);
                        paths.push(nextTrail.concat(`END:${choice.ending}`));
                        continue;
                    }
                    if (!choice.targetId) {
                        broken.push(sceneId);
                        continue;
                    }
                    const copy = cloneState(local);
                    applyEffects(copy, choice.effects, { luck, rng });
                    walk(choice.targetId, copy, nextTrail, depth + 1);
                }
            }

            walk(game.start, initialState(game, Object.assign({}, opts, { luck, rng })), [], 0);
            const declared = game.endings || [];
            return {
                luck,
                endingsFound: declared.filter((label) => found.has(label)),
                endingsMissing: declared.filter((label) => !found.has(label)),
                paths,
                broken,
                truncated,
                visitedNodes,
            };
        }

        // ==================== 存档 ====================

        const SAVE_VERSION = 1;

        function createSave(game, state, options) {
            const opts = record(options);
            return {
                version: SAVE_VERSION,
                gameId: str(game && game.id),
                title: str(game && game.title),
                at: num(opts.now, Date.now()),
                label: str(opts.label),
                state: cloneState(state),
            };
        }

        function validateSave(saveData, game) {
            const data = record(saveData);
            const errors = [];
            if (data.version !== SAVE_VERSION) errors.push(`存档版本 ${str(data.version)} 与当前 ${SAVE_VERSION} 不一致`);
            if (game && str(data.gameId) && str(data.gameId) !== str(game.id)) errors.push('存档不属于当前作品');
            const state = record(data.state);
            if (!str(state.sceneId)) errors.push('存档缺少当前场景');
            else if (game && !sceneOf(game, state.sceneId)) errors.push('存档场景在当前作品里不存在');
            if (!record(state.vars)) errors.push('存档缺少变量');
            if (state.inventory !== undefined && !Array.isArray(state.inventory)) errors.push('存档物品不是数组');
            return { ok: errors.length === 0, errors };
        }

        function loadSave(saveData, game) {
            const check = validateSave(saveData, game);
            if (!check.ok) throw new Error(check.errors[0]);
            const state = cloneState(record(record(saveData).state));
            state.inventory = Array.isArray(state.inventory) ? state.inventory : [];
            state.visited = Array.isArray(state.visited) ? state.visited : [];
            state.vars = record(state.vars);
            state.steps = num(state.steps, 0);
            return state;
        }

        // ==================== 导出 ====================

        function exportJson(game, options) {
            return JSON.stringify({
                format: 'novel-creator-interactive',
                version: SAVE_VERSION,
                exportedAt: num(record(options).now, Date.now()),
                game,
            }, null, 2);
        }

        function runtimeConfig(options) {
            const opts = record(options);
            return {
                showVariables: opts.showVariables !== false,
                showConditions: opts.showConditions !== false,
                allowBack: opts.allowBack !== false,
                saveSlots: Math.max(0, Math.min(20, Math.round(num(opts.saveSlots, 6)))),
                layout: str(opts.choiceLayout) === 'grid' ? 'grid' : 'stacked',
                fontSize: Math.max(12, Math.min(28, Math.round(num(opts.fontSize, 17)))),
                accent: str(opts.accent) || '#c9a227',
            };
        }

        /** 单文件独立 HTML：离线可玩，内置存档 / 回退 / 变量面板 */
        function exportPlayableHtml(game, options) {
            const opts = record(options);
            const title = str(opts.title) || str(game.title) || '互动故事';
            const config = runtimeConfig(opts);
            const payload = JSON.stringify(game)
                .replace(/</g, '\\u003c')
                .replace(/\u2028/g, '\\u2028')
                .replace(/\u2029/g, '\\u2029');
            return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
    :root { --accent: ${config.accent}; --fs: ${config.fontSize}px; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #14151a; color: #e8e6e1; font-family: "Noto Serif SC", "Songti SC", serif; }
    #app { max-width: 860px; margin: 0 auto; padding: 32px 20px 72px; }
    header h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: .04em; }
    .meta { color: #8d8a83; font-size: 13px; margin-bottom: 20px; }
    article { font-size: var(--fs); line-height: 1.95; }
    article p { margin: 0 0 1.05em; text-indent: 2em; }
    .choices { display: ${config.layout === 'grid' ? 'grid; grid-template-columns: 1fr 1fr; gap: 10px' : 'flex; flex-direction: column; gap: 10px'}; margin-top: 26px; }
    .choice { text-align: left; padding: 13px 16px; border: 1px solid #33343c; border-radius: 10px; background: #1b1c22; color: #e8e6e1; font-size: 15px; cursor: pointer; transition: border-color .15s, background .15s; }
    .choice:hover:not(:disabled) { border-color: var(--accent); background: #23242c; }
    .choice:disabled { opacity: .42; cursor: not-allowed; }
    .choice small { display: block; color: #8d8a83; font-size: 12px; margin-top: 4px; }
    .panel { margin-top: 28px; border-top: 1px solid #2a2b33; padding-top: 16px; font-size: 13px; color: #9c99a4; }
    .panel b { color: #cfccc4; }
    .vars { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; }
    .vars span { background: #1f2028; border: 1px solid #32333c; border-radius: 999px; padding: 3px 10px; color: #b9b5ad; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .toolbar button, .slot { border: 1px solid #33343c; background: #1b1c22; color: #cfccc4; border-radius: 8px; padding: 7px 12px; font-size: 12px; cursor: pointer; }
    .toolbar button:hover { border-color: var(--accent); }
    .ending { margin-top: 32px; padding: 22px; border: 1px solid var(--accent); border-radius: 12px; text-align: center; }
    .ending h2 { margin: 0 0 8px; font-size: 20px; color: var(--accent); }
    .notice { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); background: #26272f; border: 1px solid #3a3b45; border-radius: 8px; padding: 8px 16px; font-size: 13px; color: #d8d5cd; opacity: 0; transition: opacity .2s; pointer-events: none; }
    .notice.show { opacity: 1; }
</style>
</head>
<body>
<div id="app"></div>
<div class="notice" id="notice"></div>
<script>
(function () {
    'use strict';
    var GAME = ${payload};
    var CONFIG = ${JSON.stringify(config)};
    var STORE = 'nc-play-' + (GAME.id || 'story');
    var app = document.getElementById('app');
    var notice = document.getElementById('notice');
    var state = null;
    var trail = [];
    var slots = [];

    function esc(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function toast(text) {
        notice.textContent = text;
        notice.className = 'notice show';
        clearTimeout(toast.timer);
        toast.timer = setTimeout(function () { notice.className = 'notice'; }, 1600);
    }

    function evalNode(node, ctx) {
        if (!node) return undefined;
        switch (node.t) {
            case 'num': return node.v;
            case 'str': return node.v;
            case 'bool': return node.v;
            case 'var': return ctx.vars[node.n] === undefined ? 0 : ctx.vars[node.n];
            case 'neg': return -Number(evalNode(node.a, ctx));
            case 'not': return !evalNode(node.a, ctx);
            case 'and': return evalNode(node.a, ctx) && evalNode(node.b, ctx);
            case 'or': return evalNode(node.a, ctx) || evalNode(node.b, ctx);
            case 'cmp': {
                var a = evalNode(node.a, ctx);
                var b = evalNode(node.b, ctx);
                if (node.op === '==') return String(a) === String(b);
                if (node.op === '!=') return String(a) !== String(b);
                if (node.op === '>') return Number(a) > Number(b);
                if (node.op === '<') return Number(a) < Number(b);
                if (node.op === '>=') return Number(a) >= Number(b);
                if (node.op === '<=') return Number(a) <= Number(b);
                return false;
            }
            case 'bin': {
                var x = Number(evalNode(node.a, ctx));
                var y = Number(evalNode(node.b, ctx));
                if (node.op === '+') return x + y;
                if (node.op === '-') return x - y;
                if (node.op === '*') return x * y;
                if (node.op === '/') return y === 0 ? 0 : x / y;
                if (node.op === '%') return y === 0 ? 0 : x % y;
                return 0;
            }
            case 'call': {
                var name = String(node.n || '').toLowerCase();
                var args = node.args || [];
                if (name === 'roll') {
                    var sides = Math.max(1, Math.round(Number(evalNode(args[0], ctx)) || 20));
                    return 1 + Math.floor(Math.random() * sides);
                }
                if (name === 'has') return ctx.inventory[String(evalNode(args[0], ctx))] === true;
                if (name === 'visited') return ctx.visited[String(evalNode(args[0], ctx))] === true;
                if (name === 'min' || name === 'max') {
                    var values = args.map(function (arg) { return Number(evalNode(arg, ctx)) || 0; });
                    if (!values.length) return 0;
                    return name === 'min' ? Math.min.apply(null, values) : Math.max.apply(null, values);
                }
                return 0;
            }
        }
        return undefined;
    }

    function ctxOf(s) {
        var inventory = {};
        var visited = {};
        (s.inventory || []).forEach(function (key) { inventory[key] = true; });
        (s.visited || []).forEach(function (key) { visited[key] = true; });
        return { vars: s.vars, inventory: inventory, visited: visited };
    }

    function findScene(id) {
        for (var i = 0; i < GAME.scenes.length; i += 1) {
            if (GAME.scenes[i].id === id) return GAME.scenes[i];
        }
        return null;
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function applyEffects(s, effects) {
        (effects || []).forEach(function (effect) {
            if (!effect) return;
            if (effect.type === 'give') {
                if (s.inventory.indexOf(effect.key) < 0) s.inventory.push(effect.key);
                return;
            }
            if (effect.type === 'take') {
                s.inventory = s.inventory.filter(function (key) { return key !== effect.key; });
                return;
            }
            if (effect.type !== 'assign') return;
            var ctx = ctxOf(s);
            var value = evalNode(effect.expr, ctx);
            var current = s.vars[effect.key] === undefined ? 0 : s.vars[effect.key];
            if (effect.op === '=') s.vars[effect.key] = value;
            else if (effect.op === '+=') s.vars[effect.key] = Number(current) + Number(value);
            else if (effect.op === '-=') s.vars[effect.key] = Number(current) - Number(value);
            else if (effect.op === '*=') s.vars[effect.key] = Number(current) * Number(value);
            else if (effect.op === '/=') s.vars[effect.key] = Number(value) === 0 ? current : Number(current) / Number(value);
        });
    }

    function makeState() {
        return { sceneId: GAME.start, vars: clone(GAME.vars || {}), inventory: [], visited: [GAME.start], steps: 0, endingLabel: null };
    }

    function enter(id) {
        var scene = findScene(id);
        if (!scene) { toast('目标场景不存在：' + id); return; }
        state.sceneId = id;
        if (state.visited.indexOf(id) < 0) state.visited.push(id);
        applyEffects(state, scene.entryEffects);
        if (scene.ending) state.endingLabel = scene.ending.label;
        state.steps += 1;
    }

    function choicesOf() {
        var scene = findScene(state.sceneId);
        if (!scene) return [];
        var ctx = ctxOf(state);
        return scene.choices.map(function (choice) {
            return { choice: choice, enabled: !choice.condition || !!evalNode(choice.condition.ast, ctx) };
        });
    }

    function render() {
        var scene = findScene(state.sceneId);
        var html = '<header><h1>' + esc(GAME.title) + '</h1>';
        if (scene) html += '<div class="meta">' + esc(scene.title) + ' · 第 ' + state.steps + ' 步</div></header>';
        else html += '</header>';

        if (CONFIG.showVariables) {
            var keys = Object.keys(state.vars || {});
            html += '<div class="vars">' + (keys.length ? keys.map(function (key) {
                return '<span>' + esc(key) + '：' + esc(state.vars[key]) + '</span>';
            }).join('') : '<span>（未定义变量）</span>') + '</div>';
        }

        if (state.endingLabel) {
            html += '<div class="ending"><h2>结局：' + esc(state.endingLabel) + '</h2>';
            html += '<div class="toolbar"><button data-action="restart">重新开始</button>';
            if (state.visited.length > 1) html += '<button data-action="back">回到上一步</button>';
            html += '</div></div>';
        } else if (scene) {
            html += '<article>' + (scene.prose || []).map(function (line) {
                return '<p>' + esc(line) + '</p>';
            }).join('') + '</article>';
            var list = choicesOf();
            html += '<div class="choices">' + list.map(function (item, index) {
                var label = esc(item.choice.text);
                var hint = '';
                if (item.choice.conditionRaw && CONFIG.showConditions) {
                    hint = '<small>' + (item.enabled ? '✓ ' : '✕ ') + esc(item.choice.conditionRaw) + '</small>';
                }
                return '<button class="choice" data-choice="' + index + '"' + (item.enabled ? '' : ' disabled') + '>' + label + hint + '</button>';
            }).join('') + '</div>';
        } else {
            html += '<article><p>找不到场景。</p></article>';
        }

        html += '<div class="panel">';
        html += '<div class="toolbar">';
        if (CONFIG.allowBack && trail.length > 0) html += '<button data-action="back">回退</button>';
        if (CONFIG.saveSlots > 0) {
            html += '<button data-action="save">存档</button>';
            for (var slot = 0; slot < CONFIG.saveSlots; slot += 1) {
                html += '<button class="slot" data-action="load" data-slot="' + slot + '">读档 ' + (slot + 1) + (slots[slot] ? ' ✓' : '') + '</button>';
            }
        }
        html += '</div></div>';

        app.innerHTML = html;
    }

    function choose(index) {
        var list = choicesOf();
        var item = list[index];
        if (!item || !item.enabled) return;
        trail.push(clone(state));
        var choice = item.choice;
        applyEffects(state, choice.effects);
        if (choice.ending) {
            state.endingLabel = choice.ending;
            state.steps += 1;
            render();
            return;
        }
        if (!choice.targetId) { toast('选项没有目标'); return; }
        enter(choice.targetId);
        render();
    }

    function loadSlots() {
        try {
            var raw = localStorage.getItem(STORE);
            slots = raw ? JSON.parse(raw) : [];
        } catch (error) { slots = []; }
    }

    function persistSlots() {
        try { localStorage.setItem(STORE, JSON.stringify(slots)); } catch (error) { /* 隐私模式忽略 */ }
    }

    function start() {
        loadSlots();
        state = makeState();
        trail = [];
        var scene = findScene(state.sceneId);
        if (scene) applyEffects(state, scene.entryEffects);
        render();
    }

    app.addEventListener('click', function (event) {
        var target = event.target.closest('[data-choice], [data-action]');
        if (!target) return;
        var choiceIndex = target.getAttribute('data-choice');
        if (choiceIndex !== null) { choose(Number(choiceIndex)); return; }
        var action = target.getAttribute('data-action');
        if (action === 'restart') { start(); return; }
        if (action === 'back') {
            if (!CONFIG.allowBack || trail.length === 0) return;
            state = trail.pop();
            render();
            return;
        }
        if (action === 'save') {
            var slot = 0;
            while (slot < CONFIG.saveSlots && slots[slot]) slot += 1;
            if (slot >= CONFIG.saveSlots) slot = 0;
            slots[slot] = { at: Date.now(), state: clone(state) };
            persistSlots();
            toast('已存入档位 ' + (slot + 1));
            render();
            return;
        }
        if (action === 'load') {
            var index = Number(target.getAttribute('data-slot'));
            if (!slots[index]) { toast('档位 ' + (index + 1) + ' 是空的'); return; }
            trail.push(clone(state));
            state = clone(slots[index].state);
            render();
        }
    });

    start();
})();
</script>
</body>
</html>`;
        }

        return {
            tokenize,
            parseCondition,
            evaluateValue,
            evaluateCondition,
            parseEffect,
            extractBlocks,
            parseScene,
            parseChoice,
            buildGameGraph,
            analyze,
            initialState,
            availableChoices,
            step,
            simulate,
            mulberry32,
            applyEffects,
            createSave,
            validateSave,
            loadSave,
            exportJson,
            exportPlayableHtml,
            SAVE_VERSION,
        };
    })();
