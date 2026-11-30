    // ║  模块 26：六形态规格与质量门禁                                     ║
    // ║  FormatSystem — 初始属性 / 质量分级 / 内容审计 / 发布门禁            ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module FormatSystem
     * 六种章节形态（小说 / 富文本 / 互动 / Galgame / 视频 / 游戏）的统一规格层。
     *
     * 设计原则：
     *   1. 初始属性是“起点”，不是锁死的参数；质量档位切换时同步一整套起点。
     *   2. 审计与门禁只用确定性规则，不调模型，结果可解释、可复现、可回归。
     *   3. 旧版章节没有 StoryGraph，这里提供 chaptersToGraph() 做无损投影。
     */

    const FormatSystem = (() => {
        const FORMAT_IDS = ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'];

        const FORMAT_LABELS = {
            text: '文本小说',
            illustrated: '富文本小说',
            interactive: '互动小说',
            galgame: 'Galgame',
            video: '视频',
            game: '游戏',
        };

        const FORMAT_ICONS = {
            text: '📖',
            illustrated: '🖼️',
            interactive: '🎮',
            galgame: '🎭',
            video: '🎬',
            game: '🕹️',
        };

        const QUALITY_LEVELS = ['draft', 'standard', 'high', 'ultra'];

        const QUALITY_LABELS = {
            draft: '草稿',
            standard: '标准',
            high: '高',
            ultra: '极致',
        };

        const GATE_STATUSES = ['ready', 'partial', 'empty'];

        const AUDIT_STATUS_LABELS = {
            ready: '可发布',
            partial: '待补齐',
            empty: '未成型',
        };

        const GRADE_LABELS = {
            A: '可发布',
            B: '可用待打磨',
            C: '骨架初成',
            D: '未成型',
        };

        const DEFAULT_GATE_POLICY = { minScore: 80, allowedStatuses: ['ready'] };

        const FONT_OPTIONS = [
            { value: 'serif', label: '宋体 / 衬线' },
            { value: 'sans', label: '黑体 / 无衬线' },
            { value: 'kai', label: '楷体' },
        ];

        const FPS_OPTIONS = [
            { value: '24', label: '24 fps · 电影' },
            { value: '25', label: '25 fps · PAL' },
            { value: '30', label: '30 fps · 常规' },
            { value: '60', label: '60 fps · 高帧' },
        ];

        const COMMON_DEFAULTS = {
            text: { width: 1600, height: 2400, detail: 60 },
            illustrated: { width: 1920, height: 1080, detail: 80 },
            interactive: { width: 1600, height: 900, detail: 70 },
            galgame: { width: 1920, height: 1080, detail: 85 },
            video: { width: 1920, height: 1080, detail: 85 },
            game: { width: 2560, height: 1440, detail: 90 },
        };

        const FORMAT_PROFILE_SPECS = {
            text: {
                id: 'text',
                name: '文本小说',
                summary: '版心、字体与行距决定阅读密度；导出画布用于 TXT / HTML / PDF。',
                groups: [
                    {
                        title: '排版',
                        fields: [
                            { key: 'fontSize', label: '正文字号', type: 'range', default: 15, min: 10, max: 24, step: 1, unit: 'px' },
                            { key: 'lineHeight', label: '行高', type: 'range', default: 1.95, min: 1.4, max: 2.4, step: 0.05, unit: '×' },
                            { key: 'pageWidth', label: '版心宽度', type: 'range', default: 760, min: 480, max: 960, step: 20, unit: 'px' },
                            { key: 'paragraphIndent', label: '首行缩进', type: 'range', default: 2, min: 0, max: 4, step: 1, unit: '字' },
                            { key: 'fontFamily', label: '正文字体', type: 'select', default: 'serif', options: FONT_OPTIONS },
                            {
                                key: 'align', label: '对齐', type: 'select', default: 'justify',
                                options: [
                                    { value: 'justify', label: '两端对齐' },
                                    { value: 'left', label: '左对齐' },
                                ],
                            },
                            {
                                key: 'typoPreset', label: '排版预设', type: 'select', default: 'web',
                                options: [
                                    { value: 'web', label: '网页阅读' },
                                    { value: 'print', label: '印刷排版' },
                                    { value: 'epub', label: '电子书' },
                                ],
                                hint: '预设决定段距、标题级差、图注位置与页边距',
                            },
                            { key: 'dropCap', label: '首字下沉', type: 'toggle', default: false },
                        ],
                    },
                    {
                        title: '渲染与导出',
                        fields: [
                            {
                                key: 'renderTarget', label: '渲染目标', type: 'select', default: 'html',
                                options: [
                                    { value: 'html', label: '网页 HTML' },
                                    { value: 'pdf', label: '印刷 PDF' },
                                    { value: 'epub', label: '电子书 EPUB' },
                                    { value: 'txt', label: '纯文本 TXT' },
                                ],
                            },
                            {
                                key: 'imagePolicy', label: '图片策略', type: 'select', default: 'remote',
                                options: [
                                    { value: 'remote', label: '远程引用' },
                                    { value: 'inline', label: '内嵌 base64' },
                                    { value: 'omit', label: '不导出图片' },
                                ],
                            },
                            { key: 'hyphenation', label: '中西文混排断行', type: 'toggle', default: true },
                        ],
                    },
                ],
            },
            illustrated: {
                id: 'illustrated',
                name: '富文本小说',
                summary: '图片比例、裁切与图文编排决定富文本的阅读节奏。',
                groups: [
                    {
                        title: '图文编排',
                        fields: [
                            {
                                key: 'imageAspect', label: '插图比例', type: 'select', default: '16 / 9',
                                options: [
                                    { value: '16 / 9', label: '16:9 横图' },
                                    { value: '4 / 3', label: '4:3' },
                                    { value: '3 / 2', label: '3:2' },
                                    { value: '1 / 1', label: '1:1 方图' },
                                ],
                            },
                            {
                                key: 'imageFit', label: '图片裁切', type: 'select', default: 'cover',
                                options: [
                                    { value: 'cover', label: '填满裁切' },
                                    { value: 'contain', label: '完整显示' },
                                ],
                            },
                            {
                                key: 'layout', label: '图文排版', type: 'select', default: 'alternate',
                                options: [
                                    { value: 'alternate', label: '左右交错' },
                                    { value: 'stacked', label: '上图下文' },
                                ],
                            },
                            { key: 'showCaption', label: '显示图注', type: 'toggle', default: true },
                            {
                                key: 'embedImages', label: '导出内嵌插图', type: 'toggle', default: false,
                                hint: '开启后导出 EPUB 会尝试下载图片并打进包里，离线可读；跨域/超时会退回远程引用',
                            },
                            {
                                key: 'figureLayout', label: '图版式', type: 'select', default: 'alternate',
                                options: [
                                    { value: 'alternate', label: '左右交错' },
                                    { value: 'block', label: '上图下文' },
                                    { value: 'full', label: '通栏大图' },
                                ],
                            },
                            {
                                key: 'typoPreset', label: '排版预设', type: 'select', default: 'web',
                                options: [
                                    { value: 'web', label: '网页阅读' },
                                    { value: 'print', label: '印刷排版' },
                                    { value: 'epub', label: '电子书' },
                                ],
                            },
                            {
                                key: 'captionDetail', label: '图注信息', type: 'select', default: 'provider',
                                options: [
                                    { value: 'none', label: '只要标题' },
                                    { value: 'provider', label: '标题 + 模型' },
                                    { value: 'prompt', label: '标题 + 提示词' },
                                ],
                            },
                        ],
                    },
                    {
                        title: '渲染与导出',
                        fields: [
                            {
                                key: 'renderEngine', label: '渲染引擎', type: 'select', default: 'dom',
                                options: [
                                    { value: 'dom', label: 'DOM 流式排版' },
                                    { value: 'canvas', label: 'Canvas 固定版式' },
                                    { value: 'epub', label: 'EPUB 分页引擎' },
                                ],
                            },
                            { key: 'imageQuality', label: '插图输出质量', type: 'range', default: 85, min: 30, max: 100, step: 5, unit: '%' },
                            { key: 'lazyLoad', label: '懒加载图片', type: 'toggle', default: true },
                        ],
                    },
                ],
            },
            interactive: {
                id: 'interactive',
                name: '互动小说',
                summary: '选项布局、变量可见性与回退能力决定可玩性和叙事透明度。',
                groups: [
                    {
                        title: '可玩性',
                        fields: [
                            { key: 'showVariables', label: '显示变量面板', type: 'toggle', default: true },
                            { key: 'showConditions', label: '显示条件文本', type: 'toggle', default: true },
                            { key: 'allowBack', label: '允许回退', type: 'toggle', default: true },
                            {
                                key: 'choiceLayout', label: '选项布局', type: 'select', default: 'stacked',
                                options: [
                                    { value: 'stacked', label: '纵向列表' },
                                    { value: 'grid', label: '双列网格' },
                                ],
                            },
                        ],
                    },
                    {
                        title: '运行时与渲染',
                        fields: [
                            {
                                key: 'runtime', label: '运行时', type: 'select', default: 'inline',
                                options: [
                                    { value: 'inline', label: '酒馆内嵌' },
                                    { value: 'standalone', label: '独立 HTML' },
                                    { value: 'webcomponent', label: 'Web Component' },
                                ],
                            },
                            { key: 'saveSlots', label: '存档位', type: 'range', default: 6, min: 1, max: 20, step: 1, unit: '个' },
                            { key: 'autoSave', label: '自动存盘', type: 'toggle', default: true },
                        ],
                    },
                ],
            },
            galgame: {
                id: 'galgame',
                name: '多媒体小说（Galgame）',
                summary: '舞台分辨率、文字速度、音量与对话框透明度共同决定演出质感。',
                groups: [
                    {
                        title: '演出',
                        fields: [
                            { key: 'textSpeed', label: '打字速度', type: 'range', default: 28, min: 10, max: 80, step: 2, unit: 'ms/字' },
                            { key: 'dialogueOpacity', label: '对话框透明度', type: 'range', default: 0.88, min: 0.5, max: 0.98, step: 0.02, unit: '' },
                            { key: 'bgmVolume', label: 'BGM 音量', type: 'range', default: 0.65, min: 0, max: 1, step: 0.05, unit: '' },
                            { key: 'voiceVolume', label: '语音音量', type: 'range', default: 0.9, min: 0, max: 1, step: 0.05, unit: '' },
                            { key: 'showStanding', label: '显示角色立绘', type: 'toggle', default: true },
                        ],
                    },
                    {
                        title: '渲染与演出',
                        fields: [
                            {
                                key: 'renderMode', label: '舞台渲染', type: 'select', default: 'canvas',
                                options: [
                                    { value: 'canvas', label: 'Canvas 2D' },
                                    { value: 'webgl', label: 'WebGL 着色器' },
                                    { value: 'css3d', label: 'CSS 3D 分层' },
                                ],
                            },
                            {
                                key: 'transition', label: '默认转场', type: 'select', default: 'fade',
                                options: [
                                    { value: 'fade', label: '淡入淡出' },
                                    { value: 'slide', label: '推拉' },
                                    { value: 'wipe', label: '擦除' },
                                ],
                            },
                            { key: 'resolutionScale', label: '渲染倍率', type: 'range', default: 1, min: 0.5, max: 2, step: 0.25, unit: '×' },
                            { key: 'fullscreen', label: '默认全屏', type: 'toggle', default: false },
                        ],
                    },
                ],
            },
            video: {
                id: 'video',
                name: '视频',
                summary: '帧率、单镜时长、字幕样式和画幅决定分镜预演与最终成片规格。',
                groups: [
                    {
                        title: '镜头与字幕',
                        fields: [
                            { key: 'fps', label: '帧率', type: 'select', default: '30', options: FPS_OPTIONS },
                            { key: 'secondsPerShot', label: '单镜时长', type: 'range', default: 8, min: 3, max: 20, step: 1, unit: 's' },
                            { key: 'subtitleSize', label: '字幕字号', type: 'range', default: 18, min: 10, max: 28, step: 1, unit: 'px' },
                            { key: 'subtitleMaxChars', label: '单条字幕上限', type: 'range', default: 36, min: 20, max: 60, step: 2, unit: '字' },
                            { key: 'burnSubtitles', label: '烧录字幕', type: 'toggle', default: true },
                            { key: 'letterbox', label: '电影黑边', type: 'toggle', default: false },
                            {
                                key: 'codec', label: '编码器', type: 'select', default: 'auto',
                                options: [
                                    { value: 'auto', label: '跟随画质（超清走 HEVC）' },
                                    { value: 'h264', label: 'H.264 兼容优先' },
                                    { value: 'hevc', label: 'HEVC 体积优先' },
                                ],
                            },
                            { key: 'hdr10', label: 'HDR10 输出', type: 'toggle', default: false },
                        ],
                    },
                    {
                        title: '渲染与合成',
                        fields: [
                            {
                                key: 'renderer', label: '合成器', type: 'select', default: 'ffmpeg',
                                options: [
                                    { value: 'ffmpeg', label: 'FFmpeg 本地' },
                                    { value: 'webcodecs', label: 'WebCodecs 浏览器' },
                                    { value: 'server', label: '云端渲染服务' },
                                ],
                            },
                            {
                                key: 'encodingPreset', label: '编码预设', type: 'select', default: 'balanced',
                                options: [
                                    { value: 'fast', label: '速度优先' },
                                    { value: 'balanced', label: '均衡' },
                                    { value: 'quality', label: '质量优先' },
                                ],
                            },
                            { key: 'motionStrength', label: '镜头运动强度', type: 'range', default: 50, min: 0, max: 100, step: 5, unit: '%' },
                            {
                                key: 'audioMix', label: '混音', type: 'select', default: 'stereo',
                                options: [
                                    { value: 'mono', label: '单声道' },
                                    { value: 'stereo', label: '立体声' },
                                    { value: '5.1', label: '5.1 环绕' },
                                ],
                            },
                        ],
                    },
                ],
            },
            game: {
                id: 'game',
                name: '游戏',
                summary: 'Godot 目标平台、交互类型与 vertical slice 规格；AAA 资产管线长期接 Blender。',
                groups: [
                    {
                        title: '游戏规格',
                        fields: [
                            {
                                key: 'target', label: '目标平台', type: 'select', default: 'pc',
                                options: [
                                    { value: 'pc', label: 'PC / 主机' },
                                    { value: 'mobile', label: '移动端' },
                                    { value: 'web', label: 'Web' },
                                ],
                            },
                            {
                                key: 'interaction', label: '交互类型', type: 'select', default: 'explore',
                                options: [
                                    { value: 'dialog', label: '对话驱动' },
                                    { value: 'explore', label: '叙事探索' },
                                    { value: 'action', label: '动作叙事' },
                                ],
                            },
                            {
                                key: 'artStyle', label: '美术风格', type: 'select', default: 'stylized-realism',
                                options: [
                                    { value: 'stylized-realism', label: '写实二次元' },
                                    { value: 'anime', label: '动画风' },
                                    { value: 'cinematic', label: '电影写实' },
                                ],
                            },
                            { key: 'verticalSliceMinutes', label: 'Vertical slice', type: 'range', default: 15, min: 5, max: 60, step: 5, unit: '分钟' },
                        ],
                    },
                    {
                        title: '引擎与渲染',
                        fields: [
                            {
                                key: 'engine', label: '目标引擎', type: 'select', default: 'godot',
                                options: [
                                    { value: 'godot', label: 'Godot 4' },
                                    { value: 'unity', label: 'Unity' },
                                    { value: 'web', label: 'Web / Canvas' },
                                ],
                            },
                            {
                                key: 'shader', label: '着色方案', type: 'select', default: 'standard',
                                options: [
                                    { value: 'standard', label: '标准 PBR' },
                                    { value: 'toon', label: '卡通渲染' },
                                    { value: 'custom', label: '自定义 Shader' },
                                ],
                            },
                            { key: 'targetFps', label: '目标帧率', type: 'range', default: 60, min: 30, max: 120, step: 30, unit: 'fps' },
                            { key: 'physics', label: '启用物理', type: 'toggle', default: false },
                        ],
                    },
                ],
            },
        };

        // 所有形态共享一组“生成参数”开关：默认关闭，开启后才覆盖媒体 API 的实际参数。
        const GENERATION_FIELDS = [
            {
                key: 'applyToGeneration', label: '应用到生成参数', type: 'toggle', default: false,
                hint: '开启后，本形态的分辨率/步数/CFG 等会覆盖图像与视频 API 参数；关闭则完全沿用旧版配置',
            },
            { key: 'genSteps', label: '采样步数', type: 'range', default: 28, min: 8, max: 60, step: 1 },
            { key: 'genCfg', label: '提示词引导 CFG', type: 'range', default: 7, min: 1, max: 20, step: 0.5 },
            {
                key: 'denoisingStrength', label: '图生图重绘幅度', type: 'range', default: 0.55, min: 0, max: 1, step: 0.05,
                hint: '仅在图生图 / 变体生成时使用；值越大越偏离原图',
            },
            { key: 'imageQuality', label: '输出质量', type: 'range', default: 85, min: 30, max: 100, step: 5, unit: '%' },
            { key: 'resolutionScale', label: '渲染倍率', type: 'range', default: 1, min: 0.5, max: 2, step: 0.25, unit: '×' },
            {
                key: 'encodingPreset', label: '编码预设', type: 'select', default: 'balanced',
                options: [
                    { value: 'fast', label: '速度优先' },
                    { value: 'balanced', label: '均衡' },
                    { value: 'quality', label: '质量优先' },
                ],
            },
            {
                key: 'genSampler', label: '采样器', type: 'select', default: 'auto',
                options: [
                    { value: 'auto', label: '跟随 API 配置' },
                    { value: 'DPM++ 2M Karras', label: 'DPM++ 2M Karras' },
                    { value: 'Euler a', label: 'Euler a' },
                    { value: 'DDIM', label: 'DDIM' },
                ],
            },
            {
                key: 'genStylePrompt', label: '风格约束', type: 'select', default: 'none',
                options: [
                    { value: 'none', label: '不追加' },
                    { value: 'detail', label: '细节强化' },
                    { value: 'cinematic', label: '电影感' },
                    { value: 'anime', label: '二次元' },
                ],
            },
        ];
        for (const formatId of FORMAT_IDS) {
            // 有些形态本来就有 imageQuality / resolutionScale / encodingPreset，
            // 这里只补缺失的字段，避免同一 profile 出现重复控件。
            const existing = new Set();
            for (const group of FORMAT_PROFILE_SPECS[formatId].groups) {
                for (const field of group.fields) existing.add(field.key);
            }
            const fields = GENERATION_FIELDS.filter(field => !existing.has(field.key));
            if (fields.length > 0) FORMAT_PROFILE_SPECS[formatId].groups.push({ title: '生成参数', fields });
        }

        const BODY_BASE = {
            text: 180, illustrated: 200, interactive: 260,
            galgame: 240, video: 280, game: 320,
        };

        const QUALITY_MULTIPLIER = { draft: 0.65, standard: 1, high: 1.45, ultra: 2 };
        const QUALITY_COVERAGE = { draft: 0.5, standard: 0.75, high: 0.9, ultra: 1 };
        const QUALITY_SHOTS = { draft: 2, standard: 3, high: 4, ultra: 6 };
        const QUALITY_GATE_MIN = { draft: 60, standard: 80, high: 88, ultra: 92 };

        const QUALITY_DIMENSIONS = {
            text: {
                draft: { width: 1200, height: 1800 },
                standard: { width: 1600, height: 2400 },
                high: { width: 2000, height: 3000 },
                ultra: { width: 2400, height: 3600 },
            },
            illustrated: {
                draft: { width: 1280, height: 720 },
                standard: { width: 1920, height: 1080 },
                high: { width: 2560, height: 1440 },
                ultra: { width: 3840, height: 2160 },
            },
            interactive: {
                draft: { width: 1280, height: 720 },
                standard: { width: 1600, height: 900 },
                high: { width: 1920, height: 1080 },
                ultra: { width: 2560, height: 1440 },
            },
            galgame: {
                draft: { width: 1280, height: 720 },
                standard: { width: 1920, height: 1080 },
                high: { width: 2560, height: 1440 },
                ultra: { width: 3840, height: 2160 },
            },
            video: {
                draft: { width: 1280, height: 720 },
                standard: { width: 1920, height: 1080 },
                high: { width: 2560, height: 1440 },
                ultra: { width: 3840, height: 2160 },
            },
            game: {
                draft: { width: 1920, height: 1080 },
                standard: { width: 2560, height: 1440 },
                high: { width: 3200, height: 1800 },
                ultra: { width: 3840, height: 2160 },
            },
        };

        const PROFILE_STORAGE_KEY = 'novel_creator_format_profiles_v1';

        // ==================== 基础工具 ====================

        function clampNumber(value, fallback, min, max, step) {
            const number = typeof value === 'number' && Number.isFinite(value) ? value : Number(value);
            if (!Number.isFinite(number)) return fallback;
            const bounded = Math.min(max, Math.max(min, number));
            if (!step) return bounded;
            return Number((Math.round(bounded / step) * step).toFixed(4));
        }

        function recordOf(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
        }

        function defaultFormatGatePolicy() {
            return { minScore: DEFAULT_GATE_POLICY.minScore, allowedStatuses: [...DEFAULT_GATE_POLICY.allowedStatuses] };
        }

        function defaultFormatProfile(format) {
            const spec = FORMAT_PROFILE_SPECS[format];
            const common = COMMON_DEFAULTS[format];
            const values = {};
            for (const group of spec.groups) {
                for (const field of group.fields) values[field.key] = field.default;
            }
            return {
                quality: 'standard',
                detail: common.detail,
                width: common.width,
                height: common.height,
                gate: defaultFormatGatePolicy(),
                values,
            };
        }

        function defaultFormatProfiles() {
            const profiles = {};
            for (const id of FORMAT_IDS) profiles[id] = defaultFormatProfile(id);
            return profiles;
        }

        function normalizeField(field, raw) {
            if (field.type === 'toggle') return typeof raw === 'boolean' ? raw : field.default;
            if (field.type === 'select') {
                const allowed = (field.options || []).map((option) => option.value);
                return typeof raw === 'string' && allowed.includes(raw) ? raw : field.default;
            }
            return clampNumber(raw, Number(field.default), field.min === undefined ? 0 : field.min, field.max === undefined ? 100 : field.max, field.step);
        }

        function normalizeFormatGatePolicy(value, fallback) {
            const base = fallback || defaultFormatGatePolicy();
            const source = recordOf(value);
            if (!source) return { minScore: base.minScore, allowedStatuses: [...base.allowedStatuses] };
            const minScore = clampNumber(source.minScore, base.minScore, 0, 100, 1);
            const rawStatuses = Array.isArray(source.allowedStatuses) ? source.allowedStatuses : base.allowedStatuses;
            const statuses = rawStatuses.filter((status) => typeof status === 'string' && GATE_STATUSES.includes(status));
            return {
                minScore,
                allowedStatuses: statuses.length > 0 ? [...new Set(statuses)] : ['ready'],
            };
        }

        function normalizeFormatProfile(format, value) {
            const base = defaultFormatProfile(format);
            const source = recordOf(value);
            if (!source) return base;
            const quality = QUALITY_LEVELS.includes(source.quality) ? source.quality : base.quality;
            const detail = clampNumber(source.detail, base.detail, 0, 100, 1);
            const width = clampNumber(source.width, base.width, 320, 7680, 1);
            const height = clampNumber(source.height, base.height, 240, 4320, 1);
            const rawValues = recordOf(source.values) || {};
            const values = {};
            for (const group of FORMAT_PROFILE_SPECS[format].groups) {
                for (const field of group.fields) values[field.key] = normalizeField(field, rawValues[field.key]);
            }
            return {
                quality,
                detail,
                width,
                height,
                gate: normalizeFormatGatePolicy(source.gate, base.gate),
                values,
            };
        }

        function normalizeFormatProfiles(value) {
            const source = recordOf(value) || {};
            const profiles = {};
            for (const id of FORMAT_IDS) profiles[id] = normalizeFormatProfile(id, source[id]);
            return profiles;
        }

        function profileNumber(profile, key, fallback) {
            const value = profile && profile.values ? profile.values[key] : undefined;
            return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        }

        function profileText(profile, key, fallback) {
            const value = profile && profile.values ? profile.values[key] : undefined;
            return typeof value === 'string' ? value : fallback;
        }

        function profileBool(profile, key, fallback) {
            const value = profile && profile.values ? profile.values[key] : undefined;
            return typeof value === 'boolean' ? value : fallback;
        }

        /**
         * 把六形态规格转成可注入 Agent 提示词的约束块。
         * 这是“初始属性 → 实际生成”的桥：没有它，设置只是面板里的数字。
         */
        function formatPrompt(profile, format, options) {
            const prof = normalizeFormatProfile(format || 'text', profile);
            const opts = options || {};
            const spec = FORMAT_PROFILE_SPECS[format] || FORMAT_PROFILE_SPECS.text;
            const target = formatQualityTarget(format || 'text', prof.quality);
            const lines = [
                `【${FORMAT_LABELS[format] || format}创作规格】`,
                `质量档位：${QUALITY_LABELS[prof.quality]}（目标 ${target.bodyChars} 字 / 精细度 ${prof.detail}）`,
                `画布规格：${prof.width}×${prof.height}`,
            ];
            if (prof.detail >= 80) lines.push('细节优先：保留环境、动作与心理的连续描写。');
            if (prof.detail <= 40) lines.push('节奏优先：少铺陈，直接推进事件与对白。');
            for (const group of spec.groups) {
                const parts = [];
                for (const field of group.fields) {
                    const value = prof.values[field.key];
                    if (field.type === 'toggle') {
                        parts.push(`${field.label}${value ? '：开启' : '：关闭'}`);
                    } else if (field.type === 'select') {
                        const option = (field.options || []).find(item => String(item.value) === String(value));
                        parts.push(`${field.label}：${option ? option.label : value}`);
                    } else {
                        parts.push(`${field.label}：${value}${field.unit || ''}`);
                    }
                }
                lines.push(`[${group.title}] ${parts.join('；')}`);
            }
            lines.push(`发布门禁：综合分 ≥ ${prof.gate.minScore}，状态 ${prof.gate.allowedStatuses.join(' / ')}`);
            if (opts.note) lines.push(`补充约束：${String(opts.note)}`);
            const text = lines.join('\n');
            const rawMax = opts.maxChars === undefined ? 2000 : Number(opts.maxChars);
            const maxChars = Math.max(20, Number.isFinite(rawMax) ? rawMax : 2000);
            return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
        }

        function describeProfile(profile) {
            return `${QUALITY_LABELS[profile.quality]} · 精细 ${profile.detail} · ${profile.width}×${profile.height} · 门禁 ≥ ${profile.gate.minScore}`;
        }

        function formatQualityTarget(format, quality) {
            const dimensions = QUALITY_DIMENSIONS[format][quality];
            const baseDetail = COMMON_DEFAULTS[format].detail;
            return {
                bodyChars: Math.round(BODY_BASE[format] * QUALITY_MULTIPLIER[quality]),
                mediaCoverage: QUALITY_COVERAGE[quality],
                shots: QUALITY_SHOTS[quality],
                detail: quality === 'draft'
                    ? Math.max(20, baseDetail - 30)
                    : quality === 'standard'
                        ? baseDetail
                        : quality === 'high'
                            ? Math.min(100, baseDetail + 8)
                            : 100,
                width: dimensions.width,
                height: dimensions.height,
            };
        }

        function applyQualityPreset(format, profile, quality) {
            const target = formatQualityTarget(format, quality);
            const values = Object.assign({}, profile.values);
            if (format === 'text') {
                values.fontSize = quality === 'draft' ? 13 : quality === 'standard' ? 15 : quality === 'high' ? 16 : 18;
                values.lineHeight = quality === 'draft' ? 1.8 : quality === 'standard' ? 1.95 : quality === 'high' ? 2.1 : 2.25;
                values.pageWidth = quality === 'draft' ? 680 : quality === 'standard' ? 760 : quality === 'high' ? 820 : 880;
            } else if (format === 'illustrated') {
                values.captionDetail = quality === 'draft' || quality === 'standard' ? 'provider' : 'prompt';
                values.showCaption = true;
            } else if (format === 'interactive') {
                values.showConditions = quality !== 'draft';
                values.choiceLayout = quality === 'high' || quality === 'ultra' ? 'grid' : 'stacked';
            } else if (format === 'galgame') {
                values.textSpeed = quality === 'draft' ? 34 : quality === 'standard' ? 28 : quality === 'high' ? 24 : 20;
                values.dialogueOpacity = quality === 'draft' ? 0.8 : quality === 'standard' ? 0.88 : quality === 'high' ? 0.92 : 0.95;
                values.showStanding = true;
            } else if (format === 'video') {
                values.fps = quality === 'draft' ? '24' : quality === 'standard' ? '30' : '60';
                values.secondsPerShot = quality === 'draft' ? 12 : quality === 'standard' ? 8 : quality === 'high' ? 6 : 5;
                values.subtitleSize = quality === 'draft' ? 16 : quality === 'standard' ? 18 : quality === 'high' ? 20 : 22;
                values.burnSubtitles = quality !== 'draft';
                values.codec = 'auto';
                values.hdr10 = quality === 'ultra';
            } else if (format === 'game') {
                values.verticalSliceMinutes = quality === 'draft' ? 10 : quality === 'standard' ? 15 : quality === 'high' ? 20 : 30;
                values.targetFps = quality === 'ultra' ? 120 : quality === 'draft' ? 30 : 60;
                values.shader = quality === 'high' || quality === 'ultra' ? 'standard' : 'toon';
            }

            // 渲染类初始属性统一随画质档位调整
            values.imageQuality = quality === 'draft' ? 60 : quality === 'standard' ? 85 : quality === 'high' ? 92 : 100;
            values.resolutionScale = quality === 'draft' ? 0.75 : quality === 'standard' ? 1 : quality === 'high' ? 1.25 : 1.5;
            values.encodingPreset = quality === 'draft' ? 'fast' : quality === 'ultra' ? 'quality' : 'balanced';
            return {
                quality,
                detail: target.detail,
                width: target.width,
                height: target.height,
                gate: { minScore: QUALITY_GATE_MIN[quality], allowedStatuses: [...profile.gate.allowedStatuses] },
                values,
            };
        }

        // ==================== 文本度量 ====================

        const PLACEHOLDER_PATTERN = /(?:TODO|TBD|待补|待完善|未完成|占位|本场景还没有正文|placeholder)/i;
        const SENTENCE_BREAK = /[。！？!?…]+|\n+/;
        const DIALOGUE_PATTERN = /“([^”]*)”|「([^」]*)」|"([^"]*)"/g;
        const NORMALIZE_PATTERN = /[\s，,、；;：:。！？!?…“”「」"'（）()【】\[\]]/g;

        function textLength(value) {
            return String(value || '').replace(/\s/g, '').length;
        }

        function ratio(part, total) {
            return total > 0 ? Math.min(1, part / total) : 0;
        }

        function round(value, digits) {
            const factor = Math.pow(10, digits === undefined ? 2 : digits);
            return Math.round(value * factor) / factor;
        }

        function containsPlaceholder(text) {
            return PLACEHOLDER_PATTERN.test(String(text || ''));
        }

        function dialogueChars(text) {
            let total = 0;
            const matches = String(text || '').matchAll(DIALOGUE_PATTERN);
            for (const match of matches) {
                const body = match[1] || match[2] || match[3] || '';
                total += textLength(body);
            }
            return total;
        }

        function analyzeProse(text) {
            const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            const chars = textLength(normalized);
            const paragraphs = normalized.split(/\n+/).map((part) => part.trim()).filter(Boolean).length;
            const rawSentences = normalized.split(SENTENCE_BREAK).map((part) => part.trim()).filter(Boolean);
            const sentences = rawSentences.length > 0 ? rawSentences.length : (chars > 0 ? 1 : 0);
            const sentenceLengths = rawSentences.map(textLength).filter((length) => length > 0);
            const sum = sentenceLengths.reduce((total, length) => total + length, 0);
            const avgSentenceChars = sentences > 0 ? round(sum / sentences, 1) : 0;
            const maxSentenceChars = sentenceLengths.length > 0 ? Math.max.apply(null, sentenceLengths) : 0;
            const longSentenceRatio = ratio(sentenceLengths.filter((length) => length > 45).length, sentences);

            const normalizedSentences = rawSentences
                .map((sentence) => sentence.replace(NORMALIZE_PATTERN, ''))
                .filter((sentence) => sentence.length >= 4);
            const seen = new Map();
            for (const sentence of normalizedSentences) seen.set(sentence, (seen.get(sentence) || 0) + 1);
            let duplicateCount = 0;
            for (const count of seen.values()) duplicateCount += Math.max(0, count - 1);
            const duplicateSentenceRatio = ratio(duplicateCount, normalizedSentences.length);

            return {
                chars,
                sentences,
                paragraphs,
                avgSentenceChars,
                maxSentenceChars,
                longSentenceRatio: round(longSentenceRatio, 2),
                duplicateSentenceRatio: round(duplicateSentenceRatio, 2),
                dialogueRatio: round(ratio(dialogueChars(normalized), chars), 2),
                placeholder: containsPlaceholder(normalized),
            };
        }

        // ==================== 章节 → 故事图 ====================

        function mediaOfChapter(chapter) {
            const list = [];
            const raw = Array.isArray(chapter.media) ? chapter.media
                : Array.isArray(chapter.assets) ? chapter.assets
                    : Array.isArray(chapter.images) ? chapter.images
                        : [];
            for (const item of raw) {
                if (!item || typeof item !== 'object') continue;
                const kind = item.kind || item.type || (item.audio ? 'audio' : item.video ? 'video' : 'image');
                list.push({
                    id: String(item.id || `${kind}-${list.length}`),
                    kind,
                    role: item.role || item.purpose || '',
                    prompt: item.prompt || '',
                    model: item.model || '',
                    metadata: item.metadata || {},
                });
            }
            return list;
        }

        /**
         * 把旧版线性/分支章节投影成审计需要的 StoryGraph。
         * options: { title, entrySceneId, variables, treatParentAsChoice }
         */
        function chaptersToGraph(chapters, options) {
            const opts = options || {};
            const list = Array.isArray(chapters) ? chapters : [];
            const scenes = list.map((chapter, index) => ({
                id: `ch${chapter.num !== undefined ? chapter.num : index + 1}`,
                title: chapter.title || `第${chapter.num !== undefined ? chapter.num : index + 1}章`,
                content: chapter.content || '',
                layout: chapter.layout || '',
                media: mediaOfChapter(chapter),
            }));
            const idOf = (num) => `ch${num}`;
            const edges = [];
            for (const chapter of list) {
                if (chapter.parent === null || chapter.parent === undefined || chapter.parent === '') continue;
                const from = idOf(chapter.parent);
                const to = idOf(chapter.num);
                if (!scenes.some((scene) => scene.id === from) || !scenes.some((scene) => scene.id === to)) continue;
                edges.push({
                    id: `e-${from}-${to}`,
                    from,
                    to,
                    kind: chapter.interactionResult ? 'choice' : (opts.treatParentAsChoice ? 'choice' : 'next'),
                    label: chapter.interactionResult || '',
                    condition: '',
                    effects: [],
                });
            }
            return {
                id: opts.id || 'legacy-chapters',
                title: opts.title || '旧版章节投影',
                entrySceneId: opts.entrySceneId || (scenes[0] ? scenes[0].id : null),
                scenes,
                edges,
                variables: Array.isArray(opts.variables) ? opts.variables : [],
            };
        }

        function reachableSceneIds(graph) {
            const reachable = new Set();
            const scenes = graph.scenes || [];
            const edges = graph.edges || [];
            if (scenes.length === 0) return reachable;
            const entry = graph.entrySceneId || scenes[0].id;
            const queue = [entry];
            while (queue.length > 0) {
                const id = queue.shift();
                if (reachable.has(id)) continue;
                reachable.add(id);
                for (const edge of edges) {
                    if (edge.from === id && !reachable.has(edge.to)) queue.push(edge.to);
                }
            }
            return reachable;
        }

        function validateGraph(graph) {
            const issues = [];
            const scenes = graph.scenes || [];
            const edges = graph.edges || [];
            const ids = new Set();
            for (const scene of scenes) {
                if (ids.has(scene.id)) {
                    issues.push({ code: 'SCENE_DUPLICATE', severity: 'error', message: `场景 id 重复: ${scene.id}` });
                }
                ids.add(scene.id);
            }
            for (const edge of edges) {
                if (!ids.has(edge.from) || !ids.has(edge.to)) {
                    issues.push({ code: 'EDGE_DANGLING', severity: 'error', message: `连线 ${edge.from} → ${edge.to} 指向不存在的场景` });
                }
            }
            const reachable = reachableSceneIds(graph);
            for (const scene of scenes) {
                if (!reachable.has(scene.id)) {
                    issues.push({ code: 'SCENE_UNREACHABLE', severity: 'error', message: `场景 ${scene.id} 从入口不可达` });
                }
            }
            return issues;
        }

        function mainlineScenes(graph) {
            const scenes = graph.scenes || [];
            const edges = graph.edges || [];
            const byId = new Map(scenes.map((scene) => [scene.id, scene]));
            const outgoing = new Map();
            for (const edge of edges) {
                if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
                outgoing.get(edge.from).push(edge);
            }
            const chain = [];
            const seen = new Set();
            let current = graph.entrySceneId || (scenes[0] ? scenes[0].id : null);
            while (current && !seen.has(current) && byId.has(current)) {
                chain.push(byId.get(current));
                seen.add(current);
                const next = (outgoing.get(current) || []).find((edge) => edge.kind !== 'choice') || (outgoing.get(current) || [])[0];
                current = next ? next.to : null;
            }
            return chain;
        }

        function endingScenes(graph) {
            const edges = graph.edges || [];
            return (graph.scenes || []).filter((scene) => !edges.some((edge) => edge.from === scene.id));
        }

        function unusedVariables(graph) {
            const declared = (graph.variables || []).map((variable) => variable.id || variable.name || String(variable));
            if (declared.length === 0) return [];
            const used = new Set();
            for (const edge of graph.edges || []) {
                for (const effect of edge.effects || []) used.add(effect.variable);
                const condition = edge.condition || '';
                for (const id of declared) {
                    if (new RegExp(`(^|[^\\w])${id}([^\\w]|$)`).test(condition)) used.add(id);
                }
            }
            return declared.filter((id) => !used.has(id));
        }

        // ==================== 内容质量 ====================

        function clampScore(value) {
            return Math.max(0, Math.min(100, Math.round(value)));
        }

        function upTo(value, target) {
            if (target <= 0) return 100;
            return clampScore((value / target) * 100);
        }

        function ideal(value, min, max, falloff) {
            if (value >= min && value <= max) return 100;
            const distance = value < min ? min - value : value - max;
            return clampScore(100 - (distance / Math.max(0.0001, falloff)) * 100);
        }

        function percent(value) {
            return `${Math.round(value * 100)}%`;
        }

        function charCount(text) {
            return String(text || '').replace(/\s/g, '').length;
        }

        function assetsOf(scene, chapterMedia) {
            return [...(scene.media || []), ...(chapterMedia || [])];
        }

        function roleOf(asset) {
            return String(asset.role || '');
        }

        function hasImage(scene, chapterMedia, roles) {
            return assetsOf(scene, chapterMedia).some((asset) => asset.kind === 'image' && roles.includes(roleOf(asset)));
        }

        function hasKind(scene, chapterMedia, kind) {
            return assetsOf(scene, chapterMedia).some((asset) => asset.kind === kind);
        }

        function gradeOf(score) {
            if (score >= 85) return 'A';
            if (score >= 70) return 'B';
            if (score >= 55) return 'C';
            return 'D';
        }

        function average(dimensions) {
            if (dimensions.length === 0) return 0;
            return clampScore(dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length);
        }

        function finding(code, severity, message, hint) {
            return hint ? { code, severity, message, hint } : { code, severity, message };
        }

        function analyzeFormatQuality(graph, chapterMedia, profiles) {
            const media = chapterMedia || [];
            const prof = profiles || defaultFormatProfiles();
            const scenes = graph.scenes || [];
            const edges = graph.edges || [];
            const sceneCount = scenes.length;
            const allMedia = [...media, ...scenes.reduce((list, scene) => list.concat(scene.media || []), [])];
            const totalChars = scenes.reduce((sum, scene) => sum + charCount(scene.content), 0);
            const prose = analyzeProse(scenes.map((scene) => scene.content || '').join('\n'));
            const choices = edges.filter((edge) => edge.kind === 'choice');
            const endings = endingScenes(graph);
            const reachable = reachableSceneIds(graph);
            const unreachable = scenes.filter((scene) => !reachable.has(scene.id));
            const structureErrors = validateGraph(graph).filter((issue) => issue.severity === 'error').length;
            const unused = unusedVariables(graph);
            const declaredVariables = (graph.variables || []).length;
            const choiceOverload = choices.length === 0 ? 0 : Math.max.apply(null, Array.from(choices.reduce((map, edge) => {
                map.set(edge.from, (map.get(edge.from) || 0) + 1);
                return map;
            }, new Map()).values()));
            const secondsPerShot = profileNumber(prof.video, 'secondsPerShot', 8);
            const subtitleMaxChars = profileNumber(prof.video, 'subtitleMaxChars', 36);
            const durationSeconds = Math.max(1, sceneCount * secondsPerShot);
            const charsPerSecond = totalChars / durationSeconds;

            const make = (format, dimensions, findings) => {
                const score = average(dimensions);
                return {
                    format,
                    name: FORMAT_LABELS[format],
                    quality: prof[format].quality,
                    score,
                    grade: gradeOf(score),
                    dimensions,
                    findings,
                };
            };

            const textTarget = formatQualityTarget('text', prof.text.quality);
            const textDimensions = [
                { id: 'volume', label: '篇幅', score: upTo(totalChars, textTarget.bodyChars), detail: `${totalChars} / ${textTarget.bodyChars} 字` },
                { id: 'rhythm', label: '节奏', score: ideal(prose.avgSentenceChars, 16, 42, 26), detail: `${prose.avgSentenceChars} 字/句 · 超长句 ${percent(prose.longSentenceRatio)}` },
                { id: 'dialogue', label: '对白比', score: ideal(prose.dialogueRatio, 0.12, 0.45, 0.25), detail: percent(prose.dialogueRatio) },
                { id: 'variation', label: '句子活性', score: clampScore(100 - prose.duplicateSentenceRatio * 320), detail: `重复 ${percent(prose.duplicateSentenceRatio)}` },
            ];
            const textFindings = [];
            if (totalChars === 0) textFindings.push(finding('text.empty', 'error', '整章没有正文'));
            if (prose.avgSentenceChars > 55) textFindings.push(finding('text.long-sentence', 'warn', '平均句长偏长，读起来会喘不过气', '把 45 字以上的句子拆成两句'));
            if (prose.dialogueRatio === 0 && totalChars > 200) textFindings.push(finding('text.no-dialogue', 'info', '通篇没有对白', '至少给一个场景加入人物对话，读者才有“在场感”'));
            if (prose.duplicateSentenceRatio > 0.1) textFindings.push(finding('text.repeat', 'warn', '存在成句重复', '检查是否是模板化句式复用'));

            const illustratedTarget = formatQualityTarget('illustrated', prof.illustrated.quality);
            const illustratedScenes = scenes.filter((scene) => hasImage(scene, media, ['illustration', 'cg'])).length;
            const layoutScenes = scenes.filter((scene) => Boolean(scene.layout)).length;
            const captionedScenes = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'image' && Boolean(asset.prompt || (asset.metadata && asset.metadata.alt)))).length;
            const illustratedDimensions = [
                { id: 'figures', label: '插图覆盖', score: upTo(ratio(illustratedScenes, sceneCount), illustratedTarget.mediaCoverage), detail: `${illustratedScenes}/${sceneCount} 场景有图` },
                { id: 'layout', label: '版式提示', score: upTo(ratio(layoutScenes, sceneCount), 0.8), detail: `${layoutScenes}/${sceneCount} 场景指定版式` },
                { id: 'caption', label: '图注线索', score: upTo(ratio(captionedScenes, sceneCount), 0.6), detail: `${captionedScenes}/${sceneCount} 张图有提示词/替代文本` },
                { id: 'rhythm', label: '文字节奏', score: clampScore((ideal(prose.avgSentenceChars, 16, 42, 26) + clampScore(100 - prose.duplicateSentenceRatio * 320)) / 2), detail: `${prose.avgSentenceChars} 字/句 · 重复 ${percent(prose.duplicateSentenceRatio)}` },
            ];
            const illustratedFindings = [];
            if (illustratedScenes === 0) illustratedFindings.push(finding('illustrated.no-figure', 'error', '没有任何插图', '至少给开场与高潮各配一张图'));
            if (layoutScenes === 0) illustratedFindings.push(finding('illustrated.no-layout', 'info', '没有指定版式，渲染只能走默认单栏', '给关键场景标 image-top / image-full / split'));
            if (captionedScenes === 0 && illustratedScenes > 0) illustratedFindings.push(finding('illustrated.no-caption', 'warn', '插图没有提示词或替代文本', '补 prompt 才能重绘，也才有无障碍文本'));

            const density = ratio(choices.length, sceneCount);
            const interactiveDimensions = [
                { id: 'structure', label: '结构健康', score: clampScore(100 - structureErrors * 25), detail: structureErrors === 0 ? '无断边/重复' : `${structureErrors} 个结构错误` },
                { id: 'density', label: '分支密度', score: ideal(density, 0.3, 1.2, 0.5), detail: `${choices.length} 选择 / ${sceneCount} 场景` },
                { id: 'reachability', label: '可达性', score: upTo(ratio(reachable.size, sceneCount), 1), detail: `${reachable.size}/${sceneCount} 场景可达` },
                { id: 'variables', label: '变量参与', score: declaredVariables === 0 ? 55 : clampScore(100 - ratio(unused.length, declaredVariables) * 100), detail: declaredVariables === 0 ? '未声明变量' : `${declaredVariables - unused.length}/${declaredVariables} 个变量被使用` },
                { id: 'endings', label: '结局铺开', score: upTo(endings.length, 2), detail: `${endings.length} 个结局场景` },
            ];
            const interactiveFindings = [];
            if (choices.length === 0) interactiveFindings.push(finding('interactive.no-choice', 'error', '没有任何选择边，互动不成立'));
            if (unreachable.length > 0) interactiveFindings.push(finding('interactive.unreachable', 'error', `${unreachable.length} 个场景从入口走不到`, unreachable.slice(0, 3).map((scene) => scene.title || scene.id).join('、')));
            if (choiceOverload > 5) interactiveFindings.push(finding('interactive.overload', 'warn', `单个场景最多 ${choiceOverload} 个选项`, '超过 5 个会让读者选择疲劳，考虑分组或条件解锁'));
            if (unused.length > 0) interactiveFindings.push(finding('interactive.unused-vars', 'info', `${unused.length} 个变量声明后没被使用`, unused.join('、')));

            const galgameTarget = formatQualityTarget('galgame', prof.galgame.quality);
            const backgroundScenes = scenes.filter((scene) => hasImage(scene, media, ['background', 'illustration'])).length;
            const standingScenes = scenes.filter((scene) => hasImage(scene, media, ['standing'])).length;
            const voiceCount = allMedia.filter((asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(roleOf(asset))).length;
            const cgCount = allMedia.filter((asset) => asset.kind === 'image' && ['cg', 'special'].includes(roleOf(asset))).length;
            const galgameDimensions = [
                { id: 'dialogue', label: '对白密度', score: ideal(prose.dialogueRatio, 0.3, 0.75, 0.35), detail: percent(prose.dialogueRatio) },
                { id: 'line', label: '单句长度', score: ideal(prose.avgSentenceChars, 8, 26, 18), detail: `${prose.avgSentenceChars} 字/句` },
                { id: 'background', label: '背景覆盖', score: upTo(ratio(backgroundScenes, sceneCount), galgameTarget.mediaCoverage), detail: `${backgroundScenes}/${sceneCount}` },
                { id: 'standing', label: '立绘覆盖', score: upTo(ratio(standingScenes, sceneCount), 0.5), detail: `${standingScenes}/${sceneCount}` },
                { id: 'voice', label: '语音覆盖', score: upTo(ratio(voiceCount, Math.max(1, Math.ceil(sceneCount * 0.5))), 1), detail: `${voiceCount} 条语音` },
                { id: 'cg', label: 'CG 节点', score: upTo(cgCount, 1), detail: `${cgCount} 张 CG` },
            ];
            const galgameFindings = [];
            if (prose.dialogueRatio < 0.2) galgameFindings.push(finding('galgame.low-dialogue', 'warn', `对白只占 ${percent(prose.dialogueRatio)}`, 'Galgame 以对白推进，旁白应让位'));
            if (backgroundScenes === 0) galgameFindings.push(finding('galgame.no-bg', 'error', '没有背景图，舞台是空的'));
            if (voiceCount === 0) galgameFindings.push(finding('galgame.no-voice', 'info', '没有语音', '可以先只给主线场景配音'));
            if (cgCount === 0) galgameFindings.push(finding('galgame.no-cg', 'info', '没有 CG 节点', '关键剧情点配一张 CG 才有记忆点'));

            const videoTarget = formatQualityTarget('video', prof.video.quality);
            const visualScenes = scenes.filter((scene) => hasImage(scene, media, ['illustration', 'background', 'cg', 'clip']) || hasKind(scene, media, 'video')).length;
            const audioScenes = scenes.filter((scene) => hasKind(scene, media, 'audio')).length;
            const longShots = scenes.filter((scene) => charCount(scene.content) > secondsPerShot * 9).length;
            const videoDimensions = [
                { id: 'shots', label: '镜头量', score: upTo(sceneCount, videoTarget.shots), detail: `${sceneCount} 镜 · 目标 ${videoTarget.shots}` },
                { id: 'visuals', label: '画面覆盖', score: upTo(ratio(visualScenes, sceneCount), videoTarget.mediaCoverage), detail: `${visualScenes}/${sceneCount}` },
                { id: 'pace', label: '字幕语速', score: ideal(charsPerSecond, 3, 8, 5), detail: `${charsPerSecond.toFixed(1)} 字/秒` },
                { id: 'density', label: '单镜负载', score: upTo(ratio(longShots, Math.max(1, sceneCount)) === 0 ? 1 : 1 - ratio(longShots, sceneCount), 1), detail: `${longShots} 镜超 ${secondsPerShot * 9} 字` },
                { id: 'audio', label: '声音覆盖', score: upTo(ratio(audioScenes, sceneCount), 0.6), detail: `${audioScenes}/${sceneCount} 镜有声` },
            ];
            const videoFindings = [];
            if (sceneCount < videoTarget.shots) videoFindings.push(finding('video.few-shots', 'warn', `只有 ${sceneCount} 镜，短于目标 ${videoTarget.shots}`, '按每 8 秒一个镜头拆'));
            if (charsPerSecond > 10) videoFindings.push(finding('video.fast', 'error', `语速 ${charsPerSecond.toFixed(1)} 字/秒，字幕读不完`));
            if (longShots > 0) videoFindings.push(finding('video.overload', 'warn', `${longShots} 个镜头台词超过 ${secondsPerShot * 9} 字`, '拆镜或缩短旁白'));
            if (subtitleMaxChars > 0 && charsPerSecond * secondsPerShot > subtitleMaxChars * 1.2) videoFindings.push(finding('video.subtitle-overflow', 'info', '单镜台词可能超过一条字幕上限', `当前上限 ${subtitleMaxChars} 字，考虑加 cue`));

            const gameTarget = formatQualityTarget('game', prof.game.quality);
            const densityPerScene = totalChars / Math.max(1, sceneCount);
            const gameDimensions = [
                { id: 'scenes', label: '场景规模', score: upTo(sceneCount, gameTarget.shots), detail: `${sceneCount} 场景 · 目标 ${gameTarget.shots}` },
                { id: 'density', label: '内容密度', score: ideal(densityPerScene, 60, 400, 120), detail: `${Math.round(densityPerScene)} 字/场景` },
                { id: 'choices', label: '可玩性', score: ideal(density, 0.3, 1.2, 0.5), detail: `${choices.length} 选择` },
                { id: 'variables', label: '状态系统', score: declaredVariables === 0 ? 50 : clampScore(100 - ratio(unused.length, declaredVariables) * 100), detail: declaredVariables === 0 ? '未声明变量' : `${declaredVariables - unused.length}/${declaredVariables} 被使用` },
                { id: 'reachability', label: '可达性', score: upTo(ratio(reachable.size, sceneCount), 1), detail: `${reachable.size}/${sceneCount}` },
                { id: 'endings', label: '结局闭环', score: upTo(endings.length, 2), detail: `${endings.length} 个结局` },
            ];
            const gameFindings = [];
            if (choices.length === 0) gameFindings.push(finding('game.no-choice', 'error', '没有选择，游戏不成立'));
            if (unreachable.length > 0) gameFindings.push(finding('game.unreachable', 'error', `${unreachable.length} 个场景不可达`));
            if (declaredVariables > 0 && unused.length > 0) gameFindings.push(finding('game.unused-vars', 'warn', `${unused.length} 个变量未参与判定`, unused.join('、')));
            if (densityPerScene < 40 && sceneCount > 0) gameFindings.push(finding('game.thin', 'warn', '单个场景内容过薄', '低于 40 字的场景通常撑不起一次交互'));

            return {
                text: make('text', textDimensions, textFindings),
                illustrated: make('illustrated', illustratedDimensions, illustratedFindings),
                interactive: make('interactive', interactiveDimensions, interactiveFindings),
                galgame: make('galgame', galgameDimensions, galgameFindings),
                video: make('video', videoDimensions, videoFindings),
                game: make('game', gameDimensions, gameFindings),
            };
        }

        // ==================== 形态审计 ====================

        function auditStatusLabel(status) {
            return AUDIT_STATUS_LABELS[status] || status;
        }

        function auditCheck(id, label, status, detail, weight) {
            return { id, label, status, detail, weight: weight === undefined ? 1 : weight };
        }

        function coverageCheck(id, label, covered, total, weight, noun, expected) {
            const target = expected === undefined ? 1 : expected;
            if (total === 0) return auditCheck(id, label, 'fail', '还没有场景', weight);
            const targetText = `${Math.ceil(total * target)}/${total} ${noun}`;
            const value = covered / total;
            if (value >= target) return auditCheck(id, label, 'pass', `${covered}/${total} ${noun} · 目标 ${targetText}`, weight);
            if (covered > 0) return auditCheck(id, label, 'warn', `${covered}/${total} ${noun} · 目标 ${targetText}`, weight);
            return auditCheck(id, label, 'fail', `0/${total} ${noun} · 目标 ${targetText}`, weight);
        }

        function rhythmStatus(prose) {
            if (prose.chars === 0) return 'fail';
            if (prose.longSentenceRatio > 0.5 || prose.avgSentenceChars > 65) return 'fail';
            if (prose.longSentenceRatio > 0.3 || prose.avgSentenceChars > 50) return 'warn';
            return 'pass';
        }

        function repetitionStatus(prose) {
            if (prose.chars === 0) return 'fail';
            if (prose.duplicateSentenceRatio > 0.2) return 'fail';
            if (prose.duplicateSentenceRatio > 0.08) return 'warn';
            return 'pass';
        }

        function scoreOf(format, checks, quality, target) {
            const total = checks.reduce((sum, item) => sum + item.weight, 0);
            const earned = checks.reduce((sum, item) => sum + item.weight * (item.status === 'pass' ? 1 : item.status === 'warn' ? 0.55 : 0), 0);
            const score = Math.round((earned / Math.max(1, total)) * 100);
            const criticalFail = checks.some((item) => item.weight >= 3 && item.status === 'fail');
            return {
                format,
                name: FORMAT_LABELS[format],
                score,
                status: criticalFail ? 'empty' : score >= 80 ? 'ready' : score >= 45 ? 'partial' : 'empty',
                quality,
                target,
                checks,
            };
        }

        function auditChapterFormats(graph, chapterMedia, profiles) {
            const media = chapterMedia || [];
            const prof = profiles || defaultFormatProfiles();
            const scenes = graph.scenes || [];
            const edges = graph.edges || [];
            const choices = edges.filter((edge) => edge.kind === 'choice');
            const endings = endingScenes(graph);
            const structured = validateGraph(graph).filter((issue) => issue.severity === 'error');
            const totalChars = scenes.reduce((sum, scene) => sum + charCount(scene.content), 0);
            const prose = analyzeProse(scenes.map((scene) => scene.content || '').join('\n'));
            const placeholderScenes = scenes.filter((scene) => containsPlaceholder(scene.content)).length;
            const mainline = mainlineScenes(graph);
            const targets = {};
            for (const id of FORMAT_IDS) targets[id] = formatQualityTarget(id, prof[id].quality);
            const quality = analyzeFormatQuality(graph, media, prof);

            const qualityCheck = (format) => {
                const report = quality[format];
                const status = report.score >= 70 ? 'pass' : report.score >= 50 ? 'warn' : 'fail';
                const top = report.findings.find((item) => item.severity === 'error') || report.findings[0];
                return auditCheck('quality', '内容质量', status, `${report.score} 分 ${report.grade}${top ? ` · ${top.message}` : ''}`, 1);
            };

            const allMedia = [];
            const seenMedia = new Set();
            for (const scene of scenes) {
                for (const asset of scene.media || []) {
                    if (seenMedia.has(asset.id)) continue;
                    seenMedia.add(asset.id);
                    allMedia.push(asset);
                }
            }
            for (const asset of media) {
                if (seenMedia.has(asset.id)) continue;
                seenMedia.add(asset.id);
                allMedia.push(asset);
            }

            const textChecks = [
                auditCheck('scenes', '章节骨骼', scenes.length > 0 ? 'pass' : 'fail', `${scenes.length} 个场景`, 2),
                auditCheck('body', '正文体量', totalChars >= targets.text.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail', `${totalChars} 字 · 目标 ≥ ${targets.text.bodyChars}`, 3),
                coverageCheck('titles', '标题与正文完整', scenes.filter((scene) => String(scene.title || '').trim() && String(scene.content || '').trim()).length, scenes.length, 2, '场景完整'),
                auditCheck('mainline', '主线可读', mainline.length >= 2 ? 'pass' : mainline.length === 1 ? 'warn' : 'fail', `${mainline.length} 个主线场景`, 1),
                auditCheck('placeholder', '占位文本', scenes.length === 0 ? 'fail' : placeholderScenes === 0 ? 'pass' : 'fail', placeholderScenes === 0 ? '没有 TODO / 待补 / 空场景提示' : `${placeholderScenes} 个场景含占位文本`, 2),
                auditCheck('rhythm', '句子节奏', rhythmStatus(prose), `${prose.avgSentenceChars} 字/句 · 超长句 ${percent(prose.longSentenceRatio)}`, 1),
                auditCheck('repetition', '重复句', repetitionStatus(prose), `${percent(prose.duplicateSentenceRatio)} 完全重复`, 1),
                qualityCheck('text'),
            ];

            const illustrationScenes = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'image' && ['illustration', 'cg'].includes(asset.role || 'illustration'))).length;
            const promptScenes = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'image' && Boolean(asset.prompt || asset.model))).length;
            const illustratedChecks = [
                auditCheck('scenes', '章节骨骼', scenes.length > 0 ? 'pass' : 'fail', `${scenes.length} 个场景`, 1),
                coverageCheck('images', '插图覆盖', illustrationScenes, scenes.length, 3, '场景有插图', targets.illustrated.mediaCoverage),
                coverageCheck('captions', '图注信息', promptScenes, scenes.length, 1, '场景有图注线索', targets.illustrated.mediaCoverage),
                auditCheck('media', '媒体资产', allMedia.length > 0 ? 'pass' : 'fail', `${allMedia.length} 个资产`, 1),
                auditCheck('placeholder', '占位文本', scenes.length === 0 ? 'fail' : placeholderScenes === 0 ? 'pass' : 'fail', placeholderScenes === 0 ? '没有 TODO / 待补 / 空场景提示' : `${placeholderScenes} 个场景含占位文本`, 2),
                auditCheck('rhythm', '句子节奏', rhythmStatus(prose), `${prose.avgSentenceChars} 字/句 · 超长句 ${percent(prose.longSentenceRatio)}`, 1),
                auditCheck('repetition', '重复句', repetitionStatus(prose), `${percent(prose.duplicateSentenceRatio)} 完全重复`, 1),
                qualityCheck('illustrated'),
            ];

            const conditionalEdges = edges.filter((edge) => Boolean(edge.condition)).length;
            const interactiveChecks = [
                auditCheck('structure', '故事图结构', structured.length === 0 ? 'pass' : 'fail', structured.length === 0 ? '无断边/重复/不可达' : `${structured.length} 个结构错误`, 2),
                auditCheck('choices', '选择出口', choices.length > 0 ? 'pass' : 'fail', `${choices.length} 条选择边`, 3),
                auditCheck('variables', '状态变量', (graph.variables || []).length > 0 ? 'pass' : 'warn', `${(graph.variables || []).length} 个变量`, 1),
                auditCheck('endings', '可到达结局', endings.length > 0 ? 'pass' : 'fail', `${endings.length} 个结局场景`, 2),
                auditCheck('conditions', '条件分支', conditionalEdges > 0 ? 'pass' : 'warn', `${conditionalEdges} 条条件边`, 1),
                auditCheck('choice-density', '选择密度', choices.length === 0 ? 'fail' : choices.length / Math.max(1, scenes.length) >= 0.25 ? 'pass' : 'warn', `${choices.length} 选择 / ${scenes.length} 场景`, 1),
                qualityCheck('interactive'),
            ];

            const backgroundScenes = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'image' && ['background', 'illustration'].includes(asset.role || ''))).length;
            const standingScenes = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'image' && asset.role === 'standing')).length;
            const bgmCount = allMedia.filter((asset) => asset.role === 'bgm').length;
            const voiceCount = allMedia.filter((asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(asset.role || '')).length;
            const galgameChecks = [
                coverageCheck('backgrounds', '背景覆盖', backgroundScenes, scenes.length, 3, '场景有背景', targets.galgame.mediaCoverage),
                coverageCheck('standings', '立绘覆盖', standingScenes, scenes.length, 2, '场景有立绘', Math.max(0.4, targets.galgame.mediaCoverage - 0.2)),
                auditCheck('bgm', 'BGM', bgmCount > 0 ? 'pass' : 'warn', `${bgmCount} 条 BGM`, 1),
                auditCheck('voice', '语音', voiceCount > 0 ? 'pass' : 'warn', `${voiceCount} 条语音`, 2),
                auditCheck('body', '对白体量', totalChars >= targets.galgame.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail', `${totalChars} 字 · 目标 ≥ ${targets.galgame.bodyChars}`, 2),
                auditCheck('choices', '剧情分支', choices.length > 0 ? 'pass' : 'warn', `${choices.length} 条选择边`, 1),
                auditCheck('dialogue', '对白密度', prose.chars === 0 ? 'fail' : prose.dialogueRatio >= 0.18 ? 'pass' : prose.dialogueRatio >= 0.08 ? 'warn' : 'fail', `${percent(prose.dialogueRatio)} 引号对白`, 1),
                qualityCheck('galgame'),
            ];

            const visualShots = scenes.filter((scene) => assetsOf(scene, media).some((asset) => asset.kind === 'video' || (asset.kind === 'image' && ['illustration', 'background', 'cg', 'clip'].includes(asset.role || 'illustration')))).length;
            const subtitleScenes = scenes.filter((scene) => charCount(scene.content) > 0).length;
            const secondsPerShot = profileNumber(prof.video, 'secondsPerShot', 8);
            const charsPerSecond = scenes.length > 0 ? totalChars / scenes.length / Math.max(1, secondsPerShot) : 0;
            const videoChecks = [
                auditCheck('shots', '分镜数量', scenes.length >= targets.video.shots ? 'pass' : scenes.length > 0 ? 'warn' : 'fail', `${scenes.length} 个镜头 · 目标 ≥ ${targets.video.shots}`, 2),
                coverageCheck('visuals', '镜头画面', visualShots, scenes.length, 3, '镜头有图/片段', targets.video.mediaCoverage),
                coverageCheck('subtitles', '字幕文本', subtitleScenes, scenes.length, 2, '镜头有字幕'),
                auditCheck('duration', '片长', totalChars >= targets.video.bodyChars ? 'pass' : totalChars > 0 ? 'warn' : 'fail', `${totalChars} 字旁白 · 目标 ≥ ${targets.video.bodyChars}`, 2),
                auditCheck('audio', '声音设计', bgmCount + voiceCount > 0 ? 'pass' : 'warn', `${bgmCount} BGM / ${voiceCount} 语音`, 1),
                auditCheck('subtitle-rate', '字幕节奏', totalChars === 0 ? 'fail' : charsPerSecond > 14 ? 'fail' : charsPerSecond > 10 ? 'warn' : 'pass', `${charsPerSecond.toFixed(1)} 字/秒 · 单镜 ${secondsPerShot}s`, 1),
                qualityCheck('video'),
            ];

            const gameMediaScenes = scenes.filter((scene) => assetsOf(scene, media).length > 0).length;
            const gameDensity = totalChars / Math.max(1, scenes.length);
            const gameChecks = [
                auditCheck('scenes', '场景规模', scenes.length >= targets.game.shots ? 'pass' : scenes.length > 0 ? 'warn' : 'fail', `${scenes.length} 个场景 · 目标 ≥ ${targets.game.shots}`, 2),
                auditCheck('choices', '可玩选择', choices.length > 0 ? 'pass' : 'fail', `${choices.length} 条选择边`, 3),
                auditCheck('variables', '状态系统', (graph.variables || []).length > 0 ? 'pass' : 'warn', `${(graph.variables || []).length} 个变量`, 1),
                coverageCheck('media', '场景资产', gameMediaScenes, scenes.length, 2, '场景有资产', targets.game.mediaCoverage),
                auditCheck('endings', '结局闭环', endings.length > 0 ? 'pass' : 'fail', `${endings.length} 个结局`, 1),
                auditCheck('structure', '故事图结构', structured.length === 0 ? 'pass' : 'fail', structured.length === 0 ? '无结构错误' : `${structured.length} 个错误`, 1),
                auditCheck('density', '场景内容密度', totalChars === 0 ? 'fail' : gameDensity < 30 ? 'fail' : gameDensity < 60 ? 'warn' : 'pass', `${Math.round(gameDensity)} 字/场景`, 1),
                qualityCheck('game'),
            ];

            return {
                text: scoreOf('text', textChecks, prof.text.quality, targets.text),
                illustrated: scoreOf('illustrated', illustratedChecks, prof.illustrated.quality, targets.illustrated),
                interactive: scoreOf('interactive', interactiveChecks, prof.interactive.quality, targets.interactive),
                galgame: scoreOf('galgame', galgameChecks, prof.galgame.quality, targets.galgame),
                video: scoreOf('video', videoChecks, prof.video.quality, targets.video),
                game: scoreOf('game', gameChecks, prof.game.quality, targets.game),
            };
        }

        // ==================== 发布门禁 ====================

        function repairAction(audit, check) {
            const target = audit.target;
            const map = {
                body: `补正文至 ≥ ${target.bodyChars} 字；先补场景动作与转折，不要用重复句凑字数。`,
                placeholder: '把 TODO / 待补 / 空场景提示替换成真实剧情；占位文本不能进入发布包。',
                rhythm: '拆分超长句，把平均句长压到 50 字以内，给段落留呼吸。',
                repetition: '改写完全重复的句子，只保留一次刻意的重复。',
                titles: '给空标题或空正文场景补齐标题与正文。',
                mainline: '补一条从入口到结局的主线路径，至少让两个场景可连续阅读。',
                images: `为缺插图的场景补图，目标覆盖 ${percent(target.mediaCoverage)} 的场景。`,
                captions: '给插图补标题、模型或提示词，保证图注可追溯、可复现。',
                media: '先生成并挂载至少一个图片资产，再谈富文本排版。',
                structure: '修复断边、重复场景 id、不可达场景；结构错误会让运行时直接崩。',
                choices: '增加 choice 边，并让每个选择产生可见后果。',
                'choice-density': '至少每 4 个场景有 1 个选择，避免互动小说退化成纯阅读。',
                variables: '声明至少一个状态变量，让选择可以积累而不是即时重置。',
                endings: '补一个终止场景作为结局，形成可到达的闭环。',
                conditions: '给至少一条选择边加条件，让状态真正分流。',
                backgrounds: '为场景补背景图，优先 16:9 舞台构图。',
                standings: '给关键出场场景补角色立绘，保持同一角色造型一致。',
                bgm: '补 BGM 资产，并标注每个场景的情绪与音量。',
                voice: '补关键对白语音；没有语音的 Galgame 会明显掉档。',
                dialogue: '提高引号对白比例到 18% 以上；Galgame 不能只剩旁白。',
                shots: `拆分镜到 ≥ ${target.shots} 个；长场景优先拆成 2–3 个镜头。`,
                visuals: `给缺画面的镜头补图或片段，目标覆盖 ${percent(target.mediaCoverage)}。`,
                subtitles: '给每个镜头写字幕或旁白，保证静音也能读懂。',
                duration: `补旁白至 ≥ ${target.bodyChars} 字，或调整单镜时长。`,
                'subtitle-rate': '降低单镜字数或延长单镜时长，字幕控制在 10 字/秒以内。',
                audio: '补 BGM 或配音，别让视频只有字幕。',
                scenes: `扩展到 ≥ ${target.shots} 个场景，先补可玩的 vertical slice。`,
                density: '每个场景至少 60 字可交互内容，避免点一下就跳过。',
            };
            return map[check.id] || `补齐「${check.label}」：${check.detail}`;
        }

        function priorityOf(reason) {
            if (reason.status === 'fail') return 1;
            return reason.weight >= 2 ? 2 : 3;
        }

        function evaluateFormatGate(audits, options) {
            const opts = options || {};
            const formats = opts.formats || FORMAT_IDS.slice();
            const defaultMinScore = opts.minScore === undefined ? 80 : opts.minScore;
            const defaultStatuses = opts.allowedStatuses || ['ready'];
            const items = formats.map((format) => {
                const audit = audits[format];
                const policy = opts.policies ? opts.policies[format] : null;
                const minScore = policy ? policy.minScore : defaultMinScore;
                const allowedStatuses = policy ? policy.allowedStatuses : defaultStatuses;
                const reasons = [];
                if (audit.score < minScore) {
                    reasons.push({
                        checkId: 'score', label: '综合分', status: 'fail',
                        detail: `${audit.score} / ${minScore}`, weight: 3,
                        repair: `把「${audit.name}」综合分提高到 ${minScore} 以上；先处理失败项，再补高权重警告。`,
                    });
                }
                if (!allowedStatuses.includes(audit.status)) {
                    reasons.push({
                        checkId: 'status', label: '审校状态', status: audit.status === 'empty' ? 'fail' : 'warn',
                        detail: `${audit.status}，允许：${allowedStatuses.join(' / ')}`, weight: 3,
                        repair: `把「${audit.name}」从 ${audit.status} 提升到 ${allowedStatuses.join(' / ')}。`,
                    });
                }
                for (const check of audit.checks) {
                    if (check.status !== 'pass') {
                        reasons.push({
                            checkId: check.id, label: check.label, status: check.status,
                            detail: check.detail, weight: check.weight,
                            repair: repairAction(audit, check),
                        });
                    }
                }
                return {
                    format,
                    name: audit.name,
                    score: audit.score,
                    status: audit.status,
                    passed: audit.score >= minScore && allowedStatuses.includes(audit.status),
                    minScore,
                    allowedStatuses,
                    threshold: `≥ ${minScore} 分 · ${allowedStatuses.join(' / ')}`,
                    reasons,
                };
            });
            const repairs = items
                .reduce((list, item) => list.concat(item.reasons
                    .filter((reason) => reason.checkId !== 'score' && reason.checkId !== 'status')
                    .map((reason) => Object.assign({}, reason, {
                        format: item.format,
                        formatName: item.name,
                        priority: priorityOf(reason),
                    }))), [])
                .sort((a, b) => {
                    if (a.priority !== b.priority) return a.priority - b.priority;
                    if (a.weight !== b.weight) return b.weight - a.weight;
                    return formats.indexOf(a.format) - formats.indexOf(b.format);
                });
            const blocked = items.filter((item) => !item.passed).map((item) => item.format);
            return {
                passed: blocked.length === 0,
                minScore: defaultMinScore,
                allowedStatuses: defaultStatuses,
                items,
                blocked,
                repairs,
            };
        }

        function qualitySummary(report) {
            const top = report.findings.find((item) => item.severity === 'error') || report.findings[0];
            return `${report.score} 分 · ${report.grade}${top ? ` · ${top.message}` : ' · 无突出问题'}`;
        }

        // ==================== 可编排的补齐计划 ====================

        const REPAIR_STAGES = [
            { id: 'structure', label: '先修结构', mode: 'serial' },
            { id: 'content', label: '并行补内容', mode: 'parallel' },
            { id: 'media', label: '并行补素材', mode: 'parallel' },
            { id: 'review', label: '复跑门禁', mode: 'serial' },
        ];

        const STRUCTURE_CHECKS = new Set([
            'scenes', 'mainline', 'structure', 'choices', 'choice-density',
            'variables', 'endings', 'conditions', 'titles',
        ]);
        const MEDIA_CHECKS = new Set([
            'images', 'media', 'captions', 'backgrounds', 'standings',
            'bgm', 'voice', 'shots', 'visuals', 'audio',
        ]);

        function repairStageOf(checkId) {
            if (checkId === 'score' || checkId === 'status' || checkId === 'review') return 'review';
            if (STRUCTURE_CHECKS.has(checkId)) return 'structure';
            if (MEDIA_CHECKS.has(checkId)) return 'media';
            return 'content';
        }

        function repairAcceptance(audit, checkId, reason) {
            const target = audit.target || {};
            const coverage = `${Math.round((target.mediaCoverage || 0) * 100)}%`;
            if (checkId === 'body') return `正文 ≥ ${target.bodyChars} 字`;
            if (['images', 'media', 'visuals'].includes(checkId)) return `图片覆盖 ≥ ${coverage}`;
            if (['backgrounds', 'standings'].includes(checkId)) return `背景/立绘覆盖 ≥ ${coverage}`;
            if (['shots', 'scenes'].includes(checkId)) return `镜头/场景 ≥ ${target.shots}`;
            if (checkId === 'choices') return '每个选择都有 choice 边与可见后果';
            if (checkId === 'choice-density') return '至少每 4 个场景有 1 个选择';
            if (checkId === 'variables') return '至少 1 个状态变量被选择改变';
            if (checkId === 'endings') return '至少 1 个可到达的终止场景';
            if (checkId === 'conditions') return '至少 1 条条件分支';
            if (checkId === 'dialogue') return '引号对白占比 ≥ 18%';
            if (checkId === 'subtitle-rate') return '字幕 ≤ 10 字/秒';
            if (checkId === 'density') return '每场景 ≥ 60 字可交互内容';
            if (checkId === 'placeholder') return '占位文本为 0 处';
            if (checkId === 'rhythm') return '平均句长 ≤ 50 字，长句占比 ≤ 30%';
            if (checkId === 'repetition') return '完全重复句占比 ≤ 8%';
            return reason ? reason.detail : '';
        }

        /**
         * 把门禁未通过项折叠成可编排的补齐路径：
         * 结构串行 → 内容/素材并行 → 复跑门禁。
         * 输出是计划，不自动改写内容。
         */
        function buildFormatRepairPlan(audit, item) {
            if (!audit || !item) return null;
            const tasks = (item.reasons || [])
                .filter((reason) => reason.checkId !== 'score' && reason.checkId !== 'status')
                .map((reason) => {
                    const stage = repairStageOf(reason.checkId);
                    return {
                        id: `${audit.format}:${reason.checkId}`,
                        checkId: reason.checkId,
                        title: reason.label,
                        stage,
                        priority: priorityOf(reason),
                        action: reason.repair,
                        acceptance: repairAcceptance(audit, reason.checkId, reason),
                        parallel: stage === 'content' || stage === 'media',
                    };
                });
            if (!item.passed || tasks.length > 0) {
                tasks.push({
                    id: `${audit.format}:review`,
                    checkId: 'review',
                    title: '复跑门禁',
                    stage: 'review',
                    priority: item.passed ? 2 : 1,
                    action: '补齐后重新审校该形态；只有分数与状态同时达到门槛才导出正式版。',
                    acceptance: `≥ ${item.minScore} 分 · ${item.allowedStatuses.join(' / ')}`,
                    parallel: false,
                });
            }
            const stages = REPAIR_STAGES
                .map((stage) => Object.assign({}, stage, { tasks: tasks.filter((task) => task.stage === stage.id) }))
                .filter((stage) => stage.tasks.length > 0);
            const summary = stages.length === 0
                ? '当前形态已通过门禁，无需补齐。'
                : stages.map((stage) => `${stage.label}${stage.mode === 'parallel' ? ' ∥' : ''}`).join(' → ');
            const criticalPath = tasks.filter((task) => task.priority === 1).map((task) => task.id);
            for (const task of tasks) {
                if (task.checkId === 'review' && !criticalPath.includes(task.id)) criticalPath.push(task.id);
            }
            return {
                format: audit.format,
                formatName: audit.name,
                score: item.score,
                minScore: item.minScore,
                allowedStatuses: item.allowedStatuses.slice(),
                passed: item.passed,
                summary,
                target: {
                    bodyChars: (audit.target || {}).bodyChars || 0,
                    mediaCoverage: (audit.target || {}).mediaCoverage || 0,
                    shots: (audit.target || {}).shots || 0,
                },
                stages,
                tasks,
                criticalPath,
            };
        }

        // ==================== 持久化 ====================

        function loadProfiles() {
            try {
                if (typeof localStorage === 'undefined') return defaultFormatProfiles();
                const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
                if (!raw) return defaultFormatProfiles();
                return normalizeFormatProfiles(JSON.parse(raw));
            } catch (_) {
                return defaultFormatProfiles();
            }
        }

        function saveProfiles(profiles) {
            try {
                if (typeof localStorage === 'undefined') return false;
                localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(normalizeFormatProfiles(profiles)));
                return true;
            } catch (_) {
                return false;
            }
        }

        function snapshotForChapter(profiles) {
            return normalizeFormatProfiles(profiles || loadProfiles());
        }

        return {
            FORMAT_IDS,
            FORMAT_LABELS,
            FORMAT_ICONS,
            QUALITY_LEVELS,
            QUALITY_LABELS,
            GATE_STATUSES,
            AUDIT_STATUS_LABELS,
            GRADE_LABELS,
            DEFAULT_GATE_POLICY,
            FORMAT_PROFILE_SPECS,
            PROFILE_STORAGE_KEY,
            defaultFormatGatePolicy,
            defaultFormatProfile,
            defaultFormatProfiles,
            normalizeFormatGatePolicy,
            normalizeFormatProfile,
            normalizeFormatProfiles,
            profileNumber,
            profileText,
            profileBool,
            formatPrompt,
            describeProfile,
            formatQualityTarget,
            applyQualityPreset,
            analyzeProse,
            containsPlaceholder,
            chaptersToGraph,
            reachableSceneIds,
            validateGraph,
            mainlineScenes,
            endingScenes,
            unusedVariables,
            analyzeFormatQuality,
            auditChapterFormats,
            auditStatusLabel,
            evaluateFormatGate,
            qualitySummary,
            REPAIR_STAGES,
            buildFormatRepairPlan,
            loadProfiles,
            saveProfiles,
            snapshotForChapter,
        };
    })();
