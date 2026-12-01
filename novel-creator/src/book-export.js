    // ║  模块 37：成书导出                                              ║
    // ║  BookExport — TXT / Markdown / 独立 HTML / EPUB 3 打包            ║
    // ╚══════════════════════════════════════════════════════════════════╝

    /**
     * @module BookExport
     * 把章节导出成真正能交付的成品：
     *   - TXT：纯文本，适合粘贴、投稿、二次排版
     *   - Markdown：保留标题层级，适合 Git / Obsidian
     *   - HTML：单文件，内联排版参数，双击可读
     *   - EPUB 3：自带 ZIP 打包、目录、封面、图片嵌入，主流阅读器可直接打开
     *
     * 排版参数来自「富文本小说」形态设置（字号/行高/版心/字体/对齐/首行缩进）。
     * 内容先做白名单清洗，脚本、事件属性、javascript: 链接都会被移除。
     */

    const BookExport = (() => {
        const MIME_EXT = {
            'image/jpeg': 'jpg',
            'image/jpg': 'jpg',
            'image/png': 'png',
            'image/gif': 'gif',
            'image/webp': 'webp',
            'image/svg+xml': 'svg',
            'image/avif': 'avif',
        };

        const ALLOWED_TAGS = new Set([
            'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's',
            'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li', 'hr',
            'img', 'a', 'ruby', 'rt', 'rp', 'sup', 'sub', 'del', 'ins',
        ]);

        const VOID_TAGS = new Set(['br', 'hr', 'img']);

        const BLOCKED_TAGS = /(script|style|iframe|object|embed|form|input|textarea|select|button|link|meta|base|svg|math)/i;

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

        function escapeXml(text) {
            return str(text)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&apos;');
        }

        function escapeAttr(text) {
            return escapeXml(text).replace(/\r?\n/g, ' ');
        }

        function unescapeXml(text) {
            return str(text)
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .replace(/&#39;|&apos;/g, "'")
                .replace(/&nbsp;/g, ' ')
                .replace(/&amp;/g, '&');
        }

        // ==================== 字节与 ZIP ====================

        function utf8Encode(text) {
            const source = str(text);
            if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(source);
            const bytes = [];
            for (const char of source) {
                const code = char.codePointAt(0);
                if (code < 0x80) bytes.push(code);
                else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
                else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
                else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            }
            return new Uint8Array(bytes);
        }

        const CRC_TABLE = (() => {
            const table = new Uint32Array(256);
            for (let index = 0; index < 256; index += 1) {
                let value = index;
                for (let bit = 0; bit < 8; bit += 1) {
                    value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
                }
                table[index] = value >>> 0;
            }
            return table;
        })();

        function crc32(bytes) {
            let crc = 0xFFFFFFFF;
            for (let index = 0; index < bytes.length; index += 1) {
                crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[index]) & 0xFF];
            }
            return (crc ^ 0xFFFFFFFF) >>> 0;
        }

        /** 仅存储不压缩的 ZIP；EPUB 的 mimetype 要求未压缩且排第一 */
        function zipStore(entries) {
            const list = Array.isArray(entries) ? entries : [];
            const chunks = [];
            const central = [];
            const DOS_TIME = 0;
            const DOS_DATE = 33; // 1980-01-01
            let offset = 0;

            for (const entry of list) {
                const nameBytes = utf8Encode(str(entry.name));
                const data = typeof entry.data === 'string' ? utf8Encode(entry.data) : entry.data;
                const payload = data instanceof Uint8Array ? data : new Uint8Array(data || []);
                const crc = crc32(payload);

                const local = new Uint8Array(30 + nameBytes.length);
                const lv = new DataView(local.buffer);
                lv.setUint32(0, 0x04034b50, true);
                lv.setUint16(4, 20, true);
                lv.setUint16(6, 0x0800, true);
                lv.setUint16(8, 0, true);
                lv.setUint16(10, DOS_TIME, true);
                lv.setUint16(12, DOS_DATE, true);
                lv.setUint32(14, crc, true);
                lv.setUint32(18, payload.length, true);
                lv.setUint32(22, payload.length, true);
                lv.setUint16(26, nameBytes.length, true);
                lv.setUint16(28, 0, true);
                local.set(nameBytes, 30);

                const header = new Uint8Array(46 + nameBytes.length);
                const cv = new DataView(header.buffer);
                cv.setUint32(0, 0x02014b50, true);
                cv.setUint16(4, 20, true);
                cv.setUint16(6, 20, true);
                cv.setUint16(8, 0x0800, true);
                cv.setUint16(10, 0, true);
                cv.setUint16(12, DOS_TIME, true);
                cv.setUint16(14, DOS_DATE, true);
                cv.setUint32(16, crc, true);
                cv.setUint32(20, payload.length, true);
                cv.setUint32(24, payload.length, true);
                cv.setUint16(28, nameBytes.length, true);
                cv.setUint16(30, 0, true);
                cv.setUint16(32, 0, true);
                cv.setUint16(34, 0, true);
                cv.setUint16(36, 0, true);
                cv.setUint32(38, 0, true);
                cv.setUint32(42, offset, true);
                header.set(nameBytes, 46);

                chunks.push(local, payload);
                central.push(header);
                offset += local.length + payload.length;
            }

            const centralOffset = offset;
            let centralSize = 0;
            for (const header of central) {
                chunks.push(header);
                centralSize += header.length;
            }

            const eocd = new Uint8Array(22);
            const ev = new DataView(eocd.buffer);
            ev.setUint32(0, 0x06054b50, true);
            ev.setUint16(4, 0, true);
            ev.setUint16(6, 0, true);
            ev.setUint16(8, list.length, true);
            ev.setUint16(10, list.length, true);
            ev.setUint32(12, centralSize, true);
            ev.setUint32(16, centralOffset, true);
            ev.setUint16(20, 0, true);
            chunks.push(eocd);

            const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
            const output = new Uint8Array(total);
            let position = 0;
            for (const chunk of chunks) {
                output.set(chunk, position);
                position += chunk.length;
            }
            return output;
        }

        /** 把 string / Blob / ArrayBuffer / TypedArray 统一成 Uint8Array */
        async function entryBytes(data) {
            if (data == null) return new Uint8Array(0);
            if (typeof data === 'string') return utf8Encode(data);
            if (data instanceof Uint8Array) return data;
            if (typeof Blob !== 'undefined' && data instanceof Blob) {
                return new Uint8Array(await data.arrayBuffer());
            }
            if (typeof ArrayBuffer !== 'undefined' && data instanceof ArrayBuffer) {
                return new Uint8Array(data);
            }
            if (ArrayBuffer.isView(data)) {
                return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
            }
            if (Array.isArray(data)) return new Uint8Array(data);
            return utf8Encode(String(data));
        }

        /**
         * 迷你 ZIP 写入器，兼容旧代码里的 JSZip 调用方式：
         *   const zip = BookExport.createZip();
         *   zip.file('a.json', text);
         *   zip.folder('images').file('1.png', blob);
         *   const blob = await zip.generateAsync({ type: 'blob' });
         * 只做 store（不压缩），足以应付导出备份与 Galgame 工程包。
         */
        function createZip(prefix, sharedEntries) {
            const base = prefix || '';
            const entries = sharedEntries || [];
            return {
                file(name, data) {
                    entries.push({ name: `${base}${str(name)}`, data });
                    return this;
                },
                folder(name) {
                    const clean = str(name).replace(/^\/+|\/+$/g, '');
                    return createZip(clean ? `${base}${clean}/` : base, entries);
                },
                async generateAsync() {
                    const list = [];
                    for (const entry of entries) {
                        list.push({ name: entry.name, data: await entryBytes(entry.data) });
                    }
                    return new Blob([zipStore(list)], { type: 'application/zip' });
                },
            };
        }

        // ==================== 内容清洗 ====================

        function attrOf(attrs, name) {
            const pattern = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
            const match = pattern.exec(str(attrs));
            if (!match) return '';
            return str(match[2] !== undefined ? match[2] : (match[3] !== undefined ? match[3] : match[4])).trim();
        }

        function isHtmlContent(content) {
            return /<(p|br|div|span|img|h[1-6]|strong|em|ul|ol|li|blockquote|table)\b/i.test(str(content));
        }

        /** 白名单清洗：未知标签丢弃，事件属性与脚本链接移除 */
        function sanitizeHtml(html) {
            let output = str(html);
            output = output.replace(/<!--[\s\S]*?-->/g, '');
            output = output.replace(new RegExp(`<(${BLOCKED_TAGS.source.slice(1, -1)})\\b[\\s\\S]*?<\\/\\1>`, 'gi'), '');
            output = output.replace(new RegExp(`<\\/?(${BLOCKED_TAGS.source.slice(1, -1)})\\b[^>]*>`, 'gi'), '');
            output = output.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (match, rawTag, rawAttrs) => {
                const tag = rawTag.toLowerCase();
                if (!ALLOWED_TAGS.has(tag)) return '';
                const closing = /^<\//.test(match);
                if (tag === 'img') {
                    if (closing) return '';
                    const src = attrOf(rawAttrs, 'src');
                    if (!src || /^\s*(javascript|vbscript|data:text\/html)/i.test(src)) return '';
                    return `<img src="${escapeAttr(src)}" alt="${escapeAttr(attrOf(rawAttrs, 'alt'))}"/>`;
                }
                if (tag === 'a') {
                    if (closing) return '</a>';
                    const href = attrOf(rawAttrs, 'href');
                    if (!href || /^\s*(javascript|vbscript):/i.test(href)) return '<a>';
                    return `<a href="${escapeAttr(href)}">`;
                }
                if (VOID_TAGS.has(tag)) return closing ? '' : `<${tag}/>`;
                return closing ? `</${tag}>` : `<${tag}>`;
            });
            return output;
        }

        function stripHtml(html) {
            return unescapeXml(str(html)
                .replace(/<br\s*\/?>/gi, '\n')
                .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n')
                .replace(/<[^>]+>/g, ''))
                .replace(/[ \t]+\n/g, '\n')
                .replace(/\n{3,}/g, '\n\n')
                .trim();
        }

        function textParagraphs(text) {
            return str(text)
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean);
        }

        function bodyHtml(chapter) {
            if (chapter.html) return sanitizeHtml(chapter.content);
            return textParagraphs(chapter.content).map((line) => `<p>${escapeXml(line)}</p>`).join('\n');
        }

        function normalizeChapters(chapters) {
            const list = Array.isArray(chapters) ? chapters : [];
            return list.map((chapter, index) => {
                const item = record(chapter);
                const chapterNum = num(item.num, index + 1);
                const title = str(item.title).trim() || `第 ${chapterNum} 章`;
                const content = str(item.content);
                return {
                    num: chapterNum,
                    title,
                    content,
                    layout: str(item.layout),
                    media: Array.isArray(item.media) ? item.media : [],
                    html: isHtmlContent(content),
                    id: `ch${String(index + 1).padStart(3, '0')}`,
                };
            });
        }

        // ==================== 图片 ====================

        function extensionOf(mime) {
            return MIME_EXT[str(mime).toLowerCase()] || 'png';
        }

        const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

        /** 不依赖 atob / Buffer 的兜底解码，保证沙箱与浏览器行为一致 */
        function decodeBase64(payload) {
            const clean = str(payload).replace(/[\s=]/g, '');
            const bytes = [];
            let buffer = 0;
            let bits = 0;
            for (const char of clean) {
                const value = BASE64_ALPHABET.indexOf(char);
                if (value < 0) continue;
                buffer = (buffer << 6) | value;
                bits += 6;
                if (bits >= 8) {
                    bits -= 8;
                    bytes.push((buffer >> bits) & 0xFF);
                }
            }
            return new Uint8Array(bytes);
        }

        function decodeDataUrl(url) {
            const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(str(url));
            if (!match) return null;
            const mime = str(match[1]) || 'application/octet-stream';
            const payload = match[3];
            if (match[2]) {
                try {
                    if (typeof atob === 'function') {
                        const binary = atob(payload);
                        const bytes = new Uint8Array(binary.length);
                        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
                        return { mime, bytes };
                    }
                    if (typeof Buffer !== 'undefined') {
                        const buffer = Buffer.from(payload, 'base64');
                        return { mime, bytes: new Uint8Array(buffer) };
                    }
                } catch (_) {
                    // 交给兜底解码
                }
                return { mime, bytes: decodeBase64(payload) };
            }
            try {
                return { mime, bytes: utf8Encode(decodeURIComponent(payload)) };
            } catch (_) {
                return null;
            }
        }

        function rewriteImages(html, chapterId, options, state) {
            const images = record(options.images);
            return str(html).replace(/<img\b[^>]*\/?>/gi, (tag) => {
                const src = attrOf(tag, 'src');
                const alt = attrOf(tag, 'alt');
                if (!src) return '';
                const inline = decodeDataUrl(src);
                const resolved = inline || (images[src] ? { mime: images[src].mime, bytes: images[src].bytes } : null);
                if (resolved && resolved.bytes) {
                    state.count += 1;
                    const name = `images/${chapterId}-${state.count}.${extensionOf(resolved.mime)}`;
                    state.images.push({ name, bytes: resolved.bytes, mime: resolved.mime });
                    return `<img src="${name}" alt="${escapeAttr(alt)}"/>`;
                }
                if (/^https?:/i.test(src)) {
                    state.warnings.push(`远程图片未嵌入（阅读器需联网）：${src}`);
                    return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"/>`;
                }
                return '';
            });
        }

        function findCover(chapters, options) {
            const opts = record(options);
            if (opts.cover) return str(opts.cover);
            for (const chapter of chapters) {
                for (const media of chapter.media) {
                    if (media && media.role === 'cover' && /^data:/i.test(str(media.url))) return str(media.url);
                }
            }
            return '';
        }

        /** 尽力下载远程图片；失败只告警，不阻塞导出 */
        async function resolveImages(chapters, options) {
            const opts = record(options);
            const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : (typeof fetch === 'function' ? fetch : null);
            const timeout = Math.max(1000, num(opts.timeout, 8000));
            const list = normalizeChapters(chapters);
            const urls = new Set();
            for (const chapter of list) {
                const html = bodyHtml(chapter);
                const pattern = /<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')/gi;
                let match;
                while ((match = pattern.exec(html)) !== null) {
                    const src = str(match[2] !== undefined ? match[2] : match[3]).trim();
                    if (/^https?:/i.test(src)) urls.add(src);
                }
            }
            const images = {};
            const warnings = [];
            if (!fetchImpl || urls.size === 0) {
                return { images, warnings: urls.size > 0 ? ['当前环境不支持下载图片，已保留远程引用'] : [] };
            }
            await Promise.all([...urls].map(async (url) => {
                const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
                const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
                try {
                    const response = await fetchImpl(url, controller ? { signal: controller.signal } : {});
                    if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : 'error'}`);
                    const buffer = await response.arrayBuffer();
                    const mime = str((response.headers && response.headers.get && response.headers.get('content-type')) || 'image/png').split(';')[0].trim();
                    images[url] = { mime, bytes: new Uint8Array(buffer) };
                } catch (error) {
                    warnings.push(`图片下载失败，保留远程引用：${url}`);
                } finally {
                    if (timer) clearTimeout(timer);
                }
            }));
            return { images, warnings };
        }

        // ==================== 样式 ====================

        function styleOf(options) {
            const opts = record(options);
            const fontSize = Math.max(10, Math.min(28, num(opts.fontSize, 15)));
            const lineHeight = Math.max(1.2, Math.min(2.6, num(opts.lineHeight, 1.95)));
            const pageWidth = Math.max(420, Math.min(1200, num(opts.pageWidth, 760)));
            const indent = Math.max(0, Math.min(4, num(opts.paragraphIndent, 2)));
            const fontKey = str(opts.fontFamily, 'serif');
            const fontFamily = fontKey === 'sans'
                ? '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
                : fontKey === 'kai'
                    ? '"Kaiti SC", "KaiTi", "STKaiti", serif'
                    : '"Noto Serif SC", "Songti SC", "SimSun", serif';
            const align = str(opts.align, 'justify') === 'left' ? 'left' : 'justify';
            return { fontSize, lineHeight, pageWidth, indent, fontFamily, align };
        }

        function epubCss(options) {
            const style = styleOf(options);
            return `body { font-family: ${style.fontFamily}; font-size: ${style.fontSize}px; line-height: ${style.lineHeight}; margin: 1em; }
h1, h2, h3 { line-height: 1.4; margin: 1.2em 0 0.7em; }
p { margin: 0 0 0.9em; text-indent: ${style.indent}em; text-align: ${style.align}; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #bbb; color: #555; }
img { max-width: 100%; height: auto; }
hr { border: none; border-top: 1px solid #ccc; margin: 1.4em 0; }
`;
        }

        function htmlCss(options) {
            const style = styleOf(options);
            return `:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #f4f1ea; color: #26241f; font-family: ${style.fontFamily}; }
.page { max-width: ${style.pageWidth}px; margin: 0 auto; padding: 56px 40px 96px; background: #fffdf8; min-height: 100vh; box-shadow: 0 0 0 1px #e6e0d4; }
h1.book-title { font-size: 30px; margin: 0 0 6px; text-align: center; }
.book-meta { text-align: center; color: #8a857b; font-size: 13px; margin-bottom: 34px; }
nav.toc { border: 1px solid #e6e0d4; border-radius: 10px; padding: 16px 20px; margin-bottom: 40px; background: #faf7f0; }
nav.toc h2 { font-size: 15px; margin: 0 0 10px; color: #6b665c; letter-spacing: .08em; }
nav.toc ol { margin: 0; padding-left: 1.4em; }
nav.toc a { color: #2f2c26; text-decoration: none; }
nav.toc a:hover { text-decoration: underline; }
section.chapter { margin: 0 0 56px; }
section.chapter h2 { font-size: 21px; margin: 0 0 18px; padding-bottom: 8px; border-bottom: 1px solid #eee7da; }
section.chapter p { font-size: ${style.fontSize}px; line-height: ${style.lineHeight}; margin: 0 0 0.9em; text-indent: ${style.indent}em; text-align: ${style.align}; }
section.chapter img { max-width: 100%; height: auto; display: block; margin: 1.2em auto; }
blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #d8d0c0; color: #5c574d; }
@media print { body { background: #fff; } .page { box-shadow: none; max-width: none; padding: 0; } nav.toc { break-after: page; } }
`;
        }

        // ==================== 纯文本 / Markdown / HTML ====================

        function toText(chapters, options) {
            const opts = record(options);
            const list = normalizeChapters(chapters);
            const title = str(opts.title).trim() || '未命名作品';
            const author = str(opts.author).trim();
            const lines = [title];
            if (author) lines.push(`作者：${author}`);
            lines.push('');
            for (const chapter of list) {
                lines.push(`第 ${chapter.num} 章 ${chapter.title}`);
                lines.push('');
                lines.push(stripHtml(chapter.html ? sanitizeHtml(chapter.content) : chapter.content));
                lines.push('');
                lines.push('——');
                lines.push('');
            }
            return lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n';
        }

        function toMarkdown(chapters, options) {
            const opts = record(options);
            const list = normalizeChapters(chapters);
            const title = str(opts.title).trim() || '未命名作品';
            const author = str(opts.author).trim();
            const lines = [`# ${title}`, ''];
            if (author) lines.push(`> 作者：${author}`, '');
            for (const chapter of list) {
                lines.push(`## 第 ${chapter.num} 章 ${chapter.title}`, '');
                let body = chapter.content;
                if (chapter.html) {
                    body = sanitizeHtml(body)
                        .replace(/<br\s*\/?>/gi, '\n')
                        .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n\n')
                        .replace(/<strong>|<\/strong>|<b>|<\/b>/gi, '**')
                        .replace(/<em>|<\/em>|<i>|<\/i>/gi, '*')
                        .replace(/<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/gi, (match, all, double, single) => {
                            const src = str(double !== undefined ? double : single);
                            return src ? `![](${src})` : '';
                        })
                        .replace(/<[^>]+>/g, '');
                    body = unescapeXml(body);
                }
                body = body.replace(/\n{3,}/g, '\n\n').trim();
                lines.push(body, '');
            }
            return lines.join('\n').trim() + '\n';
        }

        function toHtml(chapters, options) {
            const opts = record(options);
            const list = normalizeChapters(chapters);
            const title = str(opts.title).trim() || '未命名作品';
            const author = str(opts.author).trim();
            const includeToc = opts.includeToc !== false;
            const toc = includeToc && list.length > 1
                ? `<nav class="toc"><h2>目录</h2><ol>${list.map((chapter) => `<li><a href="#${chapter.id}">第 ${chapter.num} 章 ${escapeXml(chapter.title)}</a></li>`).join('')}</ol></nav>`
                : '';
            const sections = list.map((chapter) => `
                <section class="chapter" id="${chapter.id}">
                    <h2>第 ${chapter.num} 章 ${escapeXml(chapter.title)}</h2>
                    ${bodyHtml(chapter)}
                </section>
            `).join('');
            return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeXml(title)}</title>
<style>${htmlCss(opts)}</style>
</head>
<body>
<main class="page">
    <h1 class="book-title">${escapeXml(title)}</h1>
    <div class="book-meta">${author ? `作者：${escapeXml(author)} · ` : ''}${list.length} 章 · ${countChars(list)} 字</div>
    ${toc}
    ${sections}
</main>
</body>
</html>`;
        }

        function countChars(chapters) {
            const list = normalizeChapters(chapters);
            return list.reduce((sum, chapter) => {
                const body = stripHtml(chapter.html ? sanitizeHtml(chapter.content) : chapter.content);
                return sum + body.replace(/\s/g, '').length;
            }, 0);
        }

        // ==================== EPUB ====================

        function hash32(text, seed) {
            let hash = seed >>> 0;
            const source = str(text);
            for (let index = 0; index < source.length; index += 1) {
                hash ^= source.charCodeAt(index);
                hash = Math.imul(hash, 16777619) >>> 0;
            }
            return hash >>> 0;
        }

        function deterministicUuid(seed) {
            const hex = [0x811c9dc5, 0x01000193, 0x7f4a7c15, 0x9e3779b9]
                .map((salt, index) => hash32(`${seed}#${index}`, salt).toString(16).padStart(8, '0'))
                .join('');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
        }

        function xhtmlPage(title, body, language) {
            return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeAttr(language)}" lang="${escapeAttr(language)}">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${body}
</body>
</html>`;
        }

        /**
         * 生成 EPUB 3 字节流。
         * options: { title, author, language, modified, includeToc, cover, images, ...排版参数 }
         */
        function toEpub(chapters, options) {
            const opts = record(options);
            const list = normalizeChapters(chapters);
            const warnings = [];
            if (list.length === 0) return { bytes: new Uint8Array(0), warnings: ['没有章节可导出'], entries: [] };

            const title = str(opts.title).trim() || '未命名作品';
            const author = str(opts.author).trim() || '佚名';
            const language = str(opts.language).trim() || 'zh-CN';
            const modified = str(opts.modified).trim() || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
            const identifier = `urn:uuid:${deterministicUuid(`${title}|${author}|${list.map((chapter) => chapter.title).join('|')}`)}`;
            const includeToc = opts.includeToc !== false;

            const state = { count: 0, images: [], warnings };
            const bodies = list.map((chapter) => ({
                chapter,
                body: rewriteImages(bodyHtml(chapter), chapter.id, opts, state),
            }));

            const coverUrl = findCover(list, opts);
            const cover = coverUrl ? decodeDataUrl(coverUrl) : null;
            let coverImage = null;
            if (cover && cover.bytes) {
                coverImage = { name: `images/cover.${extensionOf(cover.mime)}`, bytes: cover.bytes, mime: cover.mime };
            } else if (coverUrl) {
                warnings.push('封面不是内嵌图片，已忽略');
            }

            const files = [];
            files.push({ name: 'mimetype', data: 'application/epub+zip' });
            files.push({
                name: 'META-INF/container.xml',
                data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
            });
            files.push({ name: 'OEBPS/style.css', data: epubCss(opts) });

            if (coverImage) {
                files.push({
                    name: 'OEBPS/cover.xhtml',
                    data: xhtmlPage('封面', `<div style="text-align:center;margin:0;padding:0;"><img src="${escapeAttr(coverImage.name)}" alt="封面" style="max-width:100%;max-height:100%;"/></div>`, language),
                });
                files.push({ name: `OEBPS/${coverImage.name}`, data: coverImage.bytes });
            }

            for (const item of bodies) {
                const body = `<section class="chapter"><h1>第 ${item.chapter.num} 章 ${escapeXml(item.chapter.title)}</h1>${item.body}</section>`;
                files.push({
                    name: `OEBPS/${item.chapter.id}.xhtml`,
                    data: xhtmlPage(`第 ${item.chapter.num} 章 ${item.chapter.title}`, body, language),
                });
            }

            for (const image of state.images) {
                files.push({ name: `OEBPS/${image.name}`, data: image.bytes });
            }

            const navItems = list.map((chapter) => `<li><a href="${chapter.id}.xhtml">第 ${chapter.num} 章 ${escapeXml(chapter.title)}</a></li>`).join('');
            files.push({
                name: 'OEBPS/nav.xhtml',
                data: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeAttr(language)}" lang="${escapeAttr(language)}">
<head><meta charset="utf-8"/><title>目录</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>${navItems}</ol></nav>
</body>
</html>`,
            });

            files.push({
                name: 'OEBPS/toc.ncx',
                data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escapeAttr(identifier)}"/></head>
<docTitle><text>${escapeXml(title)}</text></docTitle>
<navMap>
${list.map((chapter, index) => `  <navPoint id="nav${index + 1}" playOrder="${index + 1}"><navLabel><text>第 ${chapter.num} 章 ${escapeXml(chapter.title)}</text></navLabel><content src="${chapter.id}.xhtml"/></navPoint>`).join('\n')}
</navMap>
</ncx>`,
            });

            const manifest = [
                '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                '<item id="css" href="style.css" media-type="text/css"/>',
                ...(coverImage ? ['<item id="cover-image" href="' + coverImage.name + '" media-type="' + escapeAttr(coverImage.mime) + '" properties="cover-image"/>', '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>'] : []),
                ...list.map((chapter) => `<item id="${chapter.id}" href="${chapter.id}.xhtml" media-type="application/xhtml+xml"/>`),
                ...state.images.map((image, index) => `<item id="img${index + 1}" href="${image.name}" media-type="${escapeAttr(image.mime)}"/>`),
            ].join('\n    ');

            const spine = [
                ...(coverImage ? ['<itemref idref="cover"/>'] : []),
                ...list.map((chapter) => `<itemref idref="${chapter.id}"/>`),
            ].join('\n    ');

            files.push({
                name: 'OEBPS/content.opf',
                data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(identifier)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${escapeXml(language)}</dc:language>
    ${coverImage ? '<meta name="cover" content="cover-image"/>' : ''}
    <meta property="dcterms:modified">${escapeXml(modified)}</meta>
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine toc="ncx">
    ${spine}
  </spine>
</package>`,
            });

            return {
                bytes: zipStore(files),
                warnings,
                entries: files.map((file) => ({ name: file.name, size: typeof file.data === 'string' ? utf8Encode(file.data).length : file.data.length })),
            };
        }

        function summarize(chapters, options) {
            const list = normalizeChapters(chapters);
            const images = new Set();
            for (const chapter of list) {
                const pattern = /<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')/gi;
                let match;
                while ((match = pattern.exec(bodyHtml(chapter))) !== null) {
                    images.add(str(match[2] !== undefined ? match[2] : match[3]));
                }
            }
            return {
                chapters: list.length,
                chars: countChars(list),
                htmlChapters: list.filter((chapter) => chapter.html).length,
                images: images.size,
                title: str(record(options).title).trim() || '未命名作品',
            };
        }

        return {
            utf8Encode,
            crc32,
            zipStore,
            createZip,
            sanitizeHtml,
            stripHtml,
            normalizeChapters,
            countChars,
            summarize,
            toText,
            toMarkdown,
            toHtml,
            toEpub,
            resolveImages,
            decodeDataUrl,
            deterministicUuid,
        };
    })();
