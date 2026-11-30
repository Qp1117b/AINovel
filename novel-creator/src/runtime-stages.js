    // ║  模块 35：Galgame / 视频 运行时舞台                                 ║
    // ║  RuntimeStages — 台词演出展开 / 逐镜调度 / 字幕切块与导出            ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module RuntimeStages
     * 让「多媒体小说(Galgame)」与「视频」两种形态从“只能审计”变成“能预演”：
     *   - Galgame：正文 → 台词/演出指令 → 每句的舞台状态（背景/CG/立绘/语音/音效）
     *   - 视频：章节 → 逐镜调度（时长/景别/运镜/转场）→ 按字数分配时长的字幕 cue
     *
     * 预览与导出共用同一份结果，避免“预演一套、导出另一套”。
     * 所有函数都是纯函数，不依赖 DOM，可在 Node 沙箱里单测。
     */

    const RuntimeStages = (() => {
        const NARRATOR = '旁白';
        const SPEAKER = /^([A-Za-z\u4e00-\u9fa5][^\s：:，。！？、；「」『』“”"'（）()]{0,9})[：:]\s*(.+)$/;
        const BRACKET = /^\[([^\]\n]{1,40})\]$/;

        const SHOT_SIZE_LABELS = { wide: '远景', medium: '中景', close: '近景', detail: '特写' };
        const CAMERA_MOVE_LABELS = { static: '固定', push: '推镜', pull: '拉镜', pan_left: '左摇', pan_right: '右摇' };
        const SHOT_TRANSITION_LABELS = { cut: '硬切', fade: '淡入', dissolve: '叠化', slide: '滑动' };
        const SHOT_SIZES = Object.keys(SHOT_SIZE_LABELS);
        const CAMERA_MOVES = Object.keys(CAMERA_MOVE_LABELS);
        const SHOT_TRANSITIONS = Object.keys(SHOT_TRANSITION_LABELS);

        function str(value, fallback) {
            return typeof value === 'string' ? value : (fallback === undefined ? '' : fallback);
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function num(value, fallback) {
            const parsed = typeof value === 'number' ? value : Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        }

        function blocksOf(content) {
            return String(content || '')
                .split(/\n+/)
                .map(part => part.trim())
                .filter(Boolean);
        }

        function stripOuterQuotes(text) {
            return String(text || '')
                .replace(/^「([\s\S]*)」$/, '$1')
                .replace(/^『([\s\S]*)』$/, '$1')
                .replace(/^“([\s\S]*)”$/, '$1')
                .replace(/^"([\s\S]*)"$/, '$1')
                .trim();
        }

        // ==================== Galgame 解析 ====================

        function parseLines(content) {
            return blocksOf(content).map((line) => {
                const match = SPEAKER.exec(line);
                if (!match || /^[a-z]+:\/\//i.test(line)) {
                    return { speaker: NARRATOR, text: stripOuterQuotes(line), narrative: true };
                }
                return { speaker: match[1].trim(), text: stripOuterQuotes(match[2]), narrative: false };
            });
        }

        function parseDirective(raw) {
            const inside = BRACKET.exec(raw);
            if (!inside) return null;
            const rawInside = String(inside[1] || '').trim();
            const parts = rawInside.split(/[:：]/).map(part => part.trim());
            let head = str(parts[0]).toLowerCase();
            let value = parts.slice(1).join(':').trim();
            // 兼容「立绘 1,2」「等待 800」这类空格写法（规范写法是「立绘:1,2」）
            if (parts.length === 1 && value === '') {
                const spaced = /^([^\s]+)\s+([\s\S]+)$/.exec(rawInside);
                if (spaced) {
                    head = spaced[1].toLowerCase();
                    value = spaced[2].trim();
                }
            }
            if (['bg', '背景'].includes(head)) return { type: 'background', raw };
            if (head === 'cg') return { type: 'cg', raw };
            if (['bgm', '音乐'].includes(head)) return { type: 'bgm', raw };
            if (['voice', '语音'].includes(head)) return { type: 'voice', raw };
            if (['se', '音效'].includes(head)) return { type: 'se', value, raw };
            if (['hide', '隐藏立绘', '清空立绘'].includes(head)) return { type: 'hide', raw };
            if (['flash', '闪白'].includes(head)) return { type: 'flash', raw };
            if (['shake', '震动'].includes(head)) return { type: 'shake', raw };
            if (['black', '黑屏'].includes(head)) return { type: 'black', raw };
            if (['figure', '立绘'].includes(head)) {
                const figures = (value === '' ? '1,2' : value)
                    .split(/[,，\s]+/)
                    .map(part => Number.parseInt(part, 10))
                    .filter(index => Number.isInteger(index) && index >= 1 && index <= 2);
                return { type: 'figures', figures: figures.length > 0 ? figures : [1], raw };
            }
            if (['wait', '等待'].includes(head)) {
                const parsed = Number.parseInt(value === '' ? '600' : value, 10);
                return { type: 'wait', ms: Number.isFinite(parsed) ? Math.min(5000, Math.max(0, parsed)) : 600, raw };
            }
            return null;
        }

        function parseBeats(content) {
            const beats = [];
            const warnings = [];
            for (const raw of blocksOf(content)) {
                const directive = parseDirective(raw);
                if (directive) {
                    beats.push({ index: beats.length + 1, kind: 'directive', raw, directive });
                    continue;
                }
                if (BRACKET.test(raw)) warnings.push(`未知演出指令 ${raw}，按旁白处理`);
                beats.push({ index: beats.length + 1, kind: 'line', raw, line: parseLines(raw)[0] });
            }
            return { beats, warnings };
        }

        function imageOf(assets, roles) {
            return assets.find(asset => asset.kind === 'image' && roles.includes(str(asset.role)));
        }

        function audioOf(assets, roles) {
            return assets.find(asset => asset.kind === 'audio' && roles.includes(str(asset.role)));
        }

        /** 故事图 → 每场演什么（背景 / CG / 立绘 / BGM / 语音 / 台词） */
        function buildGalgameStagePlan(graph, chapterMedia) {
            const extra = Array.isArray(chapterMedia) ? chapterMedia : [];
            const cgGallery = [];
            const warnings = [];
            const chapterBgm = extra.find(asset => asset.kind === 'audio' && asset.role === 'bgm');
            const chapterVoice = extra.find(asset => asset.kind === 'audio' && ['voice', 'voiceover'].includes(str(asset.role)));
            const scenes = (graph && Array.isArray(graph.scenes) ? graph.scenes : []).map((scene) => {
                const assets = [...(Array.isArray(scene.media) ? scene.media : []), ...extra];
                const background = imageOf(assets, ['background', 'illustration']);
                const cg = (Array.isArray(scene.media) ? scene.media : []).find(asset =>
                    asset.kind === 'image' && asset.role === 'cg');
                if (cg) cgGallery.push({ asset: cg, sceneId: scene.id, caption: str(cg.prompt, cg.url || '') });
                const bgm = audioOf(assets, ['bgm']) || chapterBgm;
                const voice = audioOf(assets, ['voice', 'voiceover']) || chapterVoice;
                const parsed = parseBeats(scene.content);
                for (const warning of parsed.warnings) warnings.push(`${scene.id}: ${warning}`);
                return {
                    sceneId: scene.id,
                    title: scene.title || '',
                    background: background || null,
                    cg: cg || null,
                    figures: assets.filter(asset => asset.kind === 'image' && asset.role === 'standing').slice(0, 2),
                    bgm: bgm || null,
                    voice: voice || null,
                    sfx: assets.filter(asset => asset.kind === 'audio' && asset.role === 'sfx'),
                    lines: parsed.beats.filter(beat => beat.line).map(beat => beat.line),
                    beats: parsed.beats,
                };
            });
            const edges = (graph && Array.isArray(graph.edges)) ? graph.edges : [];
            const endings = (graph && Array.isArray(graph.scenes) ? graph.scenes : [])
                .filter(scene => !edges.some(edge => edge.from === scene.id))
                .map((scene, index) => ({ sceneId: scene.id, title: scene.title || '', label: `结局 ${index + 1}` }));
            return { scenes, cgGallery, endings, warnings };
        }

        function resolveSfx(sfx, value) {
            const token = str(value).replace(/^['"]|['"]$/g, '').toLowerCase();
            if (!token) return sfx[0] || undefined;
            const index = Number.parseInt(token, 10);
            if (Number.isInteger(index) && index >= 1 && index <= sfx.length) return sfx[index - 1];
            return sfx.find(asset => {
                const id = str(asset.id).toLowerCase();
                const prompt = str(asset.prompt).toLowerCase();
                const url = str(asset.url).toLowerCase();
                return id === token || id.includes(token) || prompt.includes(token) || url.endsWith(token);
            });
        }

        /** 舞台计划 → 逐句状态；未知音效只告警，不中断台词 */
        function buildGalgameTimeline(scene) {
            const source = record(scene);
            const warnings = [];
            const sfx = Array.isArray(source.sfx) ? source.sfx : [];
            const state = {
                background: Boolean(source.background),
                cg: false,
                figures: (Array.isArray(source.figures) ? source.figures : []).map((_, index) => index + 1),
                bgm: Boolean(source.bgm),
            };
            let pendingVoice = Boolean(source.voice);
            let pendingSfx = [];
            let pendingWait = 0;
            const transient = { flash: false, shake: false, black: false };
            const entries = [];

            const applyDirective = (directive) => {
                const def = record(directive);
                switch (def.type) {
                    case 'background': state.background = true; state.cg = false; break;
                    case 'cg': state.cg = true; break;
                    case 'figures': state.figures = def.figures && def.figures.length > 0 ? def.figures.slice() : [1]; break;
                    case 'hide': state.figures = []; break;
                    case 'voice': pendingVoice = true; break;
                    case 'bgm': state.bgm = true; break;
                    case 'se': {
                        const asset = resolveSfx(sfx, def.value);
                        if (asset) pendingSfx.push(asset);
                        else warnings.push(`场景 ${source.sceneId || ''}: ${def.raw} 没有匹配的音效素材`);
                        break;
                    }
                    case 'wait': pendingWait = Math.min(10000, pendingWait + num(def.ms, 0)); break;
                    case 'flash': transient.flash = true; break;
                    case 'shake': transient.shake = true; break;
                    case 'black': transient.black = true; break;
                    default: break;
                }
            };

            for (const beat of Array.isArray(source.beats) ? source.beats : []) {
                const item = record(beat);
                if (item.kind === 'directive' && item.directive) {
                    applyDirective(item.directive);
                    continue;
                }
                if (!item.line) continue;
                const line = record(item.line);
                entries.push({
                    index: entries.length,
                    beatIndex: item.index,
                    speaker: str(line.speaker, NARRATOR),
                    text: str(line.text),
                    narrative: line.narrative === true,
                    background: state.background,
                    cg: state.cg,
                    figures: state.figures.slice(),
                    voice: pendingVoice,
                    bgm: state.bgm,
                    sfx: pendingSfx.slice(),
                    waitMs: pendingWait,
                    flash: transient.flash,
                    shake: transient.shake,
                    black: transient.black,
                    raw: str(item.raw),
                });
                pendingVoice = false;
                pendingSfx = [];
                pendingWait = 0;
                transient.flash = false;
                transient.shake = false;
                transient.black = false;
            }
            return { sceneId: source.sceneId || '', entries, warnings };
        }

        // ==================== 视频逐镜调度 ====================

        function clampDuration(value, fallback) {
            const parsed = num(value, fallback);
            // 非法值（负数 / NaN）回退到默认，而不是夹成 1 秒
            if (!Number.isFinite(parsed) || parsed <= 0) return Math.max(1, Math.round(fallback));
            return Math.max(1, Math.min(60, Math.round(parsed)));
        }

        function asOneOf(value, options, fallback) {
            return typeof value === 'string' && options.includes(value) ? value : fallback;
        }

        /** 章节/场景 → 默认分镜（每场一镜，时长来自形态设置） */
        function buildShots(graph, options) {
            const opts = record(options);
            const seconds = clampDuration(opts.secondsPerShot, 8);
            const scenes = (graph && Array.isArray(graph.scenes)) ? graph.scenes : [];
            return scenes.map((scene, index) => ({
                index,
                sceneId: scene.id,
                title: scene.title || '',
                text: str(scene.content),
                duration: clampDuration(opts.shotDurations && opts.shotDurations[scene.id], seconds),
            }));
        }

        /** 归一化逐镜覆盖（景别 / 运镜 / 转场 / 时长） */
        function normalizeDirections(raw, knownSceneIds) {
            const source = record(raw);
            const entries = Array.isArray(raw) ? raw : Object.values(source);
            const known = Array.isArray(knownSceneIds) ? new Set(knownSceneIds) : null;
            const map = {};
            for (const item of entries) {
                const def = record(item);
                const sceneId = str(def.sceneId);
                if (!sceneId) continue;
                if (known && !known.has(sceneId)) continue;
                const rawDuration = num(def.duration, 0);
                map[sceneId] = {
                    sceneId,
                    // 非法时长不写进覆盖，让 applyDirections 沿用分镜自己的默认时长
                    duration: Number.isFinite(rawDuration) && rawDuration > 0 ? clampDuration(rawDuration, 8) : 0,
                    size: asOneOf(def.size, SHOT_SIZES, 'medium'),
                    move: asOneOf(def.move, CAMERA_MOVES, 'static'),
                    transition: asOneOf(def.transition, SHOT_TRANSITIONS, 'cut'),
                };
            }
            return map;
        }

        /** 把调度叠加到默认分镜；预览与导出共用同一份结果 */
        function applyDirections(shots, directions) {
            const map = record(directions);
            return (Array.isArray(shots) ? shots : []).map((shot) => {
                const direction = map[shot.sceneId] || {};
                return Object.assign({}, shot, {
                    duration: direction.duration ? clampDuration(direction.duration, shot.duration) : shot.duration,
                    size: asOneOf(direction.size, SHOT_SIZES, 'medium'),
                    move: asOneOf(direction.move, CAMERA_MOVES, 'static'),
                    transition: asOneOf(direction.transition, SHOT_TRANSITIONS, 'cut'),
                });
            });
        }

        // ==================== 视频字幕 ====================

        function hardSlice(text, maxChars) {
            const source = str(text);
            if (source.length <= maxChars) return [source];
            const chunks = [];
            for (let start = 0; start < source.length; start += maxChars) chunks.push(source.slice(start, start + maxChars));
            return chunks;
        }

        function splitLongPart(part, maxChars) {
            const source = str(part);
            if (source.length <= maxChars) return [source];
            const pieces = source.split(/(?<=[，,、：:。！？!?；;…])/u).map(item => item.trim()).filter(Boolean);
            if (pieces.length <= 1) return hardSlice(source, maxChars);
            const chunks = [];
            let current = '';
            for (const piece of pieces) {
                if (piece.length > maxChars) {
                    if (current) { chunks.push(current); current = ''; }
                    chunks.push(...hardSlice(piece, maxChars));
                    continue;
                }
                if (current.length + piece.length > maxChars && current) {
                    chunks.push(current);
                    current = piece;
                } else {
                    current += piece;
                }
            }
            if (current) chunks.push(current);
            return chunks;
        }

        /** 按换行/句末标点切字幕块，单块不超过 maxChars */
        function splitSubtitleText(text, maxChars) {
            const normalized = str(text).replace(/\r/g, '').trim();
            if (!normalized) return [];
            return normalized
                .split(/\n+/)
                .flatMap(paragraph => splitLongPart(paragraph.trim(), maxChars))
                .map(chunk => chunk.trim())
                .filter(Boolean);
        }

        /** 单块最多两行；换行不把标点留在行首 */
        function wrapSubtitleLines(text, maxLineChars) {
            const source = str(text);
            if (source.length <= maxLineChars) return [source];
            const punctuation = /[，,、：:。！？!?；;…\s]/u;
            const middle = Math.ceil(source.length / 2);
            const minSplit = Math.max(1, source.length - maxLineChars);
            const maxSplit = Math.min(maxLineChars, source.length - 1);
            let splitAt = -1;
            for (let candidate = minSplit; candidate <= maxSplit; candidate += 1) {
                if (!punctuation.test(source[candidate - 1] || '')) continue;
                if (splitAt < 0 || Math.abs(candidate - middle) < Math.abs(splitAt - middle)) splitAt = candidate;
            }
            if (splitAt <= 0) splitAt = Math.min(maxLineChars, Math.ceil(source.length / 2));
            return [source.slice(0, splitAt).trim(), source.slice(splitAt).trim()].filter(Boolean);
        }

        /** 镜头内字幕按字数比例分配时长，每条至少 0.8s（短镜按比例压缩） */
        function buildSubtitleCues(shots, options) {
            const opts = record(options);
            const maxChars = Math.max(8, Math.round(num(opts.maxChars, 36)));
            const maxLineChars = Math.max(4, Math.round(num(opts.maxLineChars, 18)));
            let cursor = 0;
            let index = 0;
            const cues = [];
            for (const shot of Array.isArray(shots) ? shots : []) {
                const start = cursor;
                const duration = Math.max(0, num(shot.duration, 0));
                cursor += duration;
                const chunks = splitSubtitleText(shot.text, maxChars);
                if (chunks.length === 0) continue;
                const weights = chunks.map(chunk => Math.max(1, String(chunk).replace(/\s/g, '').length));
                const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
                const floorDuration = Math.min(0.8, duration / chunks.length);
                const remaining = Math.max(0, duration - floorDuration * chunks.length);
                const shares = weights.map(weight => floorDuration + remaining * (weight / totalWeight));
                let local = 0;
                chunks.forEach((chunk, chunkIndex) => {
                    const cueStart = start + local;
                    const cueEnd = chunkIndex === chunks.length - 1
                        ? start + duration
                        : cueStart + shares[chunkIndex];
                    local = cueEnd - start;
                    cues.push({
                        index: index++,
                        shotIndex: num(shot.index, 0),
                        sceneId: str(shot.sceneId),
                        title: str(shot.title),
                        start: Number(cueStart.toFixed(3)),
                        end: Number(cueEnd.toFixed(3)),
                        text: chunk,
                        lines: wrapSubtitleLines(chunk, maxLineChars),
                    });
                });
            }
            return cues;
        }

        function subtitleAt(cues, tick) {
            const list = Array.isArray(cues) ? cues : [];
            if (list.length === 0) return null;
            const found = list.find(cue => tick >= cue.start && tick < cue.end);
            if (found) return found;
            return tick >= list[list.length - 1].end ? list[list.length - 1] : null;
        }

        function srtOf(cues) {
            const stamp = (seconds) => {
                const ms = Math.max(0, Math.round(seconds * 1000));
                const hours = Math.floor(ms / 3600000);
                const minutes = Math.floor((ms % 3600000) / 60000);
                const secs = Math.floor((ms % 60000) / 1000);
                const millis = ms % 1000;
                return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
            };
            return (Array.isArray(cues) ? cues : []).map(cue =>
                `${cue.index + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.lines.join('\n')}\n`
            ).join('\n');
        }

        return {
            SHOT_SIZE_LABELS,
            CAMERA_MOVE_LABELS,
            SHOT_TRANSITION_LABELS,
            parseLines,
            parseDirective,
            parseBeats,
            buildGalgameStagePlan,
            resolveSfx,
            buildGalgameTimeline,
            buildShots,
            normalizeDirections,
            applyDirections,
            splitSubtitleText,
            wrapSubtitleLines,
            buildSubtitleCues,
            subtitleAt,
            srtOf,
        };
    })();
