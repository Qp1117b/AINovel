import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildEpub } from '../src/core/epub.ts';
import { defaultFormatProfile } from '../src/core/format-settings.ts';
import { resolveTypography } from '../src/core/typography.ts';

const typography = resolveTypography(defaultFormatProfile('text'), 'epub');
const generatedAt = new Date('2026-11-29T10:00:00Z');

const chapters = [
  {
    title: '第 1 夜 · 墓碑试炼',
    scenes: [
      { title: '墓碑前', paragraphs: ['子时将近，墓园里的风忽然停了。', '苏婉婉把半枚铜镜攥在掌心。'] },
      { title: '地下敲击', paragraphs: ['墓碑下传来第二声敲击。'], image: { url: 'https://example.test/cg-1.png', alt: '墓碑下的石阶', caption: '林风按住旧伤' } },
    ],
  },
  { title: '第 2 夜 · 无尽回廊', scenes: [{ title: '回廊', paragraphs: ['走廊没有尽头。'] }] },
];

function textOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

test('epub：mimetype 打头且未压缩，容器指向 content.opf', () => {
  const result = buildEpub({ title: '执念岛', author: 'ruster', chapters, typography, generatedAt });
  assert.equal(new TextDecoder().decode(result.bytes.slice(0, 4)), 'PK\u0003\u0004');
  assert.equal(result.entries[0], 'mimetype');
  assert.ok(result.entries.includes('META-INF/container.xml'));
  assert.ok(result.entries.includes('OEBPS/content.opf'));

  const raw = textOf(result.bytes);
  const nameLength = result.bytes[26]! | (result.bytes[27]! << 8);
  assert.equal(new TextDecoder().decode(result.bytes.slice(30, 30 + nameLength)), 'mimetype');
  assert.match(raw, /full-path="OEBPS\/content.opf"/);
  assert.match(raw, /application\/epub\+zip/);
});

test('epub：OPF 带 identifier、标题、作者、修改时间与 spine 顺序', () => {
  const result = buildEpub({ title: '执念岛', author: 'ruster', chapters, typography, generatedAt });
  const raw = textOf(result.bytes);
  assert.match(raw, /urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  assert.match(raw, /<dc:title>执念岛<\/dc:title>/);
  assert.match(raw, /<dc:creator id="creator">ruster<\/dc:creator>/);
  assert.match(raw, /<meta property="dcterms:modified">2026-11-29T10:00:00Z<\/meta>/);
  assert.equal(result.spine, 2);
  assert.equal(result.identifier.startsWith('urn:uuid:'), true);
  const spineBlock = raw.slice(raw.indexOf('<spine toc="ncx">'), raw.indexOf('</spine>'));
  assert.match(spineBlock, /chapter-1[\s\S]*chapter-2/);
});

test('epub：导航与章节 XHTML 都有内容，插图标记 remote-resources', () => {
  const result = buildEpub({ title: '执念岛', chapters, typography, generatedAt });
  const raw = textOf(result.bytes);
  assert.match(raw, /<nav epub:type="toc" id="toc">/);
  assert.match(raw, /href="text\/chapter-1\.xhtml"/);
  assert.match(raw, /href="text\/chapter-2\.xhtml"/);
  assert.match(raw, /子时将近，墓园里的风忽然停了。/);
  assert.match(raw, /<img src="https:\/\/example\.test\/cg-1\.png" alt="墓碑下的石阶"\/>/);
  assert.match(raw, /<figcaption>林风按住旧伤<\/figcaption>/);
  assert.match(raw, /media-type="application\/xhtml\+xml" properties="remote-resources"/);
  assert.match(raw, /--typo-indent:2em/);
});

test('epub：标题与正文里的 & < > 会被转义，不破坏 XML', () => {
  const result = buildEpub({
    title: 'A & B <草稿>',
    author: 'me & you',
    chapters: [{ title: '1 < 2', scenes: [{ title: 'a & b', paragraphs: ['x < y > z'] }] }],
    typography,
    generatedAt,
  });
  const raw = textOf(result.bytes);
  assert.match(raw, /<dc:title>A &amp; B &lt;草稿&gt;<\/dc:title>/);
  assert.match(raw, /<dc:creator id="creator">me &amp; you<\/dc:creator>/);
  assert.match(raw, /<p>x &lt; y &gt; z<\/p>/);
  assert.doesNotMatch(raw, /<草稿>/);
});

test('epub：没有章节也产出可解析的空书并给出警告', () => {
  const result = buildEpub({ title: '空稿', chapters: [], typography, generatedAt });
  assert.equal(result.spine, 1);
  assert.ok(result.warnings.some((item) => item.includes('没有章节')));
  assert.match(textOf(result.bytes), /<dc:title>空稿<\/dc:title>/);
});

test('epub：空场景与非 http 插图各自报警', () => {
  const empty = buildEpub({
    title: '空场',
    chapters: [{ title: '第 1 章', scenes: [] }],
    typography,
    generatedAt,
  });
  assert.ok(empty.warnings.some((item) => item.includes('没有场景')));

  const second = buildEpub({
    title: '本地图',
    chapters: [{ title: '第 1 章', scenes: [{ title: '室内', paragraphs: ['一句话。'], image: { url: 'assets/a.png' } }] }],
    typography,
    generatedAt,
  });
  assert.ok(second.warnings.some((item) => item.includes('不是 http(s) 地址')));
  assert.match(textOf(second.bytes), /<img src="assets\/a\.png"/);
});
