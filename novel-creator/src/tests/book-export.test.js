'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadModules } = require('./helpers');

const { BookExport: B } = loadModules(['book-export.js']);

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function readZip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let index = bytes.length - 22; index >= 0; index -= 1) {
        if (view.getUint32(index, true) === 0x06054b50) { eocd = index; break; }
    }
    assert.ok(eocd >= 0, '找不到 EOCD');
    const count = view.getUint16(eocd + 10, true);
    const centralOffset = view.getUint32(eocd + 16, true);
    const entries = {};
    const order = [];
    let position = centralOffset;
    for (let index = 0; index < count; index += 1) {
        const nameLength = view.getUint16(position + 28, true);
        const extraLength = view.getUint16(position + 30, true);
        const commentLength = view.getUint16(position + 32, true);
        const localOffset = view.getUint32(position + 42, true);
        const name = Buffer.from(bytes.slice(position + 46, position + 46 + nameLength)).toString('utf8');
        const size = view.getUint32(position + 24, true);
        const localNameLength = view.getUint16(localOffset + 26, true);
        const localExtraLength = view.getUint16(localOffset + 28, true);
        const start = localOffset + 30 + localNameLength + localExtraLength;
        entries[name] = bytes.slice(start, start + size);
        order.push(name);
        position += 46 + nameLength + extraLength + commentLength;
    }
    return { entries, order };
}

const chapters = [
    { num: 1, title: '雨夜', content: '雨下得很大。\n\n他推开门。' },
    { num: 2, title: '门后', content: '<p>灯亮着。</p><p><strong>没有人。</strong></p><script>alert(1)</script>' },
];

test('CRC32 与 ZIP 结构正确', () => {
    assert.equal(B.crc32(B.utf8Encode('123456789')), 0xCBF43926);
    const bytes = B.zipStore([
        { name: 'a.txt', data: '你好' },
        { name: 'dir/b.txt', data: B.utf8Encode('world') },
    ]);
    const zip = readZip(bytes);
    assert.deepEqual(zip.order, ['a.txt', 'dir/b.txt']);
    assert.equal(Buffer.from(zip.entries['a.txt']).toString('utf8'), '你好');
    assert.equal(Buffer.from(zip.entries['dir/b.txt']).toString('utf8'), 'world');
});

test('createZip 兼容 JSZip 的 file/folder/generateAsync 写法', async () => {
    const zip = B.createZip();
    zip.file('a.txt', '你好');
    zip.folder('images').file('1.bin', new Uint8Array([1, 2, 3]));
    zip.folder('deep/nested').file('b.txt', new Blob(['blob']));
    const blob = await zip.generateAsync({ type: 'blob' });
    assert.equal(blob.type, 'application/zip');
    const parsed = readZip(new Uint8Array(await blob.arrayBuffer()));
    assert.deepEqual(parsed.order, ['a.txt', 'images/1.bin', 'deep/nested/b.txt']);
    assert.equal(Buffer.from(parsed.entries['images/1.bin']).length, 3);
    assert.equal(Buffer.from(parsed.entries['deep/nested/b.txt']).toString('utf8'), 'blob');
});

test('TXT 导出去掉标签并保留章节标题', () => {
    const text = B.toText(chapters, { title: '测试书', author: '某人' });
    assert.ok(text.includes('测试书'));
    assert.ok(text.includes('作者：某人'));
    assert.ok(text.includes('第 1 章 雨夜'));
    assert.ok(text.includes('灯亮着。'));
    assert.ok(!text.includes('<p>'));
    assert.ok(!text.includes('alert(1)'));
});

test('Markdown 导出保留标题层级与图片', () => {
    const markdown = B.toMarkdown([
        { num: 1, title: '图', content: '<p>看图</p><img src="https://example.com/a.png" alt="a"><em>斜体</em>' },
    ], { title: '图册' });
    assert.ok(markdown.startsWith('# 图册'));
    assert.ok(markdown.includes('## 第 1 章 图'));
    assert.ok(markdown.includes('![](https://example.com/a.png)'));
    assert.ok(markdown.includes('*斜体*'));
});

test('独立 HTML 应用排版参数并清洗脚本', () => {
    const html = B.toHtml(chapters, {
        title: '测试书',
        fontSize: 18,
        lineHeight: 2.1,
        pageWidth: 640,
        paragraphIndent: 2,
        fontFamily: 'kai',
        align: 'left',
        includeToc: true,
    });
    assert.ok(html.includes('font-size: 18px'));
    assert.ok(html.includes('line-height: 2.1'));
    assert.ok(html.includes('max-width: 640px'));
    assert.ok(html.includes('KaiTi'));
    assert.ok(html.includes('text-align: left'));
    assert.ok(html.includes('目录'));
    assert.ok(html.includes('href="#ch001"'));
    assert.ok(!html.includes('alert(1)'));
    assert.ok(!html.includes('<script'));
});

test('EPUB 以 mimetype 开头，包含目录、OPF 与章节', () => {
    const result = B.toEpub(chapters, {
        title: '测试书',
        author: '作者',
        modified: '2024-01-01T00:00:00Z',
        fontSize: 16,
        includeToc: true,
    });
    assert.ok(result.bytes.length > 0);
    assert.equal(Buffer.from(result.bytes.slice(38, 58)).toString('utf8'), 'application/epub+zip');
    const zip = readZip(result.bytes);
    assert.equal(zip.order[0], 'mimetype');
    assert.ok(zip.entries['META-INF/container.xml']);
    assert.ok(zip.entries['OEBPS/content.opf']);
    assert.ok(zip.entries['OEBPS/nav.xhtml']);
    assert.ok(zip.entries['OEBPS/toc.ncx']);
    assert.ok(zip.entries['OEBPS/ch001.xhtml']);
    assert.ok(zip.entries['OEBPS/ch002.xhtml']);

    const opf = Buffer.from(zip.entries['OEBPS/content.opf']).toString('utf8');
    assert.ok(opf.includes('<dc:title>测试书</dc:title>'));
    assert.ok(opf.includes('<dc:creator>作者</dc:creator>'));
    assert.ok(opf.includes('urn:uuid:'));
    assert.ok(opf.includes('<itemref idref="ch001"/>'));
    assert.ok(opf.includes('<itemref idref="ch002"/>'));
    assert.ok(opf.includes('dcterms:modified'));

    const chapter = Buffer.from(zip.entries['OEBPS/ch002.xhtml']).toString('utf8');
    assert.ok(chapter.includes('灯亮着。'));
    assert.ok(chapter.includes('<strong>没有人。</strong>'));
    assert.ok(!chapter.includes('alert(1)'));
    assert.ok(!chapter.includes('<script'));
});

test('EPUB 内嵌 data URL 图片并改写引用', () => {
    const result = B.toEpub([
        { num: 1, title: '插图', content: `<p>看图</p><img src="${PNG}" alt="图">` },
    ], { title: '图册', modified: '2024-01-01T00:00:00Z' });
    const zip = readZip(result.bytes);
    assert.ok(zip.entries['OEBPS/images/ch001-1.png']);
    const chapter = Buffer.from(zip.entries['OEBPS/ch001.xhtml']).toString('utf8');
    assert.ok(chapter.includes('src="images/ch001-1.png"'));
    const opf = Buffer.from(zip.entries['OEBPS/content.opf']).toString('utf8');
    assert.ok(opf.includes('media-type="image/png"'));
});

test('EPUB 远程图片保留引用并告警', () => {
    const result = B.toEpub([
        { num: 1, title: '远程', content: '<img src="https://example.com/a.png" alt="a">' },
    ], { title: '远程图' });
    assert.ok(result.warnings.some((warning) => warning.includes('远程图片')));
    const zip = readZip(result.bytes);
    const chapter = Buffer.from(zip.entries['OEBPS/ch001.xhtml']).toString('utf8');
    assert.ok(chapter.includes('https://example.com/a.png'));
});

test('EPUB 支持内嵌封面并写入 spine', () => {
    const result = B.toEpub([{ num: 1, title: '封面章', content: '正文' }], {
        title: '带封面',
        cover: PNG,
        modified: '2024-01-01T00:00:00Z',
    });
    const zip = readZip(result.bytes);
    assert.ok(zip.entries['OEBPS/cover.xhtml']);
    assert.ok(zip.entries['OEBPS/images/cover.png']);
    const opf = Buffer.from(zip.entries['OEBPS/content.opf']).toString('utf8');
    assert.ok(opf.includes('properties="cover-image"'));
    assert.ok(opf.includes('<itemref idref="cover"/>'));
});

test('远程图片下载成功与失败都可解释', async () => {
    const ok = await B.resolveImages(
        [{ num: 1, title: 'A', content: '<img src="https://example.com/a.png">' }],
        {
            fetchImpl: async () => ({
                ok: true,
                status: 200,
                headers: { get: () => 'image/png' },
                arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer,
            }),
        }
    );
    assert.equal(ok.images['https://example.com/a.png'].mime, 'image/png');
    assert.equal(ok.images['https://example.com/a.png'].bytes.length, 3);
    assert.deepEqual(ok.warnings, []);

    const bad = await B.resolveImages(
        [{ num: 1, title: 'A', content: '<img src="https://example.com/b.png">' }],
        { fetchImpl: async () => { throw new Error('network'); } }
    );
    assert.deepEqual(bad.images, {});
    assert.ok(bad.warnings.some((warning) => warning.includes('图片下载失败')));
});

test('统计信息与空输入安全', () => {
    const summary = B.summarize(chapters, { title: '测试书' });
    assert.equal(summary.chapters, 2);
    assert.ok(summary.chars > 0);
    assert.equal(summary.htmlChapters, 1);
    assert.equal(summary.title, '测试书');

    assert.ok(B.toText([], {}).includes('未命名作品'));
    assert.ok(B.toHtml([], {}).includes('0 章'));
    const empty = B.toEpub([], {});
    assert.equal(empty.bytes.length, 0);
    assert.deepEqual(empty.warnings, ['没有章节可导出']);
    assert.equal(B.decodeDataUrl('not-a-data-url'), null);
    assert.equal(B.decodeDataUrl(PNG).mime, 'image/png');
});
