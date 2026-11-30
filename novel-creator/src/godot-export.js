    // ║  模块 43：Godot 场景骨架导出                                      ║
    // ║  GodotExport — 把互动/游戏图导出为 Godot 4 可打开的项目骨架         ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module GodotExport
     *
     * 参考 Godot 4 的 scene / resource / GDScript 组织方式：
     *   - project.godot：可双击打开的项目入口与窗口/渲染设置
     *   - scenes/Game.tscn：一个界面场景（背景、立绘、对话框、选项容器）
     *   - scripts/Game.gd：数据驱动状态机，条件与效果编译成 GDScript match 分支
     *   - data/story.json：完整游戏图，供外部工具或后续扩展读取
     *
     * 不做资产管线：图片/音频只需要按 assets/README.md 放到对应目录即可。
     */

    const GodotExport = (() => {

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

        function gdString(value) {
            return JSON.stringify(str(value)).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        }

        /** GameRuntime AST → GDScript 表达式（不用 eval，纯字符串生成） */
        function gdExpr(node) {
            if (!node) return 'false';
            switch (node.t) {
                case 'num': return String(num(node.v, 0, -1e12, 1e12));
                case 'str': return gdString(node.v);
                case 'bool': return node.v ? 'true' : 'false';
                case 'var': return `state["vars"].get(${gdString(node.n)}, 0)`;
                case 'not': return `(not (${gdExpr(node.a)}))`;
                case 'neg': return `(-(${gdExpr(node.a)}))`;
                case 'and': return `((${gdExpr(node.a)}) and (${gdExpr(node.b)}))`;
                case 'or': return `((${gdExpr(node.a)}) or (${gdExpr(node.b)}))`;
                case 'cmp': {
                    const ops = { '==': '==', '!=': '!=', '>': '>', '<': '<', '>=': '>=', '<=': '<=' };
                    const op = ops[node.op] || '==';
                    return `((${gdExpr(node.a)}) ${op} (${gdExpr(node.b)}))`;
                }
                case 'bin': {
                    const ops = { '+': '+', '-': '-', '*': '*', '/': '/', '%': '%' };
                    const op = ops[node.op] || '+';
                    return `((${gdExpr(node.a)}) ${op} (${gdExpr(node.b)}))`;
                }
                case 'call': {
                    if (node.n === 'min' || node.n === 'max') {
                        const values = (node.args || []).map(gdExpr);
                        if (values.length === 0) return '0';
                        let expression = values[0];
                        for (let index = 1; index < values.length; index += 1) {
                            expression = `${node.n}(${expression}, ${values[index]})`;
                        }
                        return expression;
                    }
                    if (node.n === 'roll') {
                        const sides = Math.max(1, Math.round(num(node.args && node.args[0] && node.args[0].v, 6, 1, 1000)));
                        return `(randi() % ${sides} + 1)`;
                    }
                    return '0';
                }
                default: return 'false';
            }
        }

        function gdCondition(choice) {
            if (!choice.condition || !choice.condition.ast) return 'true';
            return gdExpr(choice.condition.ast);
        }

        function gdEffectStatement(effect) {
            const item = record(effect);
            const key = str(item.key);
            if (!key) return '';
            if (item.type === 'give') return `state["inventory"].append(${gdString(key)})`;
            if (item.type === 'take') return `state["inventory"].erase(${gdString(key)})`;
            if (item.type !== 'assign') return '';
            const lhs = `state["vars"][${gdString(key)}]`;
            const expression = gdExpr(item.expr);
            if (item.op === '+=') return `${lhs} = ${lhs} + (${expression})`;
            if (item.op === '-=') return `${lhs} = ${lhs} - (${expression})`;
            if (item.op === '*=') return `${lhs} = ${lhs} * (${expression})`;
            if (item.op === '/=') return `${lhs} = ${lhs} / max(1, (${expression}))`;
            return `${lhs} = ${expression}`;
        }

        function choiceCode(scene, choice, index) {
            return {
                id: str(choice.id, `${scene.id}#${index}`),
                text: str(choice.text, '继续'),
                target: str(choice.targetId || choice.target),
                ending: str(choice.ending),
                condition: gdCondition(choice),
                effects: (Array.isArray(choice.effects) ? choice.effects : []).map(gdEffectStatement).filter(Boolean),
            };
        }

        function escapeTscn(value) {
            return str(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
        }

        function projectFile(name, profile) {
            const width = num(profile.width, 1920, 320, 7680);
            const height = num(profile.height, 1080, 240, 4320);
            const fps = num(profile.targetFps, 60, 30, 120);
            const renderer = profile.engine === 'unity' ? 'gl_compatibility' : 'forward_plus';
            return `[application]

config_version=5

application/config/name="${escapeTscn(name)}"
application/config/description="由 Novel Creator 导出的互动小说骨架"
run/main_scene="res://scenes/Game.tscn"
config/features=PackedStringArray("4.2", "GL Compatibility")

[display]

window/size/viewport_width=${width}
window/size/viewport_height=${height}
window/stretch/mode="canvas_items"

[physics]

common/physics_ticks_per_second=${fps}

[rendering]

renderer/rendering_method="${renderer}"
renderer/rendering_method.mobile="${renderer}"

[filesystem]

import/blender/enabled=false
`.trim() + '\n';
        }

        function sceneFile(title) {
            return `[gd_scene load_steps=2 format=3 uid="uid://ncstory"]

[ext_resource type="Script" path="res://scripts/Game.gd" id="1_game"]

[node name="Game" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
script = ExtResource("1_game")

[node name="Background" type="TextureRect" parent="."]
layout_mode = 1
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
stretch_mode = 5

[node name="Figure" type="TextureRect" parent="."]
layout_mode = 1
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
stretch_mode = 5

[node name="Dialogue" type="Panel" parent="."]
layout_mode = 1
anchors_preset = 12
anchor_top = 1.0
anchor_right = 1.0
anchor_bottom = 1.0
offset_top = -240.0
offset_right = 0.0
offset_bottom = 0.0

[node name="Speaker" type="Label" parent="Dialogue"]
layout_mode = 1
anchors_preset = 10
anchor_right = 1.0
offset_left = 24.0
offset_top = 16.0
offset_right = -24.0
offset_bottom = 48.0

[node name="Text" type="RichTextLabel" parent="Dialogue"]
layout_mode = 1
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
offset_left = 24.0
offset_top = 56.0
offset_right = -24.0
offset_bottom = -16.0
bbcode_enabled = false

[node name="Choices" type="VBoxContainer" parent="."]
layout_mode = 1
anchors_preset = 8
anchor_top = 0.55
anchor_bottom = 0.55
offset_left = 48.0
offset_top = 0.0
offset_bottom = 0.0

[node name="Hint" type="Label" parent="."]
layout_mode = 1
anchors_preset = 10
anchor_right = 1.0
offset_left = 24.0
offset_top = 16.0
offset_right = -24.0
offset_bottom = 44.0
text = ${gdString(str(title, '互动小说'))}

[node name="NextButton" type="Button" parent="."]
layout_mode = 1
anchors_preset = 3
anchor_left = 1.0
anchor_top = 1.0
anchor_right = 1.0
anchor_bottom = 1.0
offset_left = -140.0
offset_top = -56.0
offset_right = -24.0
offset_bottom = -20.0
text = "继续"
`.trim() + '\n';
        }

        function scriptFile(story, warnings) {
            const choices = Array.isArray(story.choices) ? story.choices : [];
            const conditionCases = choices.map(choice =>
                `\t\t${gdString(choice.id)}:\n\t\t\treturn ${choice.condition}`
            ).join('\n');
            const effectBlocks = choices
                .filter(choice => Array.isArray(choice.effects) && choice.effects.length > 0)
                .map(choice => `\t\t${gdString(choice.id)}:\n${choice.effects.map(line => `\t\t\t${line}`).join('\n')}`)
                .join('\n');

            const header = `# 由 Novel Creator 生成，可在 Godot 4 中直接打开。
# 条件与效果已编译为 GDScript；完整图数据见 data/story.json。
extends Control

const STORY := ${JSON.stringify(story, null, 2).split('\n').join('\n')}
const SAVE_PATH := "user://novel_creator_save.json"

var state := {"scene": "", "vars": {}, "inventory": []}

func _ready() -> void:
\tstate["scene"] = STORY.get("start", "")
\tfor item in STORY.get("variables", []):
\t\tstate["vars"][item] = 0
\tstate["vars"].merge(STORY.get("initialVars", {}))
\t$NextButton.pressed.connect(_on_next_pressed)
\tshow_scene(state["scene"])

func show_scene(scene_id: String) -> void:
\tstate["scene"] = scene_id
\tvar scene: Dictionary = STORY.get("scenes", {}).get(scene_id, {})
\t$Hint.text = str(scene.get("title", scene_id))
\t$Text.text = str(scene.get("text", ""))
\t$Speaker.text = str(scene.get("speaker", "旁白"))
\tvar figure_path := str(scene.get("figure", ""))
\t$Figure.texture = load(figure_path) if figure_path != "" and FileAccess.file_exists(figure_path) else null
\tvar background_path := str(scene.get("background", ""))
\tvar background := load(background_path) if background_path != "" and FileAccess.file_exists(background_path) else null
\tif background:
\t\t$Background.texture = background
\tvar container := $Choices
\tfor child in container.get_children():
\t\tchild.queue_free()
\tfor choice in scene.get("choices", []):
\t\tif not check_condition(str(choice.get("id", ""))):
\t\t\tcontinue
\t\tvar button := Button.new()
\t\tbutton.text = str(choice.get("text", "继续"))
\t\tbutton.pressed.connect(_on_choice_pressed.bind(choice))
\t\tcontainer.add_child(button)
\t$NextButton.visible = scene.get("choices", []).size() == 0

func check_condition(choice_id: String) -> bool:
\tmatch choice_id:
${conditionCases || '\t\t_:\n\t\t\treturn true'}
\treturn true

func apply_effects(choice_id: String) -> void:
\tmatch choice_id:
${effectBlocks || '\t\t_:\n\t\t\tpass'}
\tpass

func go_to(target: String) -> void:
\tif target == "":
\t\t$Text.text = "全文完"
\t\treturn
\tshow_scene(target)

func _on_choice_pressed(choice: Dictionary) -> void:
\tvar choice_id := str(choice.get("id", ""))
\tapply_effects(choice_id)
\tgo_to(str(choice.get("target", "")))

func _on_next_pressed() -> void:
\tvar scene: Dictionary = STORY.get("scenes", {}).get(state["scene"], {})
\tvar rest: Array = scene.get("lines", [])
\tif not rest.is_empty():
\t\tvar line: Dictionary = rest.pop_front()
\t\t$Speaker.text = str(line.get("speaker", "旁白"))
\t\t$Text.text = str(line.get("text", ""))
\t\tscene["lines"] = rest
\t\treturn
\tgo_to(str(scene.get("next", "")))

func save_game() -> void:
\tvar file := FileAccess.open(SAVE_PATH, FileAccess.WRITE)
\tif file:
\t\tfile.store_string(JSON.stringify(state))
\t\tfile.close()

func load_game() -> void:
\tif not FileAccess.file_exists(SAVE_PATH):
\t\treturn
\tvar file := FileAccess.open(SAVE_PATH, FileAccess.READ)
\tif file:
\t\tvar parsed = JSON.parse_string(file.get_as_text())
\t\tif parsed is Dictionary:
\t\t\tstate = parsed
\t\tfile.close()
\tshow_scene(str(state.get("scene", "")))
`;
            const note = warnings.length > 0
                ? '\n# 导出提醒：\n' + warnings.map(item => `# - ${str(item).replace(/\n/g, ' ')}`).join('\n') + '\n'
                : '';
            return header + note;
        }

        function readme(title, files) {
            return `# ${str(title, '互动小说')} · Godot 4 项目骨架

由 Novel Creator 从现有互动/游戏图导出。直接用 Godot 4 打开本目录（\`project.godot\` 在项目根）。

## 文件

${Object.keys(files).map(name => `- \`${name}\``).join('\n')}

## 运行

1. 打开 Godot 4 → 导入 → 选择本目录的 \`project.godot\`
2. 打开 \`scenes/Game.tscn\` 后按 F6，或把主场景设为它后按 F5
3. 选项条件与变量效果已经编译在 \`scripts/Game.gd\` 的 \`match\` 分支里

## 资产

把图片/音频放进 \`assets/\`，然后在 \`data/story.json\` 里给场景填 \`background\` / \`figure\` 路径，
例如 \`res://assets/bg-rain.png\`。缺省会用纯色背景与空立绘。

## 边界

- 这是可直接运行的场景骨架，不是美术成品；不包含导入好的贴图资源
- 复杂运行时逻辑（存档槽 UI、语音、转场动画）需要按项目需求继续扩展
- 重新导出会覆盖同名文件，请先备份自定义修改
`;
        }

        /**
         * 从 GameRuntime.buildGameGraph() 的结果生成 Godot 4 项目文件。
         */
        function exportGodot(game, options) {
            const opts = options || {};
            const source = record(game);
            const profile = record(opts.profile);
            const warnings = [];
            const scenes = {};
            const sceneList = Array.isArray(source.scenes) ? source.scenes : [];
            const choices = [];

            for (const raw of sceneList) {
                const scene = record(raw);
                const id = str(scene.id);
                if (!id) continue;
                const lines = [];
                const prose = str(scene.prose || scene.content);
                if (prose) lines.push({ speaker: str(scene.speaker, '旁白'), text: prose });
                for (const line of Array.isArray(scene.lines) ? scene.lines : []) {
                    const item = record(line);
                    if (str(item.text)) lines.push({ speaker: str(item.speaker, '旁白'), text: str(item.text) });
                }
                const sceneChoices = (Array.isArray(scene.choices) ? scene.choices : []).map((choice, index) => {
                    const compiled = choiceCode(scene, record(choice), index);
                    choices.push(compiled);
                    return {
                        id: compiled.id,
                        text: compiled.text,
                        target: compiled.target,
                        ending: compiled.ending,
                    };
                });
                if (scene.ending) {
                    warnings.push(`场景 ${id} 是结局，选项与结局标记已写进 story.json`);
                }
                scenes[id] = {
                    id,
                    title: str(scene.title, id),
                    text: str(scene.prose || scene.content).slice(0, 200),
                    speaker: '旁白',
                    background: str(scene.background, ''),
                    figure: str(scene.figure, ''),
                    lines,
                    next: sceneChoices.length === 0 && sceneList.length > 1
                        ? str(sceneList[sceneList.indexOf(raw) + 1] && sceneList[sceneList.indexOf(raw) + 1].id)
                        : '',
                    choices: sceneChoices,
                };
            }

            const variables = [];
            const initialVars = {};
            let variableDefs = [];
            if (source.vars && typeof source.vars === 'object' && !Array.isArray(source.vars)) {
                variableDefs = Object.entries(source.vars).map(([name, value]) => ({ name, value }));
            } else if (Array.isArray(source.variables)) {
                variableDefs = source.variables;
            }
            for (const item of variableDefs) {
                const def = record(item);
                const name = str(def.name || def.key || def);
                if (!name) continue;
                variables.push(name);
                initialVars[name] = def.value === undefined ? 0 : def.value;
            }

            const story = {
                id: str(source.id, 'interactive-story'),
                title: str(opts.title || source.title, '互动小说'),
                start: str(source.start) || (sceneList.length > 0 ? str(sceneList[0].id) : ''),
                variables,
                initialVars,
                scenes,
                choices,
            };

            const files = {
                'project.godot': projectFile(story.title, profile),
                'scenes/Game.tscn': sceneFile(story.title),
                'scripts/Game.gd': scriptFile(story, warnings),
                'data/story.json': JSON.stringify(story, null, 2),
                'README.md': readme(story.title, {
                    'project.godot': '', 'scenes/Game.tscn': '', 'scripts/Game.gd': '', 'data/story.json': '', 'assets/README.md': '',
                }),
                'assets/README.md': '# 资产目录\n\n把背景、立绘、语音文件放在这里，路径写进 data/story.json 的 background / figure 字段。\n',
            };
            return { files, story, warnings, sceneCount: Object.keys(scenes).length, choiceCount: choices.length };
        }

        return { exportGodot, gdExpr, gdCondition, gdEffectStatement, choiceCode };
    })();
