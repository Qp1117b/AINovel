    // ║  模块 29：六形态要素对齐与内容质量                                 ║
    // ║  FormElements — 要素规格 / 覆盖度评分 / 跨形态对齐矩阵 / 补齐建议   ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module FormElements
     * 把“同一份内容”按六种形态分别检查要素是否齐备。
     *
     * 与 FormatSystem.auditChapterFormats 的区别：
     *   - audit 关注“能不能发布”（门禁、阈值、阻断项）
     *   - elements 关注“该形态的构成要素有没有”（缺什么、补什么、跨形态怎么对齐）
     *
     * 所有度量都是确定性的，可在 Node / 浏览器 / 沙箱里跑出同样结果。
     */

    const FormElements = (() => {
        const ORDER = (typeof FormatSystem !== 'undefined') ? FormatSystem.FORMAT_IDS
            : ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'];
        const LABELS = (typeof FormatSystem !== 'undefined') ? FormatSystem.FORMAT_LABELS : {};
        const ICONS = (typeof FormatSystem !== 'undefined') ? FormatSystem.FORMAT_ICONS : {};

        // ==================== 上下文采集 ====================

        function countBy(assets, predicate) {
            return assets.filter(predicate).length;
        }

        function roleIn(roles) {
            return (asset) => roles.includes(String(asset.role || ''));
        }

        function isImage(asset) { return asset.kind === 'image'; }
        function isAudio(asset) { return asset.kind === 'audio'; }

        function collectContext(graph, media, profile, form) {
            const chapters = graph && Array.isArray(graph.scenes) ? graph.scenes : [];
            const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
            const extraMedia = Array.isArray(media) ? media : [];
            const allMedia = [];
            const seen = new Set();
            for (const scene of chapters) {
                for (const asset of scene.media || []) {
                    if (seen.has(asset.id)) continue;
                    seen.add(asset.id);
                    allMedia.push(asset);
                }
            }
            for (const asset of extraMedia) {
                if (seen.has(asset.id)) continue;
                seen.add(asset.id);
                allMedia.push(asset);
            }
            const text = chapters.map(scene => scene.content || '').join('\n');
            const prose = (typeof FormatSystem !== 'undefined')
                ? FormatSystem.analyzeProse(text)
                : { chars: String(text || '').replace(/\s/g, '').length, dialogueRatio: 0, avgSentenceChars: 0, duplicateSentenceRatio: 0 };
            const targetForm = form || (graph && graph.format) || 'text';
            const target = (typeof FormatSystem !== 'undefined' && profile)
                ? FormatSystem.formatQualityTarget(targetForm, profile.quality || 'standard')
                : { bodyChars: 200, mediaCoverage: 0.75, shots: 3 };
            const imageRoles = allMedia.filter(isImage).map(asset => String(asset.role || 'illustration'));
            return {
                graph: graph || {},
                scenes: chapters,
                edges,
                choices: edges.filter(edge => edge.kind === 'choice'),
                conditionalEdges: edges.filter(edge => Boolean(edge.condition)),
                variables: (graph && Array.isArray(graph.variables)) ? graph.variables : [],
                media: allMedia,
                images: allMedia.filter(isImage),
                audios: allMedia.filter(isAudio),
                imageRoles,
                prose,
                totalChars: prose.chars,
                sceneCount: chapters.length,
                target,
                profile: profile || {},
                values: (profile && profile.values) || {},
            };
        }

        // ==================== 度量实现 ====================

        const METRICS = {
            body: (ctx) => ({
                ok: ctx.totalChars > 0 && ctx.totalChars >= ctx.target.bodyChars * 0.6,
                warn: ctx.totalChars > 0 && ctx.totalChars < ctx.target.bodyChars,
                detail: `${ctx.totalChars} / ${ctx.target.bodyChars} 字`,
                repair: `补正文到 ${ctx.target.bodyChars} 字，优先补场景动作与转折。`,
            }),
            titles: (ctx) => {
                const complete = ctx.scenes.filter(scene => String(scene.title || '').trim() && String(scene.content || '').trim()).length;
                return {
                    ok: ctx.sceneCount > 0 && complete === ctx.sceneCount,
                    warn: complete > 0 && complete < ctx.sceneCount,
                    detail: `${complete}/${ctx.sceneCount} 场景有标题和正文`,
                    repair: '给缺标题或缺正文的场景补齐。',
                };
            },
            mainline: (ctx) => {
                let chain = [];
                if (typeof FormatSystem !== 'undefined') chain = FormatSystem.mainlineScenes(ctx.graph);
                return {
                    ok: chain.length >= 2,
                    warn: chain.length === 1,
                    detail: `${chain.length} 个连续主线场景`,
                    repair: '补一条从入口到结局的连续主线，至少两个场景。',
                };
            },
            rhythm: (ctx) => {
                const avg = ctx.prose.avgSentenceChars || 0;
                return {
                    ok: ctx.totalChars > 0 && avg >= 6 && avg <= 45,
                    warn: ctx.totalChars > 0 && avg > 45 && avg <= 60,
                    detail: `${avg} 字/句`,
                    repair: '拆长句，把平均句长压到 45 字以内。',
                };
            },
            dialogue: (ctx) => {
                const ratio = ctx.prose.dialogueRatio || 0;
                return {
                    ok: ratio >= 0.15,
                    warn: ratio >= 0.05,
                    detail: `${Math.round(ratio * 100)}% 引号对白`,
                    repair: '提高引号对白比例：把旁白改成人物直接说话。',
                };
            },
            image: (ctx) => {
                const scenes = ctx.scenes.filter(scene => (scene.media || []).some(asset => asset.kind === 'image')).length;
                const need = Math.ceil(ctx.sceneCount * ctx.target.mediaCoverage);
                const configured = ctx.values.imageQuality || 0;
                const coverage = ctx.sceneCount > 0 ? scenes / ctx.sceneCount : 0;
                return {
                    ok: ctx.images.length > 0 && scenes >= need && configured >= 50,
                    warn: ctx.images.length > 0,
                    detail: `${scenes}/${ctx.sceneCount} 场景有插图 · 目标 ${need} · 输出质量 ${configured}%`,
                    repair: coverage < ctx.target.mediaCoverage
                        ? `为缺图场景补插图，目标覆盖 ${Math.round(ctx.target.mediaCoverage * 100)}%。`
                        : '提高「插图输出质量」到 50% 以上，当前太低会影响成图。',
                };
            },
            caption: (ctx) => {
                const withInfo = ctx.images.filter(asset => asset.prompt || asset.model || (asset.metadata && asset.metadata.alt)).length;
                return {
                    ok: ctx.images.length > 0 && withInfo >= Math.ceil(ctx.images.length * 0.5),
                    warn: withInfo > 0,
                    detail: `${withInfo}/${ctx.images.length} 张图有提示词/模型/替代文本`,
                    repair: '给插图补 prompt、模型或替代文本，保证可复现和无障碍。',
                };
            },
            cover: (ctx) => ({
                ok: ctx.imageRoles.includes('cover'),
                warn: false,
                detail: ctx.imageRoles.includes('cover') ? '有封面图' : '没有封面图',
                repair: '加一张 role=cover 的封面图。',
            }),
            layout: (ctx) => {
                const withLayout = ctx.scenes.filter(scene => Boolean(scene.layout)).length;
                return {
                    ok: ctx.sceneCount > 0 && withLayout >= Math.ceil(ctx.sceneCount * 0.5),
                    warn: withLayout > 0,
                    detail: `${withLayout}/${ctx.sceneCount} 场景指定版式`,
                    repair: '给场景标 image-top / image-full / split 等版式。',
                };
            },
            choice: (ctx) => {
                const maxPerScene = ctx.choices.length === 0 ? 0 : Math.max.apply(null, Array.from(
                    ctx.choices.reduce((map, edge) => {
                        map.set(edge.from, (map.get(edge.from) || 0) + 1);
                        return map;
                    }, new Map()).values()
                ));
                return {
                    ok: ctx.choices.length > 0 && ctx.choices.length / Math.max(1, ctx.sceneCount) >= 0.25 && maxPerScene <= 5,
                    warn: ctx.choices.length > 0,
                    detail: `${ctx.choices.length} 选择 / ${ctx.sceneCount} 场景 · 单场景最多 ${maxPerScene}`,
                    repair: '每 4 个场景至少 1 个选择，单场景选项不超过 5 个。',
                };
            },
            ending: (ctx) => {
                let endings = [];
                if (typeof FormatSystem !== 'undefined') endings = FormatSystem.endingScenes(ctx.graph);
                return {
                    ok: endings.length >= 2,
                    warn: endings.length === 1,
                    detail: `${endings.length} 个结局场景`,
                    repair: '补至少两个可到达结局，形成分支闭环。',
                };
            },
            variable: (ctx) => {
                let unused = [];
                if (typeof FormatSystem !== 'undefined') unused = FormatSystem.unusedVariables(ctx.graph);
                return {
                    ok: ctx.variables.length > 0 && unused.length === 0,
                    warn: ctx.variables.length > 0,
                    detail: `${ctx.variables.length} 个变量 · ${unused.length} 个未使用`,
                    repair: '让声明的变量参与条件或结果，别只声明不用。',
                };
            },
            condition: (ctx) => ({
                ok: ctx.conditionalEdges.length > 0,
                warn: false,
                detail: `${ctx.conditionalEdges.length} 条条件边`,
                repair: '给至少一条选择边加 condition，让状态真正分流。',
            }),
            save: (ctx) => {
                const slots = Number(ctx.values.saveSlots || 6);
                return {
                    ok: ctx.values.allowBack !== false && slots >= 3,
                    warn: slots >= 1,
                    detail: `${slots} 个存档位 · ${ctx.values.allowBack === false ? '禁止回退' : '允许回退'}`,
                    repair: '开启回退并提供至少 3 个存档位。',
                };
            },
            background: (ctx) => {
                const scenes = ctx.scenes.filter(scene => (scene.media || []).some(asset => asset.kind === 'image' && roleIn(['background', 'illustration'])(asset))).length;
                const need = Math.ceil(ctx.sceneCount * Math.max(0.5, ctx.target.mediaCoverage - 0.1));
                return {
                    ok: scenes >= need,
                    warn: scenes > 0,
                    detail: `${scenes}/${ctx.sceneCount} 场景有背景 · 目标 ${need}`,
                    repair: '给场景补背景图，优先 16:9 舞台构图。',
                };
            },
            standing: (ctx) => {
                const scenes = ctx.scenes.filter(scene => (scene.media || []).some(asset => asset.kind === 'image' && asset.role === 'standing')).length;
                const need = Math.ceil(ctx.sceneCount * 0.4);
                return {
                    ok: scenes >= need,
                    warn: scenes > 0,
                    detail: `${scenes}/${ctx.sceneCount} 场景有立绘 · 目标 ${need}`,
                    repair: '给出场场景补角色立绘，保持同一角色造型一致。',
                };
            },
            bgm: (ctx) => {
                const count = countBy(ctx.audios, asset => asset.role === 'bgm');
                return {
                    ok: count > 0,
                    warn: false,
                    detail: `${count} 条 BGM`,
                    repair: '补 BGM，并标注每个场景的情绪。',
                };
            },
            voice: (ctx) => {
                const count = countBy(ctx.audios, asset => roleIn(['voice', 'voiceover'])(asset));
                const need = Math.ceil(ctx.sceneCount * 0.3);
                return {
                    ok: count >= need,
                    warn: count > 0,
                    detail: `${count}/${need} 条语音`,
                    repair: '先给主线和关键对白配音。',
                };
            },
            cg: (ctx) => {
                const count = countBy(ctx.images, asset => roleIn(['cg', 'special'])(asset));
                return {
                    ok: count >= 1,
                    warn: false,
                    detail: `${count} 张 CG`,
                    repair: '在剧情高点插一张 CG，形成记忆点。',
                };
            },
            shots: (ctx) => ({
                ok: ctx.sceneCount >= ctx.target.shots,
                warn: ctx.sceneCount > 0,
                detail: `${ctx.sceneCount} 镜 / 目标 ${ctx.target.shots}`,
                repair: `拆镜到 ${ctx.target.shots} 个，长场景拆成 2–3 镜。`,
            }),
            visual: (ctx) => {
                const scenes = ctx.scenes.filter(scene => (scene.media || []).some(asset => asset.kind === 'video' || (asset.kind === 'image' && roleIn(['illustration', 'background', 'cg', 'clip'])(asset)))).length;
                const need = Math.ceil(ctx.sceneCount * ctx.target.mediaCoverage);
                return {
                    ok: scenes >= need,
                    warn: scenes > 0,
                    detail: `${scenes}/${ctx.sceneCount} 镜有画面 · 目标 ${need}`,
                    repair: '给缺画面的镜头补图或短片。',
                };
            },
            subtitle: (ctx) => {
                const seconds = Number(ctx.values.secondsPerShot || 8);
                const perSecond = ctx.totalChars / Math.max(1, ctx.sceneCount * seconds);
                return {
                    ok: perSecond > 0 && perSecond <= 8,
                    warn: perSecond > 0 && perSecond <= 11,
                    detail: `${perSecond.toFixed(1)} 字/秒`,
                    repair: '降低单镜台词量或延长单镜时长，控制在 10 字/秒以内。',
                };
            },
            audio: (ctx) => {
                const withAudio = ctx.scenes.filter(scene => (scene.media || []).some(asset => asset.kind === 'audio')).length;
                const mix = ctx.values.audioMix || 'stereo';
                return {
                    ok: withAudio >= Math.ceil(ctx.sceneCount * 0.5) && Boolean(ctx.values.audioMix),
                    warn: withAudio > 0,
                    detail: `${withAudio}/${ctx.sceneCount} 镜有声 · 混音 ${mix}`,
                    repair: '补 BGM 或配音，别让视频只有字幕；并在渲染设置里确认混音方案。',
                };
            },
            motion: (ctx) => {
                const strength = Number(ctx.values.motionStrength || 0);
                const encoderConfigured = Boolean(ctx.values.renderer);
                return {
                    ok: strength >= 30 && encoderConfigured,
                    warn: strength > 0 || encoderConfigured,
                    detail: `镜头运动 ${strength}% · 合成器 ${ctx.values.renderer || '未设置'}`,
                    repair: !encoderConfigured
                        ? '在「视频 → 渲染与合成」里选合成器（FFmpeg / WebCodecs / 云端）。'
                        : '提高镜头运动强度，让分镜有推拉或摇移。',
                };
            },
            assets: (ctx) => {
                const withAsset = ctx.scenes.filter(scene => (scene.media || []).length > 0).length;
                return {
                    ok: withAsset >= Math.ceil(ctx.sceneCount * ctx.target.mediaCoverage),
                    warn: withAsset > 0,
                    detail: `${withAsset}/${ctx.sceneCount} 场景有资产`,
                    repair: '给场景补图、音频或视频资产。',
                };
            },
            quest: (ctx) => {
                const declared = ctx.variables.filter(variable => /quest|task|任务|目标/.test(String(variable.name || variable.id || ''))).length;
                return {
                    ok: declared > 0,
                    warn: false,
                    detail: `${declared} 个任务/目标变量`,
                    repair: '声明一个 quest/task 变量，让玩家知道当前目标。',
                };
            },
            engine: (ctx) => ({
                ok: Boolean(ctx.values.engine),
                warn: false,
                detail: `目标引擎 ${ctx.values.engine || '未设置'}`,
                repair: '在形态设置里选目标引擎（Godot / Unity / Web）。',
            }),
        };

        // ==================== 要素规格 ====================

        const ELEMENT_SPECS = {
            text: {
                required: [
                    { id: 'body', label: '正文体量', weight: 3, metric: 'body' },
                    { id: 'titles', label: '章节标题与正文', weight: 2, metric: 'titles' },
                    { id: 'mainline', label: '主线连贯', weight: 2, metric: 'mainline' },
                    { id: 'rhythm', label: '句子节奏', weight: 1, metric: 'rhythm' },
                ],
                optional: [
                    { id: 'dialogue', label: '人物对白', weight: 1, metric: 'dialogue' },
                    { id: 'cover', label: '封面图', weight: 1, metric: 'cover' },
                ],
            },
            illustrated: {
                required: [
                    { id: 'body', label: '正文体量', weight: 2, metric: 'body' },
                    { id: 'image', label: '插图覆盖', weight: 3, metric: 'image' },
                    { id: 'caption', label: '图注与提示词', weight: 2, metric: 'caption' },
                ],
                optional: [
                    { id: 'layout', label: '图文版式', weight: 1, metric: 'layout' },
                    { id: 'cover', label: '封面图', weight: 1, metric: 'cover' },
                    { id: 'dialogue', label: '人物对白', weight: 1, metric: 'dialogue' },
                ],
            },
            interactive: {
                required: [
                    { id: 'choice', label: '选择出口', weight: 3, metric: 'choice' },
                    { id: 'ending', label: '可到达结局', weight: 2, metric: 'ending' },
                    { id: 'variable', label: '状态变量', weight: 2, metric: 'variable' },
                    { id: 'save', label: '存档与回退', weight: 1, metric: 'save' },
                ],
                optional: [
                    { id: 'condition', label: '条件分支', weight: 2, metric: 'condition' },
                    { id: 'body', label: '正文体量', weight: 1, metric: 'body' },
                ],
            },
            galgame: {
                required: [
                    { id: 'dialogue', label: '对白密度', weight: 2, metric: 'dialogue' },
                    { id: 'background', label: '背景覆盖', weight: 3, metric: 'background' },
                    { id: 'standing', label: '立绘覆盖', weight: 2, metric: 'standing' },
                    { id: 'bgm', label: 'BGM', weight: 1, metric: 'bgm' },
                ],
                optional: [
                    { id: 'voice', label: '语音覆盖', weight: 2, metric: 'voice' },
                    { id: 'cg', label: 'CG 节点', weight: 1, metric: 'cg' },
                    { id: 'choice', label: '剧情分支', weight: 1, metric: 'choice' },
                ],
            },
            video: {
                required: [
                    { id: 'shots', label: '分镜数量', weight: 3, metric: 'shots' },
                    { id: 'visual', label: '镜头画面', weight: 3, metric: 'visual' },
                    { id: 'subtitle', label: '字幕节奏', weight: 2, metric: 'subtitle' },
                    { id: 'audio', label: '声音设计', weight: 1, metric: 'audio' },
                ],
                optional: [
                    { id: 'motion', label: '镜头运动', weight: 1, metric: 'motion' },
                    { id: 'body', label: '旁白体量', weight: 1, metric: 'body' },
                ],
            },
            game: {
                required: [
                    { id: 'choice', label: '可玩选择', weight: 3, metric: 'choice' },
                    { id: 'variable', label: '状态系统', weight: 2, metric: 'variable' },
                    { id: 'ending', label: '结局闭环', weight: 2, metric: 'ending' },
                    { id: 'assets', label: '场景资产', weight: 2, metric: 'assets' },
                ],
                optional: [
                    { id: 'quest', label: '任务目标', weight: 2, metric: 'quest' },
                    { id: 'engine', label: '目标引擎', weight: 1, metric: 'engine' },
                    { id: 'shots', label: '场景规模', weight: 1, metric: 'shots' },
                ],
            },
        };

        // ==================== 评估 ====================

        function statusOf(element, result) {
            if (result.ok) return 'pass';
            if (result.warn) return 'warn';
            return element.kind === 'optional' ? 'skip' : 'fail';
        }

        function evaluate(form, graph, media, profile) {
            const spec = ELEMENT_SPECS[form];
            if (!spec) return null;
            const ctx = collectContext(graph, media, profile, form);
            const elements = [];
            for (const kind of ['required', 'optional']) {
                for (const raw of spec[kind]) {
                    const measure = METRICS[raw.metric];
                    const result = measure ? measure(ctx) : { ok: false, warn: false, detail: '未实现', repair: '' };
                    elements.push(Object.assign({}, raw, {
                        kind,
                        status: statusOf(Object.assign({ kind }, raw), result),
                        detail: result.detail,
                        repair: result.repair,
                    }));
                }
            }
            const total = elements.reduce((sum, item) => sum + (item.kind === 'required' ? item.weight : 0), 0);
            const earned = elements.reduce((sum, item) => sum + (item.kind === 'required'
                ? item.weight * (item.status === 'pass' ? 1 : item.status === 'warn' ? 0.5 : 0) : 0), 0);
            const score = Math.round((earned / Math.max(1, total)) * 100);
            const failed = elements.filter(item => item.kind === 'required' && item.status !== 'pass');
            return {
                form,
                label: LABELS[form] || form,
                icon: ICONS[form] || '',
                score,
                ready: failed.length === 0,
                status: failed.length === 0 ? 'ready' : score >= 60 ? 'partial' : 'empty',
                elements,
                gaps: failed.map(item => ({
                    id: item.id, label: item.label, form,
                    severity: item.status === 'fail' ? 'error' : 'warn',
                    detail: item.detail, repair: item.repair,
                })),
                optionalReady: elements.filter(item => item.kind === 'optional' && item.status === 'pass').length,
                optionalTotal: elements.filter(item => item.kind === 'optional').length,
            };
        }

        /** 跨形态对齐矩阵：同一份内容在六种形态下各缺什么 */
        function alignmentMatrix(graph, media, profiles) {
            const profileMap = profiles || {};
            return ORDER.map(form => {
                const report = evaluate(form, graph, media, profileMap[form]);
                return {
                    form,
                    label: report.label,
                    icon: report.icon,
                    score: report.score,
                    status: report.status,
                    ready: report.ready,
                    missing: report.gaps.map(gap => gap.label),
                    optional: `${report.optionalReady}/${report.optionalTotal}`,
                };
            });
        }

        /** 按缺口归并成一份可执行的补齐清单 */
        function repairPlan(reports, limit) {
            const seen = new Set();
            const plans = [];
            for (const report of reports || []) {
                for (const gap of report.gaps || []) {
                    const key = `${gap.id}:${gap.repair}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    plans.push(Object.assign({}, gap, {
                        formName: report.label,
                        priority: gap.severity === 'error' ? 1 : 2,
                        affectedForms: [report.form],
                    }));
                }
            }
            plans.sort((a, b) => a.priority - b.priority);
            return typeof limit === 'number' ? plans.slice(0, limit) : plans;
        }

        return {
            ORDER,
            LABELS,
            ICONS,
            ELEMENT_SPECS,
            collectContext,
            evaluate,
            alignmentMatrix,
            repairPlan,
        };
    })();
