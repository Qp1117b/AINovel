    // ║  模块 46：生成资产登记                                            ║
    // ║  AssetRegistry — 把生成的语音/视频/图片 ID 回灌到质量审计与导出        ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module AssetRegistry
     *
     * 生成模块把音频/视频存进 IndexedDB 后，旧的质量审计看不到这些产物。
     * 本模块用轻量索引记录 assetId → 章节/场景/角色/用途，
     * ContentQuality.collectAssets() 会把索引转成 FormatSystem 认识的媒体形状。
     */

    const AssetRegistry = (() => {
        const STORAGE_KEY = 'novelCreator.assetLinks.v1';
        const MAX_ENTRIES = 500;

        function str(value, fallback) {
            return typeof value === 'string' ? value : (fallback === undefined ? '' : fallback);
        }

        function num(value, fallback) {
            const parsed = typeof value === 'number' ? value : Number(value);
            return Number.isFinite(parsed) ? parsed : fallback;
        }

        function record(value) {
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        }

        function store() {
            try {
                if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
            } catch (_) {
                // 隐私模式下降级为内存
            }
            return null;
        }

        let memory = [];

        function read() {
            const local = store();
            if (!local) return memory.slice();
            try {
                const raw = local.getItem(STORAGE_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed.filter(item => item && item.id).slice(-MAX_ENTRIES) : [];
            } catch (_) {
                return [];
            }
        }

        function write(list) {
            const trimmed = list.slice(-MAX_ENTRIES);
            memory = trimmed;
            const local = store();
            if (!local) return true;
            try {
                local.setItem(STORAGE_KEY, JSON.stringify(trimmed));
                return true;
            } catch (_) {
                return false;
            }
        }

        function link(id, meta) {
            const key = str(id);
            if (!key) return false;
            const source = record(meta);
            const list = read();
            const index = list.findIndex(item => item.id === key);
            const entry = Object.assign({}, index >= 0 ? list[index] : {}, source, {
                id: key,
                kind: str(source.kind, index >= 0 ? str(list[index].kind) : 'image'),
                role: str(source.role, index >= 0 ? str(list[index].role) : 'illustration'),
                chapter: num(source.chapter, index >= 0 ? num(list[index].chapter, 0) : 0, 0),
                sceneId: str(source.sceneId, index >= 0 ? str(list[index].sceneId) : ''),
                label: str(source.label, index >= 0 ? str(list[index].label) : ''),
                prompt: str(source.prompt, index >= 0 ? str(list[index].prompt) : ''),
                url: str(source.url, index >= 0 ? str(list[index].url) : ''),
                registeredAt: num(source.registeredAt, Date.now()),
            });
            if (index >= 0) list[index] = entry;
            else list.push(entry);
            return write(list);
        }

        function linkMany(entries) {
            let count = 0;
            for (const item of Array.isArray(entries) ? entries : []) {
                const source = record(item);
                if (link(source.id, source)) count += 1;
            }
            return count;
        }

        function unlink(id) {
            const key = str(id);
            return write(read().filter(item => item.id !== key));
        }

        function clear(chapter) {
            if (chapter === undefined || chapter === null || chapter === '') return write([]);
            const number = num(chapter, -1);
            return write(read().filter(item => num(item.chapter, -1) !== number));
        }

        function list() {
            return read();
        }

        function forChapter(chapter) {
            const number = num(chapter, -1);
            return read().filter(item => num(item.chapter, -1) === number);
        }

        function forScene(sceneId) {
            const key = str(sceneId);
            if (!key) return [];
            return read().filter(item => item.sceneId === key);
        }

        /** 转成 FormatSystem / ContentQuality 认识的媒体形状 */
        function toMedia() {
            return read().map(entry => ({
                id: entry.id,
                chapter: num(entry.chapter, 0),
                kind: str(entry.kind, 'image'),
                role: str(entry.role, 'illustration'),
                url: str(entry.url) || `idb:${entry.id}`,
                prompt: str(entry.prompt, str(entry.label)),
                metadata: {
                    source: 'asset-registry',
                    sceneId: str(entry.sceneId),
                    label: str(entry.label),
                    registeredAt: num(entry.registeredAt, 0),
                },
            }));
        }

        function summary() {
            const entries = read();
            const byKind = {};
            const chapters = new Set();
            for (const entry of entries) {
                const kind = str(entry.kind, 'image');
                byKind[kind] = (byKind[kind] || 0) + 1;
                if (num(entry.chapter, 0) > 0) chapters.add(num(entry.chapter, 0));
            }
            return {
                exists: entries.length > 0,
                total: entries.length,
                byKind,
                chapters: [...chapters].sort((a, b) => a - b),
                lastAt: entries.length > 0 ? num(entries[entries.length - 1].registeredAt, 0) : 0,
            };
        }

        return {
            STORAGE_KEY,
            link,
            linkMany,
            unlink,
            clear,
            list,
            forChapter,
            forScene,
            toMedia,
            summary,
        };
    })();
