/**
 * core/epub —— 单章/多章的 EPUB 3 构建
 *
 * 复用同一张 StoryGraph 派生的章节结构，不复制正文；排版来自 core/typography，
 * 打包复用 core/zip（store 模式），因此浏览器和命令行都能直接生成 .epub。
 *
 * 产出：mimetype、META-INF/container.xml、content.opf、nav.xhtml、toc.ncx、
 * style.css、text/chapter-N.xhtml。图片仍引用原始媒体 URL，并在 OPF 里标记
 * remote-resources，保证阅读器知道要去网上取图。
 */

import { buildZip } from './zip.ts';
import { typographyCss, type TypographySpec } from './typography.ts';

export const EPUB_SCHEMA = 'novel-creator/epub@1';

export interface EpubImageRef {
  url: string;
  alt?: string;
  caption?: string;
}

export interface EpubScene {
  title: string;
  paragraphs: string[];
  image?: EpubImageRef;
}

export interface EpubChapter {
  title: string;
  scenes: EpubScene[];
}

export interface EpubOptions {
  title: string;
  author?: string;
  language?: string;
  chapters: EpubChapter[];
  typography: TypographySpec;
  generatedAt?: Date;
  /** 系列名，写入 meta belongs-to-collection */
  series?: string;
}

export interface EpubResult {
  schema: typeof EPUB_SCHEMA;
  bytes: Uint8Array<ArrayBuffer>;
  entries: string[];
  spine: number;
  warnings: string[];
  modified: string;
  identifier: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hashHex(seed: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function bookIdentifier(title: string, total: number): string {
  const raw = `${hashHex(`title:${title}`)}${hashHex(`size:${total}`)}${hashHex(`v:${EPUB_SCHEMA}`)}${hashHex(title)}`;
  return `urn:uuid:${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20, 32)}`;
}

function modifiedStamp(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function paragraphHtml(text: string): string {
  return `<p>${escapeXml(text)}</p>`;
}

function figureHtml(image: EpubImageRef | undefined): string {
  if (!image) return '';
  const alt = escapeXml(image.alt ?? image.caption ?? '插图');
  const caption = image.caption ? `<figcaption>${escapeXml(image.caption)}</figcaption>` : '';
  return `<figure><img src="${escapeXml(image.url)}" alt="${alt}"/>${caption}</figure>`;
}

function chapterXhtml(chapter: EpubChapter, index: number, language: string): string {
  const scenes = chapter.scenes
    .map((scene, sceneIndex) => {
      const heading = sceneIndex === 0 ? 'h1' : 'h2';
      return `<section class="scene${sceneIndex % 2 === 1 ? ' alt' : ''}">
<${heading}>${escapeXml(scene.title)}</${heading}>
${scene.paragraphs.map(paragraphHtml).join('\n')}
${figureHtml(scene.image)}
</section>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(chapter.title)}</title>
<link rel="stylesheet" type="text/css" href="../style.css"/>
</head>
<body>
<article class="page" id="chapter-${index + 1}">
${scenes}
</article>
</body>
</html>`;
}

function navXhtml(title: string, chapters: EpubChapter[], language: string): string {
  const items = chapters
    .map(
      (chapter, index) =>
        `<li><a href="text/chapter-${index + 1}.xhtml">${escapeXml(chapter.title || `第 ${index + 1} 章`)}</a></li>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">
<head><meta charset="utf-8"/><title>${escapeXml(title)} · 目录</title></head>
<body>
<nav epub:type="toc" id="toc">
<h1>目录</h1>
<ol>
${items}
</ol>
</nav>
<nav epub:type="landmarks" hidden="hidden">
<ol><li><a epub:type="bodymatter" href="text/chapter-1.xhtml">正文</a></li></ol>
</nav>
</body>
</html>`;
}

function ncx(title: string, chapters: EpubChapter[], identifier: string): string {
  const points = chapters
    .map(
      (chapter, index) => `<navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">
<navLabel><text>${escapeXml(chapter.title || `第 ${index + 1} 章`)}</text></navLabel>
<content src="text/chapter-${index + 1}.xhtml"/>
</navPoint>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head>
<meta name="dtb:uid" content="${identifier}"/>
<meta name="dtb:depth" content="1"/>
<meta name="dtb:totalPageCount" content="0"/>
<meta name="dtb:maxPageNumber" content="0"/>
</head>
<docTitle><text>${escapeXml(title)}</text></docTitle>
<navMap>
${points}
</navMap>
</ncx>`;
}

function contentOpf(options: {
  title: string;
  author: string;
  language: string;
  chapters: EpubChapter[];
  identifier: string;
  modified: string;
  series?: string;
}): string {
  const items = options.chapters
    .map((chapter, index) => {
      const remote = chapter.scenes.some((scene) => scene.image) ? ' properties="remote-resources"' : '';
      return `<item id="chapter-${index + 1}" href="text/chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"${remote}/>`;
    })
    .join('\n');
  const spine = options.chapters.map((_chapter, index) => `<itemref idref="chapter-${index + 1}"/>`).join('\n');
  const series = options.series
    ? `\n<meta property="belongs-to-collection" id="series">${escapeXml(options.series)}</meta>\n<meta refines="#series" property="collection-type">series</meta>`
    : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${options.language}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${options.identifier}</dc:identifier>
<dc:title>${escapeXml(options.title)}</dc:title>
<dc:creator id="creator">${escapeXml(options.author)}</dc:creator>
<dc:language>${options.language}</dc:language>
<meta property="dcterms:modified">${options.modified}</meta>
<meta name="generator" content="Novel Creator"/>
${series}
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${items}
</manifest>
<spine toc="ncx">
${spine}
</spine>
</package>`;
}

function containerXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>`;
}

function epubStyle(typography: TypographySpec): string {
  return `${typographyCss(typography)}
html,body{margin:0;padding:0;background:#fff;color:#26211a}
body{font-family:var(--typo-font);padding:0 4%}
.page{margin:0 auto}
h1,h2{font-weight:600;letter-spacing:.5px}
section.scene{margin:0 0 2em}
`;
}

export function buildEpub(options: EpubOptions): EpubResult {
  const generatedAt = options.generatedAt ?? new Date();
  const language = options.language ?? 'zh-CN';
  const author = options.author ?? 'Unknown';
  const chapters = options.chapters.length > 0 ? options.chapters : [{ title: options.title, scenes: [] }];
  const warnings: string[] = [];
  if (options.chapters.length === 0) warnings.push('没有章节，已生成一本只有扉页的空书。');
  chapters.forEach((chapter, index) => {
    if (chapter.scenes.length === 0) warnings.push(`第 ${index + 1} 章《${chapter.title}》没有场景。`);
    chapter.scenes.forEach((scene) => {
      if (scene.image?.url && !/^https?:/i.test(scene.image.url)) {
        warnings.push(`第 ${index + 1} 章《${chapter.title}》的插图不是 http(s) 地址，阅读器可能无法加载。`);
      }
    });
  });

  const identifier = bookIdentifier(options.title, chapters.length);
  const modified = modifiedStamp(generatedAt);
  const entries: Array<{ name: string; content: string }> = [
    { name: 'mimetype', content: 'application/epub+zip' },
    { name: 'META-INF/container.xml', content: containerXml() },
    {
      name: 'OEBPS/content.opf',
      content: contentOpf({
        title: options.title,
        author,
        language,
        chapters,
        identifier,
        modified,
        ...(options.series ? { series: options.series } : {}),
      }),
    },
    { name: 'OEBPS/nav.xhtml', content: navXhtml(options.title, chapters, language) },
    { name: 'OEBPS/toc.ncx', content: ncx(options.title, chapters, identifier) },
    { name: 'OEBPS/style.css', content: epubStyle(options.typography) },
    ...chapters.map((chapter, index) => ({
      name: `OEBPS/text/chapter-${index + 1}.xhtml`,
      content: chapterXhtml(chapter, index, language),
    })),
  ];

  return {
    schema: EPUB_SCHEMA,
    bytes: buildZip(entries, generatedAt),
    entries: entries.map((entry) => entry.name),
    spine: chapters.length,
    warnings,
    modified,
    identifier,
  };
}
