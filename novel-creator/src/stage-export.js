    // ║  模块 42：演出产物导出                                            ║
    // ║  StageExport — Galgame 独立播放器 / 视频分镜清单 + FFmpeg 脚本       ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module StageExport
     *
     * 演出预演的数据从 RuntimeStages 来，导出也用同一份，不会出现两套结果。
     *   - galgameHtml()：独立可玩 HTML，内嵌场景/台词/选项数据，无 eval，支持存档与自动播放
     *   - videoPackage()：镜头清单 JSON、SRT、FFmpeg concat 脚本、剪辑 CSV
     */

    const StageExport = (() => {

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

        function jsonForScript(value) {
            return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
        }

        function safeUrl(value) {
            return str(value).replace(/['"\\]/g, '').replace(/javascript:/gi, '').replace(/data:text\/html/gi, '');
        }

        function sceneChoices(graph, sceneId, scenes) {
            const edges = graph && Array.isArray(graph.edges) ? graph.edges : [];
            return edges
                .filter(edge => edge && edge.from === sceneId)
                .map(edge => {
                    const target = str(edge.to || edge.target);
                    const matched = scenes.find(scene => scene.sceneId === target || scene.title === target || scene.sceneId === `ch${target}`);
                    return {
                        label: str(edge.label, '继续'),
                        target: matched ? matched.sceneId : target,
                        condition: str(edge.condition),
                    };
                });
        }

        /** 播放器主体：写成具名函数，toString() 后嵌进 HTML，不引用任何外部闭包 */
        function ncGalgamePlayer() {
            var data = window.__NC_GALGAME_DATA__ || {};
            var profile = data.profile || {};
            var scenes = data.scenes || [];
            var app = document.getElementById('app');
            var state = { scene: 0, line: 0, auto: false, skip: false, timer: null };
            var storageKey = 'nc-galgame-' + String(data.id || 'default');

            function esc(value) {
                return String(value === undefined || value === null ? '' : value)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            }

            function safeUrl(value) {
                return String(value || '').replace(/['"\\]/g, '').replace(/javascript:/gi, '');
            }

            function currentScene() {
                return scenes[state.scene] || { sceneId: '', title: '', lines: [], choices: [], assets: {} };
            }

            function backgroundCss(scene) {
                var url = safeUrl(scene.assets && scene.assets.background);
                if (url) return "background-image:url('" + url + "');background-size:cover;background-position:center";
                return 'background:linear-gradient(150deg,#1b2340,#3d2b48 60%,#121522)';
            }

            function figureHtml(scene) {
                var figures = (scene.assets && scene.assets.figures) || [];
                return figures.map(function (item, index) {
                    var url = safeUrl(item && (item.url || item.src));
                    return '<div class="figure slot-' + (index % 2) + '">' +
                        (url ? '<img src="' + url + '" alt="">' : '<span>立绘 ' + (index + 1) + '</span>') + '</div>';
                }).join('');
            }

            function render() {
                var scene = currentScene();
                var line = scene.lines[state.line];
                var opacity = Number(profile.dialogueOpacity || 0.88);
                var speed = Number(profile.textSpeed || 28);
                var head = '<div class="stage" style="' + backgroundCss(scene) + '">' +
                    '<div class="figures">' + figureHtml(scene) + '</div>' +
                    '<div class="scene-title">' + esc(scene.title) + '</div>';

                if (line) {
                    var voice = line.voice && scene.assets && scene.assets.voice;
                    head += '<div class="dialogue" style="opacity:' + opacity + '">' +
                        '<div class="speaker">' + esc(line.speaker) + '</div>' +
                        '<div class="line" data-role="line">' + esc(line.text) + '</div>' +
                        '<div class="hints">' + (voice ? '🔊 ' : '') + (line.waitMs ? '⏱ ' + line.waitMs + 'ms' : '') +
                        (line.flash ? ' ✨' : '') + (line.shake ? ' 💥' : '') + (line.black ? ' ⬛' : '') + '</div>' +
                        '</div>' +
                        '<div class="controls">' +
                        '<button data-action="next">继续 ▶</button>' +
                        '<button data-action="auto">' + (state.auto ? '自动 ON' : '自动 OFF') + '</button>' +
                        '<button data-action="skip">' + (state.skip ? '跳过 ON' : '跳过 OFF') + '</button>' +
                        '<button data-action="save">存档</button>' +
                        '<button data-action="load">读档</button>' +
                        '</div></div>';
                    app.innerHTML = head;
                    if (state.auto || state.skip) {
                        if (state.timer) clearTimeout(state.timer);
                        state.timer = setTimeout(function () { advance(); }, state.skip ? 20 : Math.max(120, esc(line.text).length * speed));
                    }
                    return;
                }

                var choices = scene.choices || [];
                if (choices.length > 0) {
                    head += '<div class="choices">' + choices.map(function (choice, index) {
                        return '<button data-choice="' + index + '">' + esc(choice.label) + '</button>';
                    }).join('') + '</div>';
                } else {
                    head += '<div class="dialogue" style="opacity:' + opacity + '"><div class="speaker">结局</div>' +
                        '<div class="line">' + esc(scene.title || '全文完') + '</div></div>' +
                        '<div class="controls"><button data-action="restart">重新开始</button>' +
                        '<button data-action="load">读档</button></div>';
                }
                app.innerHTML = head + '</div>';
            }

            function goto(target) {
                for (var index = 0; index < scenes.length; index += 1) {
                    if (scenes[index].sceneId === target || scenes[index].title === target) {
                        state.scene = index;
                        state.line = 0;
                        render();
                        return;
                    }
                }
                state.scene = Math.min(scenes.length, state.scene + 1);
                state.line = 0;
                render();
            }

            function advance() {
                var scene = currentScene();
                if (state.line < scene.lines.length) {
                    state.line += 1;
                    render();
                    return;
                }
                if (state.scene + 1 < scenes.length) goto(scenes[state.scene + 1].sceneId);
                else render();
            }

            function save() {
                try {
                    window.localStorage.setItem(storageKey, JSON.stringify({ scene: state.scene, line: state.line }));
                } catch (_) { /* 隐私模式忽略 */ }
            }

            function load() {
                try {
                    var raw = window.localStorage.getItem(storageKey);
                    if (!raw) return;
                    var data = JSON.parse(raw);
                    state.scene = Number(data.scene) || 0;
                    state.line = Number(data.line) || 0;
                    render();
                } catch (_) { /* 忽略损坏存档 */ }
            }

            app.addEventListener('click', function (event) {
                var target = event.target;
                if (!target || !target.getAttribute) return;
                var action = target.getAttribute('data-action');
                var choice = target.getAttribute('data-choice');
                if (choice !== null && choice !== undefined) {
                    var scene = currentScene();
                    var selected = (scene.choices || [])[Number(choice)];
                    if (selected) goto(selected.target);
                    return;
                }
                if (action === 'next') advance();
                else if (action === 'auto') { state.auto = !state.auto; render(); }
                else if (action === 'skip') { state.skip = !state.skip; render(); }
                else if (action === 'save') save();
                else if (action === 'load') load();
                else if (action === 'restart') { state.scene = 0; state.line = 0; render(); }
            });

            if (window.addEventListener) {
                window.addEventListener('keydown', function (event) {
                    if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        advance();
                    }
                });
            }

            render();
        }

        /**
         * 生成独立 Galgame HTML。
         * @param {object} plan RuntimeStages.buildGalgameStagePlan() 的结果
         * @param {Array<{sceneId, entries}>} timelines 逐句时间线
         * @param {object} options { graph, profile, title, id }
         */
        function galgameHtml(plan, timelines, options) {
            const opts = options || {};
            const source = record(plan);
            const profile = record(opts.profile);
            const timelineMap = new Map();
            for (const item of Array.isArray(timelines) ? timelines : []) {
                const entry = record(item);
                if (entry.sceneId) timelineMap.set(entry.sceneId, entry.entries || []);
            }
            const scenes = (Array.isArray(source.scenes) ? source.scenes : []).map((sceneItem) => {
                const scene = record(sceneItem);
                const entries = timelineMap.get(scene.sceneId) || [];
                return {
                    sceneId: str(scene.sceneId),
                    title: str(scene.title, str(scene.sceneId)),
                    lines: entries.map((entry) => ({
                        speaker: str(entry.speaker, '旁白'),
                        text: str(entry.text),
                        narrative: Boolean(entry.narrative),
                        voice: Boolean(entry.voice),
                        waitMs: num(entry.waitMs, 0, 0, 10000),
                        flash: Boolean(entry.flash),
                        shake: Boolean(entry.shake),
                        black: Boolean(entry.black),
                    })),
                    choices: sceneChoices(opts.graph, scene.sceneId, (Array.isArray(source.scenes) ? source.scenes : []).map(item => record(item))),
                    assets: {
                        background: safeUrl(record(scene.background).url || record(scene.background).src),
                        voice: safeUrl(record(scene.voice).url || record(scene.voice).src),
                        figures: (Array.isArray(scene.figures) ? scene.figures : []).map(item => ({
                            url: safeUrl(record(item).url || record(item).src),
                        })),
                    },
                };
            });

            const data = {
                id: str(opts.id, 'galgame'),
                title: str(opts.title, 'Galgame 演出'),
                profile: {
                    textSpeed: num(profile.textSpeed, 28, 10, 80),
                    dialogueOpacity: num(profile.dialogueOpacity, 0.88, 0.5, 0.98),
                    renderMode: str(profile.renderMode, 'canvas'),
                    transition: str(profile.transition, 'fade'),
                    resolutionScale: num(profile.resolutionScale, 1, 0.5, 2),
                    fullscreen: Boolean(profile.fullscreen),
                },
                scenes,
            };
            const css = `
*{box-sizing:border-box}body{margin:0;background:#0c0f18;color:#eef1ff;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
#app{max-width:1280px;margin:0 auto;height:100vh;min-height:640px;position:relative;overflow:hidden}
.stage{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;padding:36px}
.scene-title{position:absolute;top:24px;left:36px;font-size:14px;letter-spacing:.12em;color:#cfd6ff;opacity:.8}
.figures{position:absolute;right:5%;bottom:190px;width:55%;height:60%;display:flex;align-items:flex-end;justify-content:center;gap:12px;pointer-events:none}
.figure{width:46%;height:100%;display:flex;align-items:flex-end;justify-content:center;border-radius:14px;background:rgba(255,255,255,.04);color:#8b93a7;font-size:12px;overflow:hidden}
.figure img{width:100%;height:100%;object-fit:contain}
.dialogue{position:relative;background:rgba(12,15,28,.9);border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:18px 22px;min-height:130px}
.speaker{display:inline-block;font-weight:700;color:#7ee2b8;border-bottom:2px solid #7ee2b8;margin-bottom:10px}
.line{font-size:18px;line-height:1.8}
.hints{font-size:11px;color:#8b93a7;margin-top:8px}
.controls{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
button{background:rgba(255,255,255,.08);color:#eef1ff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:7px 12px;cursor:pointer;font-size:12px}
button:hover{background:rgba(126,226,184,.18)}
.choices{display:flex;flex-direction:column;gap:10px;margin-top:16px}
.choices button{font-size:15px;text-align:left;padding:12px 16px}
`;
            return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(data.title)}</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script id="nc-galgame-data" type="application/json">${jsonForScript(data)}<\/script>
<script>window.__NC_GALGAME_DATA__ = ${jsonForScript(data)};(${ncGalgamePlayer.toString()})();<\/script>
</body>
</html>`;
        }

        function escapeHtml(text) {
            return str(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        }

        function stamp(seconds) {
            const value = Math.max(0, Math.floor(num(seconds, 0, 0, 86400)));
            const minutes = Math.floor(value / 60);
            const rest = value % 60;
            return `00:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')},000`;
        }

        function buildSrt(shots, cues) {
            if (typeof RuntimeStages !== 'undefined' && RuntimeStages.srtOf) return RuntimeStages.srtOf(cues);
            return (cues || []).map((cue, index) =>
                `${index + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${(cue.lines || []).join('\n')}\n`
            ).join('\n');
        }

        function csvCell(value) {
            return `"${str(value).replace(/"/g, '""')}"`;
        }

        /**
         * 视频交付包：镜头清单 + SRT + concat + FFmpeg 脚本 + 剪辑 CSV。
         */
        function videoPackage(shots, cues, options) {
            const opts = options || {};
            const list = (Array.isArray(shots) ? shots : []).map((shot, index) => record(shot));
            const cueList = Array.isArray(cues) ? cues : [];
            const fps = num(opts.fps, 30, 12, 120);
            const manifest = {
                version: 1,
                title: str(opts.title, '视频分镜'),
                fps,
                totalDuration: list.reduce((sum, shot) => sum + num(shot.duration, 0, 0, 3600), 0),
                shots: list.map((shot, index) => ({
                    index: num(shot.index, index, 0, 9999),
                    sceneId: str(shot.sceneId),
                    title: str(shot.title),
                    duration: num(shot.duration, 0, 0, 3600),
                    size: str(shot.size, 'medium'),
                    move: str(shot.move, 'static'),
                    transition: str(shot.transition, 'cut'),
                    text: str(shot.text),
                    cues: cueList.filter(cue => num(cue.shotIndex, -1, -1, 9999) === num(shot.index, index, 0, 9999))
                        .map(cue => ({ start: num(cue.start, 0, 0, 86400), end: num(cue.end, 0, 0, 86400), lines: cue.lines || [] })),
                })),
            };
            const concat = list.map((shot, index) =>
                `file 'shot-${String(index + 1).padStart(3, '0')}.mp4'\nduration ${num(shot.duration, 1, 1, 3600)}`
            ).join('\n') + (list.length > 0 ? `\nfile 'shot-${String(list.length).padStart(3, '0')}.mp4'\n` : '');
            const commands = [
                '# 1) 先分别生成 shot-001.mp4 ...（素材可来自图像/视频生成节点）',
                '# 2) 按镜头时长拼接',
                "ffmpeg -f concat -safe 0 -i shots.txt -c copy video-silent.mp4",
                '# 3) 混入字幕（mov_text 兼容 MP4）',
                'ffmpeg -i video-silent.mp4 -i subtitles.srt -c copy -c:s mov_text -metadata:s:s:0 language=chi output.mp4',
            ];
            const csv = ['shot,scene_id,title,duration,size,move,transition,text']
                .concat(manifest.shots.map(shot => [
                    shot.index + 1, shot.sceneId, shot.title, shot.duration, shot.size, shot.move, shot.transition, shot.text,
                ].map(csvCell).join(',')))
                .join('\n');
            return {
                manifest,
                manifestJson: JSON.stringify(manifest, null, 2),
                srt: buildSrt(list, cueList),
                concat,
                commands: commands.join('\n'),
                csv,
                files: {
                    'shots.json': JSON.stringify(manifest, null, 2),
                    'subtitles.srt': buildSrt(list, cueList),
                    'shots.txt': concat,
                    'render.sh': commands.join('\n') + '\n',
                    'shot-list.csv': csv,
                },
            };
        }

        return { galgameHtml, videoPackage, jsonForScript, sceneChoices, stamp };
    })();
