/**
 * core/epub —— 单章/多章的 EPUB 3 构建
 *
 * 复用同一张 StoryGraph 派生的章节结构，不复制正文；排版来自 core/typography，
 * 打包复用 core/zip（store 模式），因此浏览器和命令行都能直接生成 .epub。
 *
 * 产出：mimetype、META-INF/container.xml、content.opf、nav.xhtml、toc.ncx、
 * style.css、text/chapter-N.xhtml。传入 `assets` 时图片内嵌进 `OEBPS/images/`，
 * 未提供的图片退回远程引用并在 OPF 标记 remote-resources。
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

/** 已下载好的插图/封面字节；url 用于和场景里的 image.url 对齐。 */
export interface EpubAsset {
  url: string;
  /** 写入 OEBPS/images/ 的文件名，需带扩展名 */
  name: string;
  mime: string;
  bytes: Uint8Array;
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
  /** 可内嵌的图片；没命中的图片保持远程引用 */
  assets?: EpubAsset[];
  /** 封面；同时写入 cover.xhtml 与 cover-image 属性 */
  cover?: EpubAsset;
}

export interface EpubCheckIssue {
  code: string;
  level: 'error' | 'warn';
  message: string;
}

export interface EpubCheck {
  schema: 'novel-creator/epub-check@1';
  ok: boolean;
  errors: number;
  warnings: number;
  issues: EpubCheckIssue[];
}

export interface EpubResult {
  schema: typeof EPUB_SCHEMA;
  bytes: Uint8Array<ArrayBuffer>;
  entries: string[];
  spine: number;
  warnings: string[];
  modified: string;
  identifier: string;
  embedded: number;
  remote: number;
  check: EpubCheck;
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

function figureHtml(image: EpubImageRef | undefined, resolve: (url: string) => string): string {
  if (!image) return '';
  const alt = escapeXml(image.alt ?? image.caption ?? '插图');
  const caption = image.caption ? `<figcaption>${escapeXml(image.caption)}</figcaption>` : '';
  return `<figure><img src="${escapeXml(resolve(image.url))}" alt="${alt}"/>${caption}</figure>`;
}

function chapterXhtml(
  chapter: EpubChapter,
  index: number,
  language: string,
  resolve: (url: string) => string,
): string {
  const scenes = chapter.scenes
    .map((scene, sceneIndex) => {
      const heading = sceneIndex === 0 ? 'h1' : 'h2';
      return `<section class="scene${sceneIndex % 2 === 1 ? ' alt' : ''}">
<${heading}>${escapeXml(scene.title)}</${heading}>
${scene.paragraphs.map(paragraphHtml).join('\n')}
${figureHtml(scene.image, resolve)}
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
  images?: EpubAsset[];
  cover?: EpubAsset;
  remoteChapters?: boolean[];
}): string {
  const images = options.images ?? [];
  const remoteChapters = options.remoteChapters ?? [];
  const items = options.chapters
    .map((chapter, index) => {
      const remote = remoteChapters[index] ? ' properties="remote-resources"' : '';
      return `<item id="chapter-${index + 1}" href="text/chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"${remote}/>`;
    })
    .join('\n');
  const coverItem = options.cover
    ? `\n<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>`
    : '';
  const imageItems = images
    .map(
      (asset, index) =>
        `<item id="img-${index + 1}" href="images/${escapeXml(asset.name)}" media-type="${asset.mime}"${options.cover && asset.name === options.cover.name ? ' properties="cover-image"' : ''}/>`,
    )
    .join('\n');
  const spine = [
    ...(options.cover ? ['<itemref idref="cover-page"/>'] : []),
    ...options.chapters.map((_chapter, index) => `<itemref idref="chapter-${index + 1}"/>`),
  ].join('\n');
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
<item id="css" href="style.css" media-type="text/css"/>${coverItem}
${imageItems}
${items}
</manifest>
<spine toc="ncx">
${spine}
</spine>
</package>`;
}

function coverXhtml(options: { title: string; language: string; cover: EpubAsset }): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${options.language}" lang="${options.language}">
<head><meta charset="utf-8"/><title>封面</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body epub:type="cover">
<div class="cover"><img src="images/${escapeXml(options.cover.name)}" alt="${escapeXml(options.title)}"/></div>
</body>
</html>`;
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
.cover{margin:0;padding:0;text-align:center}
.cover img{width:100%;height:auto;display:block}
`;
}

type EpubEntry = { name: string; content: string | Uint8Array };

function attributeOf(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match?.[1] ?? '';
}

/**
 * 结构自检：模拟 epubcheck 的硬性项，不联网、不校验 XHTML 语法细节。
 * 覆盖 mimetype 首条、container 指向、manifest 唯一 id、spine 引用、资源存在性、
 * remote-resources 声明与 dcterms:modified。
 */
export function validateEpub(entries: EpubEntry[]): EpubCheck {
  const issues: EpubCheckIssue[] = [];
  const add = (code: string, level: 'error' | 'warn', message: string): void => {
    issues.push({ code, level, message });
  };
  const textOf = (name: string): string | undefined => {
    const entry = entries.find((item) => item.name === name);
    return entry && typeof entry.content === 'string' ? entry.content : undefined;
  };
  const has = (name: string): boolean => entries.some((item) => item.name === name);

  if (entries[0]?.name !== 'mimetype') add('mimetype.first', 'error', 'mimetype 必须是第一个条目');
  if (textOf('mimetype') !== 'application/epub+zip') add('mimetype.value', 'error', 'mimetype 内容不是 application/epub+zip');

  const container = textOf('META-INF/container.xml');
  if (!container) {
    add('container.missing', 'error', '缺少 META-INF/container.xml');
  } else {
    const fullPath = /full-path="([^"]+)"/.exec(container)?.[1];
    if (!fullPath) add('container.path', 'error', 'container.xml 没有 full-path');
    else if (!has(fullPath)) add('container.path', 'error', `container.xml 指向的 ${fullPath} 不存在`);
  }

  const opf = textOf('OEBPS/content.opf');
  if (!opf) {
    add('opf.missing', 'error', '缺少 content.opf');
    const errors = issues.filter((item) => item.level === 'error').length;
    return { schema: 'novel-creator/epub-check@1', ok: errors === 0, errors, warnings: 0, issues };
  }

  if (!/<meta property="dcterms:modified">/.test(opf)) add('opf.modified', 'warn', '缺少 dcterms:modified');
  if (!/<item[^>]*properties="nav"/.test(opf)) add('opf.nav', 'error', 'manifest 里没有 nav 文档');

  const items = [...opf.matchAll(/<item\b[^>]*\/>/g)].map((match) => match[0]);
  const ids = items.map((item) => attributeOf(item, 'id'));
  const duplicated = ids.filter((id, index) => id && ids.indexOf(id) !== index);
  if (duplicated.length > 0) add('manifest.duplicate', 'error', `manifest id 重复：${[...new Set(duplicated)].join(', ')}`);

  items.forEach((item) => {
    const href = attributeOf(item, 'href');
    if (!href) return;
    if (!has(`OEBPS/${href}`)) add('manifest.href', 'error', `manifest 引用的 ${href} 不在包里`);
  });

  const spineBlock = /<spine\b[^>]*>([\s\S]*?)<\/spine>/.exec(opf)?.[1] ?? '';
  const idrefs = [...spineBlock.matchAll(/<itemref[^>]*idref="([^"]+)"/g)].map((match) => match[1]!);
  idrefs.forEach((idref) => {
    if (!ids.includes(idref)) add('spine.idref', 'error', `spine 引用的 ${idref} 不在 manifest 里`);
  });

  const remoteIds = new Set(
    items
      .filter((item) => attributeOf(item, 'properties').includes('remote-resources'))
      .map((item) => attributeOf(item, 'id')),
  );
  items
    .filter((item) => attributeOf(item, 'media-type') === 'application/xhtml+xml')
    .forEach((item) => {
      const href = attributeOf(item, 'href');
      const id = attributeOf(item, 'id');
      const body = textOf(`OEBPS/${href}`);
      if (!body) return;
      if (/src="https?:/.test(body) && !remoteIds.has(id)) {
        add('xhtml.remote', 'warn', `${href} 引用远程图片但没声明 remote-resources`);
      }
    });

  const errors = issues.filter((item) => item.level === 'error').length;
  const warnings = issues.filter((item) => item.level === 'warn').length;
  return { schema: 'novel-creator/epub-check@1', ok: errors === 0, errors, warnings, issues };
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
  });

  const assetByUrl = new Map<string, EpubAsset>((options.assets ?? []).map((asset) => [asset.url, asset]));
  const used = new Map<string, EpubAsset>();
  let embedded = 0;
  let remote = 0;
  const resolve = (url: string): string => {
    const asset = assetByUrl.get(url);
    if (asset) {
      used.set(asset.name, asset);
      embedded += 1;
      return `images/${asset.name}`;
    }
    remote += 1;
    if (!/^https?:/i.test(url)) warnings.push(`插图 ${url} 既没有内嵌也不是 http(s) 地址，阅读器可能无法加载。`);
    return url;
  };

  const chapterTexts = chapters.map((chapter, index) => chapterXhtml(chapter, index, language, resolve));
  const remoteChapters = chapterTexts.map((html) => /src="https?:/.test(html));

  if (options.cover) used.set(options.cover.name, options.cover);
  const images = [...used.values()];

  const identifier = bookIdentifier(options.title, chapters.length);
  const modified = modifiedStamp(generatedAt);
  const entries: EpubEntry[] = [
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
        ...(images.length > 0 ? { images } : {}),
        ...(options.cover ? { cover: options.cover } : {}),
        remoteChapters,
      }),
    },
    { name: 'OEBPS/nav.xhtml', content: navXhtml(options.title, chapters, language) },
    { name: 'OEBPS/toc.ncx', content: ncx(options.title, chapters, identifier) },
    { name: 'OEBPS/style.css', content: epubStyle(options.typography) },
    ...(options.cover ? [{ name: 'OEBPS/cover.xhtml', content: coverXhtml({ title: options.title, language, cover: options.cover }) }] : []),
    ...chapters.map((_chapter, index) => ({
      name: `OEBPS/text/chapter-${index + 1}.xhtml`,
      content: chapterTexts[index]!,
    })),
    ...images.map((asset) => ({ name: `OEBPS/images/${asset.name}`, content: asset.bytes })),
  ];

  return {
    schema: EPUB_SCHEMA,
    bytes: buildZip(entries, generatedAt),
    entries: entries.map((entry) => entry.name),
    spine: chapters.length,
    warnings,
    modified,
    identifier,
    embedded,
    remote,
    check: validateEpub(entries),
  };
}
