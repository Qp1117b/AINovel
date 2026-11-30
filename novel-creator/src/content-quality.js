    // ║  模块 41：形态内容质量                                            ║
    // ║  ContentQuality — 从章节正文抽取真实媒体/演出/游戏结构并评分         ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module ContentQuality
     *
     * formats.js 的质量维度依赖 chapterMedia，但旧版章节并不把媒体写进 chapter.media，
     * 体检时传 [] 会让富文本/ Galgame / 视频的画面分恒定归零。本模块：
     *   - 从章节 media、HTML img、演出指令、工作流生成的图片输出中还原真实资产
     *   - 解析 Galgame 指令、视频镜头/字幕、互动/游戏图，得到形态专属指标
     *   - 把资产交给 FormatSystem.auditChapterFormats / analyzeFormatQuality，修好被压低的分数
     */

    const ContentQuality = (() => {
        const SEVERITY = { error: 3, warn: 2, info: 1 };

        function str(value, fallback) {
            return typeof value === 'string' ? value : (fallback === undefined ? '' : fallback);
        }

        function num(value, fallback, min, max) {
            const parsed = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, parsed));
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function chaptersOf(chapters) {
            return (Array.isArray(chapters) ? chapters : []).map((chapter, index) => {
                const source = record(chapter);
                return {
                    num: num(source.num, index + 1, 1, 99999),
                    title: str(source.title, `第 ${index + 1} 章`),
                    content: str(source.content),
                    layout: str(source.layout),
                    media: Array.isArray(source.media) ? source.media : [],
                    parent: source.parent,
                    interactionResult: source.interactionResult,
                };
            });
        }

        function roleOf(raw, fallback) {
            const text = `${str(raw && raw.role)} ${str(raw && raw.kind)} ${str(raw && raw.type)} ${str(raw && raw.prompt)}`.toLowerCase();
            if (/standing|立绘|角色图/.test(text)) return 'standing';
            if (/cg|special|关键图/.test(text)) return 'cg';
            if (/background|背景|场景图/.test(text)) return 'background';
            if (/voice|voiceover|语音|配音/.test(text)) return 'voice';
            if (/audio|bgm|music|音乐|音效/.test(text)) return 'audio';
            if (/cover|封面/.test(text)) return 'cover';
            if (/illustration|插图|插画/.test(text)) return 'illustration';
            return fallback || 'illustration';
        }

        function directiveAsset(directive) {
            if (!directive || !directive.type) return null;
            const type = directive.type;
            if (type === 'background') return { kind: 'image', role: 'background', metadata: { directive: true } };
            if (type === 'cg') return { kind: 'image', role: 'cg', metadata: { directive: true } };
            if (type === 'figures') return { kind: 'image', role: 'standing', metadata: { directive: true } };
            if (type === 'voice') return { kind: 'audio', role: 'voice', metadata: { directive: true } };
            if (type === 'bgm' || type === 'se') return { kind: 'audio', role: 'audio', metadata: { directive: true } };
            return null;
        }

        /** 从工作流输出里捞 generatedImages 之类的 JSON 数组 */
        function outputsOf(outputs) {
            const source = record(outputs);
            const found = [];
            for (const value of Object.values(source)) {
                if (typeof value !== 'string' || value.length < 4 || value[0] !== '[') continue;
                try {
                    const parsed = JSON.parse(value);
                    if (!Array.isArray(parsed)) continue;
                    for (const item of parsed) {
                        if (!item || typeof item !== 'object') continue;
                        if (!item.id && !item.url && !item.src) continue;
                        found.push({
                            id: str(item.id || item.url || item.src),
                            kind: 'image',
                            role: roleOf(item, 'illustration'),
                            prompt: str(item.prompt),
                            metadata: { source: 'workflow-output' },
                        });
                    }
                } catch (_) {
                    // 不是 JSON 输出，忽略
                }
            }
            return found;
        }

        /**
         * 还原章节实际用到的媒体资产，供 FormatSystem 的质量/审计直接使用。
         */
        function collectAssets(chapters, options) {
            const opts = options || {};
            const list = chaptersOf(chapters);
            const assets = [];

            for (const chapter of list) {
                for (const media of chapter.media) {
                    const item = record(media);
                    if (!item.url && !item.src && !item.id) continue;
                    assets.push({
                        chapter: chapter.num,
                        id: str(item.id || item.url || item.src),
                        kind: str(item.kind, /audio|voice|bgm|se/i.test(str(item.role)) ? 'audio' : 'image'),
                        role: roleOf(item),
                        url: str(item.url || item.src),
                        prompt: str(item.prompt || item.alt),
                        metadata: record(item.metadata),
                    });
                }

                const htmlPattern = /<img\b[^>]*>/gi;
                let match;
                while ((match = htmlPattern.exec(chapter.content)) !== null) {
                    const tag = match[0];
                    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag);
                    const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag);
                    const className = /\bclass\s*=\s*["']([^"']*)["']/i.exec(tag);
                    if (!src) continue;
                    assets.push({
                        chapter: chapter.num,
                        id: str(src[1]),
                        kind: 'image',
                        role: roleOf({ role: alt ? alt[1] : '', className: className ? className[1] : '' }),
                        url: str(src[1]),
                        prompt: alt ? str(alt[1]) : '',
                        metadata: { source: 'html' },
                    });
                }

                if (typeof RuntimeStages !== 'undefined' && RuntimeStages.parseBeats) {
                    const parsed = RuntimeStages.parseBeats(chapter.content);
                    for (const beat of parsed.beats || []) {
                        const asset = directiveAsset(beat.directive);
                        if (!asset) continue;
                        assets.push(Object.assign({ chapter: chapter.num }, asset));
                    }
                }
            }

            for (const asset of outputsOf(opts.outputs)) assets.push(asset);
            // 生成模块落库后的产物（语音 / 视频 / 图片）通过注册表回灌
            if (opts.registry !== false && typeof AssetRegistry !== 'undefined' && AssetRegistry.toMedia) {
                for (const asset of AssetRegistry.toMedia()) assets.push(asset);
            }
            return assets;
        }

        function graphOf(chapters, options) {
            const opts = options || {};
            const list = chaptersOf(chapters);
            if (typeof FormatSystem !== 'undefined' && FormatSystem.chaptersToGraph) {
                return FormatSystem.chaptersToGraph(list, opts.graph || {});
            }
            return {
                id: 'content-quality',
                scenes: list.map(chapter => ({
                    id: `ch${chapter.num}`, title: chapter.title, content: chapter.content, media: [],
                })),
                edges: [],
                entrySceneId: list.length > 0 ? `ch${list[0].num}` : null,
                variables: [],
            };
        }

        function profileNumber(format, profiles, key, fallback) {
            const profile = record(record(profiles)[format]);
            const value = record(profile.values)[key];
            if (typeof value === 'number' && Number.isFinite(value)) return value;
            if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
            return fallback;
        }

        /** 形态专属产物指标：指令、镜头/字幕、游戏图 */
        function artifacts(format, chapters, profiles, options) {
            const opts = options || {};
            const list = chaptersOf(chapters);
            const text = list.map(chapter => chapter.content).join('\n');
            const graph = opts.graph || graphOf(chapters, opts);
            const assets = opts.assets || collectAssets(chapters, opts);
            const result = {
                format,
                chapters: list.length,
                chars: list.reduce((sum, chapter) => sum + chapter.content.replace(/\s/g, '').length, 0),
                assets: assets.length,
                directives: {},
                warnings: [],
            };

            if (format === 'galgame' || format === 'interactive') {
                const parsed = (typeof RuntimeStages !== 'undefined' && RuntimeStages.parseBeats)
                    ? RuntimeStages.parseBeats(text)
                    : { beats: [], warnings: [] };
                const counts = {};
                let lines = 0;
                for (const beat of parsed.beats || []) {
                    if (beat.kind === 'line') { lines += 1; continue; }
                    const type = beat.directive && beat.directive.type ? beat.directive.type : 'unknown';
                    counts[type] = (counts[type] || 0) + 1;
                }
                result.directives = counts;
                result.lines = lines;
                result.unknownDirectives = (parsed.warnings || []).length;
            }

            if (format === 'video') {
                const seconds = profileNumber('video', profiles, 'secondsPerShot', 8);
                const maxChars = profileNumber('video', profiles, 'subtitleMaxChars', 36);
                const shots = (typeof RuntimeStages !== 'undefined' && RuntimeStages.buildShots)
                    ? RuntimeStages.buildShots(graph, { secondsPerShot: seconds })
                    : [];
                const cues = (typeof RuntimeStages !== 'undefined' && RuntimeStages.buildSubtitleCues)
                    ? RuntimeStages.buildSubtitleCues(shots, { maxChars })
                    : [];
                result.shots = shots.length;
                result.cues = cues.length;
                result.subtitleCoverage = shots.length === 0 ? 0 : Number((cues.length / shots.length).toFixed(2));
                result.totalDuration = shots.reduce((sum, shot) => sum + num(shot.duration, 0, 0, 3600), 0);
            }

            if (format === 'interactive' || format === 'game') {
                if (typeof GameRuntime !== 'undefined' && GameRuntime.buildGameGraph && GameRuntime.analyze) {
                    const game = GameRuntime.buildGameGraph(graph, opts.gameOptions || {});
                    const analysis = GameRuntime.analyze(game);
                    result.game = {
                        scenes: analysis.sceneCount,
                        choices: analysis.totalChoices,
                        endings: Array.isArray(analysis.endings) ? analysis.endings.length : 0,
                        reachable: analysis.reachable,
                        unreachable: Array.isArray(analysis.unreachable) ? analysis.unreachable.length : 0,
                        deadEnds: Array.isArray(analysis.deadEnds) ? analysis.deadEnds.length : 0,
                        dangling: Array.isArray(analysis.dangling) ? analysis.dangling.length : 0,
                        ok: Boolean(analysis.ok),
                    };
                }
            }

            if (format === 'text' || format === 'illustrated') {
                const images = assets.filter(asset => asset.kind === 'image');
                result.images = images.length;
                result.captioned = images.filter(asset => Boolean(asset.prompt || str(asset.metadata.alt))).length;
                result.headings = (text.match(/^#{1,6}\s/gm) || []).length;
            }

            return result;
        }

        function finding(id, level, message, fix) {
            return Object.assign({ id, level, message }, fix ? { fix } : {});
        }

        function extraFindings(format, artifact) {
            const list = [];
            const totalScenes = Math.max(1, artifact.chapters);
            if (format === 'galgame') {
                const background = artifact.directives.background || 0;
                const voice = artifact.directives.voice || 0;
                if (background === 0) list.push(finding('content.galgame.no-bg-directive', 'warn', '正文没有 [bg:...] 背景指令', '每个场景开头写一行 [bg:场景名]'));
                if (voice === 0) list.push(finding('content.galgame.no-voice-directive', 'info', '正文没有语音指令', '关键对白前加 [voice:角色:文本]'));
                if (artifact.unknownDirectives > 0) list.push(finding('content.galgame.unknown-directive', 'warn', `${artifact.unknownDirectives} 条演出指令无法识别`, '检查方括号拼写，例如 bg / voice / cg / figures'));
            }
            if (format === 'video') {
                if (artifact.shots === 0) list.push(finding('content.video.no-shots', 'error', '没有可切分的镜头'));
                if (artifact.shots > 0 && artifact.cues === 0) list.push(finding('content.video.no-cues', 'warn', '镜头没有字幕 cue', '给每个镜头补一句可读的字幕文本'));
                if (artifact.shots > 0 && artifact.cues > artifact.shots) list.push(finding('content.video.multi-cue', 'info', `字幕 cue 多于镜头（${artifact.cues}/${artifact.shots}）`, '长对白会自动拆行，这是正常的'));
            }
            if (format === 'interactive' || format === 'game') {
                const game = artifact.game;
                if (!game) list.push(finding('content.game.no-parser', 'info', '游戏图解析器不可用'));
                else {
                    if (game.unreachable > 0) list.push(finding('content.game.unreachable', 'error', `${game.unreachable} 个场景不可达`, '检查选项目标与入口场景'));
                    if (game.deadEnds > 0) list.push(finding('content.game.dead-end', 'warn', `${game.deadEnds} 个非结局死路`, '给没有选项的场景补一个“继续”或结局标记'));
                    if (game.dangling > 0) list.push(finding('content.game.dangling', 'error', `${game.dangling} 个选项指向未知目标`));
                    if (game.choices === 0) list.push(finding('content.game.no-choice', 'warn', '没有选项分支'));
                }
            }
            if ((format === 'text' || format === 'illustrated') && artifact.images > 0 && artifact.captioned < artifact.images) {
                list.push(finding('content.illustrated.no-alt', 'warn', `${artifact.images - artifact.captioned} 张图没有替代文本`, '给 img 加 alt，便于重绘与无障碍阅读'));
            }
            if (format === 'illustrated' && artifact.headings === 0 && artifact.chapters > 0) {
                list.push(finding('content.illustrated.no-heading', 'info', '没有 Markdown 标题层级', '用 ## 标出小节，富文本排版会自动识别'));
            }
            return list;
        }

        /**
         * 对单一形态做内容质量分析：保留 FormatSystem 原始分数，同时补充产物指标。
         */
        function analyze(format, chapters, profiles, options) {
            const opts = options || {};
            const list = chaptersOf(chapters);
            const sourceProfiles = opts.profiles || profiles || (typeof FormatSystem !== 'undefined' ? FormatSystem.loadProfiles() : {});
            const graph = opts.graph || graphOf(list, opts);
            const assets = opts.assets || collectAssets(list, opts);
            const artifact = artifacts(format, list, sourceProfiles, { ...opts, graph, assets });

            let base = null;
            if (typeof FormatSystem !== 'undefined' && FormatSystem.analyzeFormatQuality) {
                const all = FormatSystem.analyzeFormatQuality(graph, assets, sourceProfiles);
                base = all[format] || null;
            }
            if (!base) base = { format, name: format, quality: 'standard', score: 0, grade: 'D', dimensions: [], findings: [] };

            const findings = (Array.isArray(base.findings) ? base.findings : []).concat(extraFindings(format, artifact));
            return Object.assign({}, base, {
                findings,
                artifacts: artifact,
                source: 'content-quality',
                assetCount: assets.length,
            });
        }

        function compare(chapters, profiles, options) {
            const ids = (typeof FormatSystem !== 'undefined' && FormatSystem.FORMAT_IDS)
                ? FormatSystem.FORMAT_IDS
                : ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'];
            const result = {};
            for (const id of ids) result[id] = analyze(id, chapters, profiles, options);
            return result;
        }

        function repairQueue(report) {
            const findings = report && Array.isArray(report.findings) ? report.findings : [];
            return findings
                .filter(item => item && item.level)
                .slice()
                .sort((a, b) => (SEVERITY[b.level] || 0) - (SEVERITY[a.level] || 0))
                .map(item => ({
                    id: item.id,
                    level: item.level,
                    message: item.message,
                    repair: item.fix || '',
                }));
        }

        return { collectAssets, artifacts, analyze, compare, repairQueue, finding };
    })();
