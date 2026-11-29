/**
 * 验收：排版规格 + EPUB 3 产物
 * 用法：npm run accept:epub
 *
 * 检查五件事：
 *   1. 同一份 StoryGraph 能同时出 TXT/MD/HTML/EPUB，正道只有一条；
 *   2. EPUB 的 mimetype 是第一个未压缩条目，container 指向 content.opf；
 *   3. 排版规格（字号/行高/版心/缩进/图注）进了 style.css 与 chapters；
 *   4. 印刷预设与网页预设在 @page、图注位置上确实不同；
 *   5. 产物写盘后能读出章节数与字节数，便于人工导入阅读器复验。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildFormatExport } from '../src/core/format-export.ts';
import { defaultFormatProfiles } from '../src/core/format-settings.ts';
import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';
import { describeTypography, resolveTypography, typographyFindings } from '../src/core/typography.ts';

const OUT = join(process.cwd(), 'accept-out');
const at = 1_700_000_000_000;

const image = (id: string, role: NonNullable<MediaAsset['role']>, prompt: string): MediaAsset => ({
  id,
  kind: 'image',
  url: `https://example.test/${id}.png`,
  mime: 'image/png',
  provider: 'seedream',
  model: 'seedream-5',
  prompt,
  role,
  createdAt: at,
});

const story: StoryGraph = {
  version: '1.0',
  entry: 's1',
  scenes: [
    {
      id: 's1',
      title: '墓碑前',
      content: '子时将近，墓园里的风忽然停了。\n苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。\n林风数着脚下的青砖，第七块是空的。',
      media: [image('bg1', 'background', '午夜墓园，冷雾，低机位')],
    },
    {
      id: 's2',
      title: '地下敲击',
      content: '墓碑下传来第二声敲击。\n林风按住左臂旧伤，听见泥土深处有东西在翻身。\n第三声之前，他必须决定要不要回应。',
      media: [image('bg2', 'illustration', '墓碑下的石阶，油灯光')],
    },
    {
      id: 's3',
      title: '门后',
      content: '铜镜照向门缝。\n门后没有路，只有一片正在呼吸的黑暗。\n苏婉婉说：别回头，它在等我们先眨眼。',
      media: [image('bg3', 'illustration', '门后的深渊，微弱冷光')],
    },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'auto' },
    { id: 'e2', from: 's2', to: 's3', kind: 'auto' },
  ],
};

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`失败：${message}`);
  console.log(`  ✓ ${message}`);
}

async function main(): Promise<void> {
  const profiles = defaultFormatProfiles();
  profiles.text.values['typoPreset'] = 'print';
  profiles.text.values['dropCap'] = true;
  const generatedAt = new Date('2026-11-29T10:00:00Z');

  const text = buildFormatExport(story, '第 1 夜 · 墓碑试炼', 'text', { profiles, generatedAt });
  const illustrated = buildFormatExport(story, '第 1 夜 · 墓碑试炼', 'illustrated', { profiles, generatedAt });

  // 1×1 PNG，用来验证“下载后内嵌”这条路
  const png = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF/1wN5SgAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  const embeddedAsset = { url: 'https://example.test/bg1.png', name: 'cover.png', mime: 'image/png', bytes: png };
  const offline = buildFormatExport(story, '第 1 夜 · 墓碑试炼', 'illustrated', {
    profiles,
    generatedAt,
    epubAssets: [embeddedAsset],
    epubCover: embeddedAsset,
  });

  console.log('文本形态：');
  const names = text.files.map((file) => file.name);
  check(names.some((name) => name.endsWith('.txt')), `文件清单 ${names.join(' / ')}`);
  check(names.some((name) => name.endsWith('.epub')), '带 EPUB 产物');

  const epub = text.files.find((file) => file.name.endsWith('.epub'))!;
  const bytes = epub.bytes!;
  check(new TextDecoder().decode(bytes.slice(0, 2)) === 'PK', 'EPUB 是 ZIP 容器');
  const nameLength = bytes[26]! | (bytes[27]! << 8);
  check(new TextDecoder().decode(bytes.slice(30, 30 + nameLength)) === 'mimetype', 'mimetype 是第一个条目');

  const raw = new TextDecoder().decode(bytes);
  check(/full-path="OEBPS\/content\.opf"/.test(raw), 'container.xml 指向 content.opf');
  check(/<dc:title>第 1 夜 · 墓碑试炼<\/dc:title>/.test(raw), 'OPF 写入书名');
  check((raw.match(/<itemref /g) ?? []).length === 1, 'spine 单章');
  check(/子时将近，墓园里的风忽然停了。/.test(raw), '正文进入 XHTML');
  check(/--typo-indent:2em/.test(raw), 'style.css 带缩进变量');

  const printSpec = resolveTypography(profiles.text, 'print');
  const webSpec = resolveTypography(profiles.text, 'web');
  check(printSpec.captionStyle === 'below' && webSpec.captionStyle === 'overlay', '印刷图注在下、网页图注压图');
  check(printSpec.pageMarginMm === 18 && webSpec.pageMarginMm === 0, '印刷有 18mm 页边距');
  console.log(`  排版：${describeTypography(printSpec)}`);
  const findings = typographyFindings(printSpec);
  console.log(`  提示：${findings.length === 0 ? '无' : findings.map((item) => item.message).join('；')}`);

  const illusEpub = illustrated.files.find((file) => file.name.endsWith('.epub'))!;
  const illusRaw = new TextDecoder().decode(illusEpub.bytes!);
  check(/properties="remote-resources"/.test(illusRaw), '富文本 EPUB 标记远程插图');
  check(/<figcaption>/.test(illusRaw), '插图带图注');

  console.log('离线版（内嵌插图 + 封面）：');
  const offlineEpub = offline.files.find((file) => file.name.endsWith('.epub'))!;
  const offlineRaw = new TextDecoder().decode(offlineEpub.bytes!);
  check(offlineRaw.includes('OEBPS/images/cover.png'), '插图写入 OEBPS/images/');
  check(/<img src="images\/cover\.png"/.test(offlineRaw), 'XHTML 改用本地相对路径');
  check(/properties="cover-image"/.test(offlineRaw), '封面声明 cover-image');
  check(offlineRaw.includes('OEBPS/cover.xhtml'), '生成 cover.xhtml');
  check((offlineRaw.match(/images\/cover\.png/g) ?? []).length >= 2, '插图与封面都指向本地资源');
  check(offlineEpub.bytes!.length > illusEpub.bytes!.length, '内嵌后体积增大');
  const offlineCheck = offline.files.find((file) => file.name.endsWith('-epub-check.json'))!;
  const checkReport = JSON.parse(offlineCheck.content) as { ok: boolean; errors: number; warnings: number };
  check(checkReport.ok && checkReport.errors === 0, `结构自检通过（警告 ${checkReport.warnings}）`);

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, '墓碑试炼-text.epub'), Buffer.from(bytes));
  await writeFile(join(OUT, '墓碑试炼-illustrated.epub'), Buffer.from(illusEpub.bytes!));
  await writeFile(join(OUT, '墓碑试炼-offline.epub'), Buffer.from(offlineEpub.bytes!));
  await writeFile(join(OUT, '墓碑试炼-epub-check.json'), offlineCheck.content);
  console.log(`\n产物：${OUT}`);
  console.log(`  墓碑试炼-text.epub        ${(bytes.length / 1024).toFixed(1)} KB`);
  console.log(`  墓碑试炼-illustrated.epub ${(illusEpub.bytes!.length / 1024).toFixed(1)} KB`);
  console.log(`  墓碑试炼-offline.epub     ${(offlineEpub.bytes!.length / 1024).toFixed(1)} KB`);
  console.log('\nPASS');
}

await main();
