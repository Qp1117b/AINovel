/**
 * core/format-export —— 六形态的成品导出
 *
 * 与预览不同，这里产出可交付文件：文本 TXT/Markdown/HTML、有图 HTML、
 * 互动小说单文件 HTML、WebGAL 脚本、视频 SRT/渲染清单、Godot 工程骨架。
 * 所有导出都读同一张 StoryGraph，不复制剧情。
 */

import type { MediaAsset } from './media.ts';
import {
  defaultFormatProfiles,
  profileBool,
  profileNumber,
  profileText,
  type FormatProfiles,
} from './format-settings.ts';
import { parseGalgameBeats } from './galgame-stage.ts';
import { resolveGalgameSfx } from './galgame-timeline.ts';
import { buildGalgameLayout } from './galgame-layout.ts';
import {
  mainlineScenes,
  type ChapterFormat,
  type StoryEffect,
  type StoryGraph,
  type StoryScene,
} from './story.ts';
import type { StoryValue } from './story-player.ts';
import { buildGameManifest, buildStoryboard, type GameManifest, type StoryboardShot } from './story-export.ts';
import {
  CAMERA_MOVE_LABELS,
  SHOT_SIZE_LABELS,
  SHOT_TRANSITION_LABELS,
  applyShotDirections,
  normalizeShotDirections,
  type ShotDirectionMap,
} from './video-directing.ts';
import { buildVideoAudioPlan } from './video-audio.ts';
import { buildVideoSubtitleCues } from './video-subtitles.ts';
import {
  describeVideoRender,
  resolveVideoRenderSpec,
  videoRenderFfmpegArgs,
  type VideoCodecChoice,
} from './video-render.ts';
import { buildEpub, type EpubAsset, type EpubCheck } from './epub.ts';
import { resolveTypography, typographyCss, describeTypography } from './typography.ts';

export interface ExportFile {
  name: string;
  mime: string;
  content: string;
  /** 二进制产物（如 .epub）；有值时 content 留空 */
  bytes?: Uint8Array;
}

export interface FormatExportBundle {
  format: ChapterFormat;
  title: string;
  files: ExportFile[];
  notes: string[];
}

export interface FormatExportQuality {
  score: number;
  status: string;
  passed: boolean;
  minScore: number;
  allowedStatuses: string[];
  repairs?: Array<{
    checkId: string;
    label: string;
    priority: number;
    action: string;
  }>;
}

export interface FormatExportOptions {
  profiles?: FormatProfiles;
  chapterMedia?: MediaAsset[];
  generatedAt?: Date;
  /** 导出时的质量门禁快照；写入 export.json，便于区分正式版与试玩版 */
  quality?: FormatExportQuality;
  /** 视频逐镜调度；只影响 video 形态 */
  shotDirections?: ShotDirectionMap | undefined;
  /** 已下载的插图字节，用于把 EPUB 做成离线可读；命不中的图片保持远程引用 */
  epubAssets?: EpubAsset[] | undefined;
  /** EPUB 封面 */
  epubCover?: EpubAsset | undefined;
}

const IMAGE_ROLES = new Set(['illustration', 'background', 'cg']);

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function paragraphs(text: string): string[] {
  const blocks = text.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  return blocks.length > 0 ? blocks : ['本场景还没有正文。'];
}

function slugify(value: string): string {
  return (
    value
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'chapter'
  );
}

function safeId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_');
}

function assetsOf(scene: StoryScene, chapterMedia: MediaAsset[] = []): MediaAsset[] {
  return [...(scene.media ?? []), ...chapterMedia];
}

function imageOf(scene: StoryScene, chapterMedia: MediaAsset[] = []): MediaAsset | undefined {
  return assetsOf(scene, chapterMedia).find(
    (asset) => asset.kind === 'image' && IMAGE_ROLES.has(asset.role ?? 'illustration'),
  );
}

function backgroundOf(scene: StoryScene, chapterMedia: MediaAsset[] = []): MediaAsset | undefined {
  const assets = assetsOf(scene, chapterMedia);
  return (
    assets.find((asset) => asset.kind === 'image' && asset.role === 'background') ??
    assets.find((asset) => asset.kind === 'image' && asset.role === 'illustration')
  );
}

function cgOf(scene: StoryScene): MediaAsset | undefined {
  return (scene.media ?? []).find((asset) => asset.kind === 'image' && asset.role === 'cg');
}

function standingsOf(scene: StoryScene, chapterMedia: MediaAsset[] = []): MediaAsset[] {
  return assetsOf(scene, chapterMedia)
    .filter((asset) => asset.kind === 'image' && asset.role === 'standing')
    .slice(0, 3);
}

function audioOf(scene: StoryScene, chapterMedia: MediaAsset[] = [], roles: string[] = []): MediaAsset | undefined {
  return assetsOf(scene, chapterMedia).find(
    (asset) => asset.kind === 'audio' && roles.includes(asset.role ?? ''),
  );
}

function extensionOf(asset: MediaAsset): string {
  const byMime: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  };
  if (byMime[asset.mime]) return byMime[asset.mime]!;
  const match = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(asset.url);
  return (match?.[1] ?? 'bin').toLowerCase();
}

function assetFileName(prefix: string, scene: StoryScene, asset: MediaAsset, index: number): string {
  return `${prefix}_${safeId(scene.id)}_${index + 1}.${extensionOf(asset)}`;
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function documentHtml(title: string, style: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Novel Creator">
<title>${escapeHtml(title)}</title>
<style>${style}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function textCss(profile: FormatProfiles['text'], extra = ''): string {
  const typo = resolveTypography(profile);
  return `
:root{--page:${typo.measurePx}px;--ink:#26211a;--muted:#756c5f;--paper:#fffaf0;--accent:#9a6b3f}
*{box-sizing:border-box}
html{background:#eee7db}
body{margin:0;color:var(--ink);font-family:var(--typo-font);-webkit-font-smoothing:antialiased}
.page{width:min(var(--page),calc(100% - 40px));margin:36px auto;padding:56px 60px 48px;background:var(--paper);box-shadow:0 22px 70px rgba(60,45,28,.18);border:1px solid #e3d7c3}
.eyebrow{color:var(--accent);font-family:system-ui,sans-serif;font-size:10px;letter-spacing:3px;text-transform:uppercase}
h1{margin:12px 0 8px;font-weight:600}
.byline{color:var(--muted);font-family:system-ui,sans-serif;font-size:11px;letter-spacing:1px}
.rule{height:1px;margin:26px 0 28px;background:linear-gradient(90deg,var(--accent),transparent)}
.scene{margin:0 0 34px}
h2{margin:0 0 14px;font-weight:600;letter-spacing:.5px}
.endmark{margin-top:36px;text-align:center;color:var(--accent);font-family:system-ui,sans-serif;font-size:10px;letter-spacing:4px}
footer{margin-top:34px;padding-top:14px;border-top:1px solid #e7dccb;color:#938776;font-family:system-ui,sans-serif;font-size:9px;line-height:1.6}
${typographyCss(typo)}
${extra}`;
}

function epubBytes(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  chapterMedia: MediaAsset[],
  generatedAt: Date,
  withImages: boolean,
  epubAssets: EpubAsset[] = [],
  epubCover?: EpubAsset,
): { bytes: Uint8Array; typography: ReturnType<typeof resolveTypography>; check: EpubCheck; warnings: string[] } {
  const typo = resolveTypography(profiles.illustrated, 'epub');
  const result = buildEpub({
    ...(epubAssets.length > 0 ? { assets: epubAssets } : {}),
    ...(epubCover ? { cover: epubCover } : {}),
    title,
    author: 'Novel Creator',
    chapters: [
      {
        title,
        scenes: mainlineScenes(graph).map((scene) => {
          const image = withImages ? imageOf(scene, chapterMedia) : undefined;
          return {
            title: scene.title,
            paragraphs: paragraphs(scene.content),
            ...(image
              ? {
                  image: {
                    url: image.url,
                    alt: scene.title,
                    ...(profileBool(profiles.illustrated, 'showCaption', true) && image.prompt
                      ? { caption: image.prompt }
                      : {}),
                  },
                }
              : {}),
          };
        }),
      },
    ],
    typography: typo,
    generatedAt,
  });
  return { bytes: result.bytes, typography: typo, check: result.check, warnings: result.warnings };
}

/* ------------------------------------------------------------------ text */

function buildTextExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  generatedAt: Date,
  epubAssets: EpubAsset[] = [],
  epubCover?: EpubAsset,
): FormatExportBundle {
  const scenes = mainlineScenes(graph);
  const slug = slugify(title);
  const txt = [
    title,
    '',
    ...scenes.flatMap((scene, index) => [
      `【${index + 1}】${scene.title}`,
      '',
      ...paragraphs(scene.content),
      '',
    ]),
    '—— 本章完 ——',
  ].join('\n');

  const markdown = [
    `# ${title}`,
    '',
    ...scenes.flatMap((scene, index) => [`## ${index + 1}. ${scene.title}`, '', ...paragraphs(scene.content), '']),
    '---',
    '',
    '本章完。',
  ].join('\n');

  const body = `<article class="page">
  <header>
    <div class="eyebrow">Novel Creator · Text Edition</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="byline">${scenes.length} 场景 · ${scenes.reduce((sum, scene) => sum + scene.content.replace(/\s/g, '').length, 0)} 字</div>
    <div class="rule"></div>
  </header>
  ${scenes
    .map(
      (scene, index) => `<section class="scene">
    <h2>${String(index + 1).padStart(2, '0')} · ${escapeHtml(scene.title)}</h2>
    ${paragraphs(scene.content).map((part) => `<p>${escapeHtml(part)}</p>`).join('\n    ')}
  </section>`,
    )
    .join('\n  ')}
  <div class="endmark">本章完</div>
  <footer>由 Novel Creator 导出 · ${generatedAt.toLocaleString('zh-CN')} · 文本形态取主线路线</footer>
</article>`;

  const epub = epubBytes(graph, title, profiles, [], generatedAt, false, epubAssets, epubCover);

  return {
    format: 'text',
    title,
    files: [
      { name: `${slug}.txt`, mime: 'text/plain;charset=utf-8', content: txt },
      { name: `${slug}.md`, mime: 'text/markdown;charset=utf-8', content: markdown },
      { name: `${slug}.html`, mime: 'text/html;charset=utf-8', content: documentHtml(title, textCss(profiles.text), body) },
      { name: `${slug}.epub`, mime: 'application/epub+zip', content: '', bytes: epub.bytes },
      {
        name: `${slug}-epub-check.json`,
        mime: 'application/json',
        content: JSON.stringify({ chapter: title, typography: epub.typography, ...epub.check, epubWarnings: epub.warnings }, null, 2),
      },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · 文本版\n\n- \`${slug}.txt\`：纯文本，适合投稿/归档。\n- \`${slug}.md\`：Markdown，适合文档站/知识库。\n- \`${slug}.html\`：按文本规格排版，浏览器打开可阅读，也可直接打印或另存 PDF。\n- \`${slug}.epub\`：EPUB 3 电子书（目录、导航、排版样式内置），可直接导入微信读书 / Apple Books / Calibre。\n- 规格：${describeTypography(resolveTypography(profiles.text))}。\n`,
      },
    ],
    notes: ['文本形态导出主线路线；分支内容请使用互动、Galgame 或游戏形态。'],
  };
}

/* ------------------------------------------------------------- illustrated */

function buildIllustratedExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  chapterMedia: MediaAsset[],
  generatedAt: Date,
  epubAssets: EpubAsset[] = [],
  epubCover?: EpubAsset,
): FormatExportBundle {
  const scenes = mainlineScenes(graph);
  const slug = slugify(title);
  const illustrated = profiles.illustrated;
  const typo = resolveTypography(illustrated);
  const aspect = profileText(illustrated, 'imageAspect', '16 / 9');
  const fit = profileText(illustrated, 'imageFit', 'cover');
  const showCaption = profileBool(illustrated, 'showCaption', true);
  const captionMode = profileText(illustrated, 'captionDetail', 'provider');
  const text = profiles.text;
  const bodyStyle = `--page:1030px;--aspect:${aspect};`;

  const extraCss = `
.page{--page:1030px}
.scene{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:30px;align-items:center;margin:0 0 42px}
.scene.alt{grid-template-columns:minmax(0,1fr) minmax(0,1.08fr)}
.scene.alt .figure{order:2}
.scene.stacked{grid-template-columns:minmax(0,1fr)}
.scene.stacked .figure{order:0}
.scene.full .figure{margin:0 0 26px}
.figure{position:relative;margin:0;overflow:hidden;border-radius:12px;background:#e9dfd0;border:1px solid #dfd2bd;box-shadow:0 12px 36px rgba(60,45,28,.14)}
.figure img{display:block;width:100%;height:100%;object-fit:${fit}}
.figure .ph{aspect-ratio:var(--aspect);display:flex;align-items:center;justify-content:center;color:#9a8b77;font-family:system-ui,sans-serif;font-size:11px}
.figure figcaption{position:absolute;left:0;right:0;bottom:0;padding:30px 16px 12px;background:linear-gradient(transparent,rgba(20,15,10,.78));color:#f0e7d6;font-family:system-ui,sans-serif}
.figure figcaption b{display:block;font-size:12px}
.figure figcaption small{display:block;margin-top:3px;color:#cfc2ad;font-size:9px}
.copy .kicker{display:block;margin-bottom:6px;color:var(--accent);font-family:system-ui,sans-serif;font-size:9px;letter-spacing:2px}
.copy h2{margin-bottom:10px;font-size:calc(var(--typo-size) * 1.26)}
.copy p{text-indent:var(--typo-indent)}
@media(max-width:820px){.scene,.scene.alt{grid-template-columns:minmax(0,1fr)}.scene.alt .figure{order:0}}
@media print{.scene{grid-template-columns:minmax(0,1fr)}.figure{break-inside:avoid}}
`;
  const html = documentHtml(
    title,
    textCss(text, extraCss),
    `<article class="page" style="${bodyStyle}">
  <header>
    <div class="eyebrow">Novel Creator · Illustrated Edition</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="byline">${scenes.length} 场景 · 图文版 · ${aspect}</div>
    <div class="rule"></div>
  </header>
  ${scenes
    .map((scene, index) => {
      const image = imageOf(scene, chapterMedia);
      const mode =
        typo.figureLayout === 'full'
          ? ' stacked full'
          : typo.figureLayout === 'block'
            ? ' stacked'
            : index % 2 === 1
              ? ' alt'
              : '';
      const caption =
        showCaption && image
          ? `<figcaption><b>${escapeHtml(scene.title)}</b>${captionMode === 'none' ? '' : `<small>${escapeHtml(captionMode === 'prompt' ? image.prompt ?? `${image.provider} · ${image.model}` : `${image.provider} · ${image.model}`)}</small>`}</figcaption>`
          : '';
      return `<section class="scene${mode}">
    <figure class="figure" style="aspect-ratio:${aspect}">
      ${image ? `<img src="${escapeHtml(image.url)}" alt="${escapeHtml(scene.title)}" loading="lazy">` : `<div class="ph" style="aspect-ratio:${aspect}">场景 ${index + 1} · 插图待生成</div>`}
      ${caption}
    </figure>
    <div class="copy">
      <span class="kicker">SCENE ${String(index + 1).padStart(2, '0')}</span>
      <h2>${escapeHtml(scene.title)}</h2>
      ${paragraphs(scene.content).map((part) => `<p>${escapeHtml(part)}</p>`).join('\n      ')}
    </div>
  </section>`;
    })
    .join('\n  ')}
  <div class="endmark">本章完</div>
  <footer>由 Novel Creator 导出 · ${generatedAt.toLocaleString('zh-CN')} · 图片引用原始媒体 URL</footer>
</article>`,
  );

  const assets = scenes.map((scene, index) => ({
    sceneId: scene.id,
    order: index + 1,
    title: scene.title,
    image: imageOf(scene, chapterMedia)?.url ?? null,
  }));

  const epub = epubBytes(graph, title, profiles, chapterMedia, generatedAt, true, epubAssets, epubCover);

  return {
    format: 'illustrated',
    title,
    files: [
      { name: `${slug}-illustrated.html`, mime: 'text/html;charset=utf-8', content: html },
      { name: `${slug}-illustrated.epub`, mime: 'application/epub+zip', content: '', bytes: epub.bytes },
      {
        name: `${slug}-illustrated-epub-check.json`,
        mime: 'application/json',
        content: JSON.stringify({ chapter: title, typography: epub.typography, ...epub.check, epubWarnings: epub.warnings }, null, 2),
      },
      { name: `${slug}-assets.json`, mime: 'application/json', content: JSON.stringify({ schema: 'novel-creator/illustrated-assets@1', chapter: title, settings: { width: illustrated.width, height: illustrated.height, quality: illustrated.quality, detail: illustrated.detail, imageAspect: aspect, imageFit: fit, layout: typo.figureLayout, showCaption, captionDetail: captionMode }, scenes: assets }, null, 2) },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · 图文版\n\n- 打开 \`${slug}-illustrated.html\` 阅读。\n- \`${slug}-illustrated.epub\` 是带插图的 EPUB 3，图片按原 URL 远程引用（OPF 已标记 remote-resources）。\n- 图片默认引用原媒体 URL；若 URL 需要鉴权，先从 \`${slug}-assets.json\` 下载并替换为本地相对路径。\n- 版式参数来自章节形态规格：比例 ${aspect}、裁切 ${fit}、布局 ${typo.figureLayout}、图注 ${showCaption ? '开' : '关'}；排版 ${describeTypography(epub.typography)}。\n`,
      },
    ],
    notes: ['图文 HTML 是可独立分发的单文件，图片为外链引用。'],
  };
}

/* ------------------------------------------------------------- interactive */

function interactiveJs(slug: string, showVariables: boolean, allowBack: boolean): string {
  return `const story = JSON.parse(document.getElementById('story-data').textContent);
const SAVE_KEY = ${JSON.stringify(`novel-creator:${slug}:interactive`)};
const SHOW_VARIABLES = ${showVariables ? 'true' : 'false'};
const ALLOW_BACK = ${allowBack ? 'true' : 'false'};

let state = null;

function parseLiteral(text) {
  const value = String(text || '').trim();
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\\d+(?:\\.\\d+)?$/.test(value)) return Number(value);
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) return value.slice(1, -1);
  return value;
}

function compare(left, operator, right) {
  if (left === undefined) return false;
  if (operator === '==') return left === right;
  if (operator === '!=') return left !== right;
  if (operator === '>') return typeof left === 'number' && typeof right === 'number' && left > right;
  if (operator === '<') return typeof left === 'number' && typeof right === 'number' && left < right;
  if (operator === '>=') return typeof left === 'number' && typeof right === 'number' && left >= right;
  if (operator === '<=') return typeof left === 'number' && typeof right === 'number' && left <= right;
  return false;
}

function evalCondition(condition, variables) {
  const text = String(condition || '').trim();
  if (!text) return true;
  return text.split('||').some(function (group) {
    return group.split('&&').every(function (term) {
      const part = term.trim();
      if (!part) return true;
      const match = /^(!)?\\s*([A-Za-z0-9_\\u4e00-\\u9fa5]+)\\s*(?:(>=|<=|==|!=|>|<)\\s*(.+))?$/.exec(part);
      if (!match) return false;
      const negate = match[1] === '!';
      const left = variables[match[2]];
      const operator = match[3];
      const raw = match[4];
      const result = operator && raw !== undefined ? compare(left, operator, parseLiteral(raw)) : left !== undefined && left !== false && left !== '' && left !== 0;
      return negate ? !result : result;
    });
  });
}

function applyEffects(variables, effects) {
  const next = Object.assign({}, variables);
  (effects || []).forEach(function (effect) {
    if (!effect.variable) return;
    if (effect.op === 'set') next[effect.variable] = effect.value;
    else if (effect.op === 'add') next[effect.variable] = (Number(next[effect.variable]) || 0) + (Number(effect.value) || 0);
    else if (effect.op === 'toggle') next[effect.variable] = !Boolean(next[effect.variable]);
  });
  return next;
}

function reset() {
  const variables = {};
  (story.variables || []).forEach(function (item) { variables[item.id] = item.initial; });
  state = { sceneId: story.entry, variables: variables, visited: [story.entry], history: [] };
  render();
}

function sceneById(id) {
  return story.scenes.find(function (scene) { return scene.id === id; });
}

function imageOf(scene) {
  return (scene.media || []).find(function (asset) {
    return asset.kind === 'image' && ['illustration', 'background', 'cg'].includes(asset.role || 'illustration');
  });
}

function textBlock(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function render() {
  const scene = sceneById(state.sceneId) || story.scenes[0];
  const stage = document.getElementById('stage');
  const imageBox = document.getElementById('scene-media');
  const title = document.getElementById('scene-title');
  const body = document.getElementById('scene-body');
  const variables = document.getElementById('variables');
  const choices = document.getElementById('choices');
  const note = document.getElementById('note');
  imageBox.innerHTML = '';
  variables.innerHTML = '';
  choices.innerHTML = '';
  note.textContent = '';
  if (!scene) { title.textContent = '故事为空'; return; }
  title.textContent = scene.title;
  body.innerHTML = '';
  scene.content.split(/\\n+/).map(function (part) { return part.trim(); }).filter(Boolean).forEach(function (part) {
    body.appendChild(textBlock('p', '', part));
  });
  const image = imageOf(scene);
  if (image) {
    const img = document.createElement('img');
    img.src = image.url;
    img.alt = image.prompt || scene.title;
    img.loading = 'lazy';
    imageBox.appendChild(img);
  }
  if (SHOW_VARIABLES) {
    const items = Object.keys(state.variables);
    if (items.length === 0) variables.appendChild(textBlock('span', 'muted', '本章没有变量'));
    items.forEach(function (key) {
      const row = document.createElement('div');
      row.className = 'var';
      row.appendChild(textBlock('span', '', key));
      row.appendChild(textBlock('b', '', String(state.variables[key])));
      variables.appendChild(row);
    });
  }
  const edges = story.edges.filter(function (edge) { return edge.from === state.sceneId; });
  if (edges.length === 0) {
    const end = document.createElement('div');
    end.className = 'ending';
    end.appendChild(textBlock('b', '', '到达结局'));
    end.appendChild(textBlock('span', '', '本章分支结束 · 已访问 ' + state.visited.length + ' 个场景'));
    const restart = document.createElement('button');
    restart.textContent = '从头开始';
    restart.onclick = reset;
    end.appendChild(restart);
    choices.appendChild(end);
    return;
  }
  edges.forEach(function (edge) {
    const enabled = evalCondition(edge.condition, state.variables);
    const button = document.createElement('button');
    button.className = 'choice';
    button.disabled = !enabled;
    const label = document.createElement('span');
    label.textContent = edge.label || (edge.kind === 'auto' ? '继续' : '选择');
    button.appendChild(label);
    const meta = document.createElement('small');
    meta.textContent = '→ ' + edge.to + (edge.condition ? ' · 条件 ' + edge.condition : '');
    button.appendChild(meta);
    button.onclick = function () {
      if (!evalCondition(edge.condition, state.variables)) return;
      const variablesNext = applyEffects(state.variables, edge.effects);
      state = {
        sceneId: edge.to,
        variables: variablesNext,
        visited: state.visited.indexOf(edge.to) === -1 ? state.visited.concat([edge.to]) : state.visited,
        history: state.history.concat([{ sceneId: state.sceneId, edgeId: edge.id }])
      };
      render();
    };
    choices.appendChild(button);
  });
  if (edges.every(function (edge) { return !evalCondition(edge.condition, state.variables); })) {
    note.textContent = '所有出口条件都不满足，请检查变量或分支。';
  }
}

document.getElementById('restart').onclick = reset;
document.getElementById('save').onclick = function () {
  localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  document.getElementById('note').textContent = '已存档到浏览器';
};
document.getElementById('load').onclick = function () {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) { document.getElementById('note').textContent = '没有本地存档'; return; }
  try {
    state = JSON.parse(raw);
    render();
    document.getElementById('note').textContent = '已读取本地存档';
  } catch (error) {
    document.getElementById('note').textContent = '存档损坏：' + error.message;
  }
};
const back = document.getElementById('back');
if (ALLOW_BACK) {
  back.onclick = function () {
    if (!state.history.length) return;
    const last = state.history[state.history.length - 1];
    state = { sceneId: last.sceneId, variables: state.variables, visited: state.visited, history: state.history.slice(0, -1) };
    render();
  };
} else {
    back.disabled = true;
}

reset();`;
}

function buildInteractiveExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  generatedAt: Date,
): FormatExportBundle {
  const slug = slugify(title);
  const showVariables = profileBool(profiles.interactive, 'showVariables', true);
  const allowBack = profileBool(profiles.interactive, 'allowBack', true);
  const choiceLayout = profileText(profiles.interactive, 'choiceLayout', 'stacked');
  const html = documentHtml(
    title,
    `
:root{--bg:#070a10;--panel:#111722;--line:#263142;--ink:#e7eaf0;--muted:#8490a4;--gold:#d7b06a}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(circle at 50% -20%,#182139,#070a10 55%);color:var(--ink);font-family:'Noto Serif SC','Songti SC',Georgia,serif;min-height:100vh}
.app{width:min(980px,calc(100% - 32px));margin:0 auto;padding:34px 0 44px}
header{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.eyebrow{color:var(--gold);font-family:system-ui,sans-serif;font-size:9px;letter-spacing:3px}
h1{margin:8px 0 0;font-size:26px;font-weight:600}
header small{color:var(--muted);font-family:system-ui,sans-serif;font-size:10px}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:20px;margin-top:20px}
main{min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:22px 24px}
#scene-media img{width:100%;max-height:320px;object-fit:cover;border-radius:9px;display:block;margin-bottom:18px}
#scene-title{margin:0 0 12px;font-size:20px;letter-spacing:.5px}
#scene-body p{margin:0 0 13px;color:#c5cbd8;font-size:14.5px;line-height:1.95;text-align:justify;text-indent:2em}
aside{display:flex;flex-direction:column;gap:12px}
.card{padding:13px;border:1px solid var(--line);border-radius:10px;background:#0b111b}
.card>span{display:block;margin-bottom:8px;color:var(--muted);font-family:system-ui,sans-serif;font-size:9px;letter-spacing:1.5px}
.var{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 0;border-bottom:1px dashed #233044;font-family:system-ui,sans-serif;font-size:10px}
.var:last-child{border-bottom:0}
.var b{color:var(--gold);font-weight:500}
.muted{color:#68748a;font-family:system-ui,sans-serif;font-size:10px}
#choices{margin-top:18px;display:${choiceLayout === 'grid' ? 'grid' : 'flex'};grid-template-columns:repeat(2,minmax(0,1fr));flex-direction:column;gap:8px}
.choice{width:100%;padding:11px 13px;display:flex;flex-direction:column;align-items:flex-start;gap:3px;border-radius:9px;border:1px solid #2b374a;background:#121a27;color:#e5e9f1;text-align:left;cursor:pointer}
.choice:hover:not(:disabled){border-color:#6f86d0;background:#172134}
.choice:disabled{opacity:.45;cursor:not-allowed}
.choice span{font-size:12.5px}
.choice small{color:#7d889b;font-family:system-ui,sans-serif;font-size:9px}
.ending{padding:14px;border-radius:10px;border:1px solid #3a4a3c;background:#0d1712;display:flex;flex-direction:column;gap:6px;align-items:flex-start}
.ending b{color:#8fd3a9}.ending span{color:#7f9385;font-family:system-ui,sans-serif;font-size:10px}
.ending button{margin-top:4px}
footer{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
button{font-family:system-ui,sans-serif;font-size:10px;padding:7px 11px;border-radius:7px;border:1px solid #334155;background:#111927;color:#b8c1cf;cursor:pointer}
button:hover{border-color:#526788;color:#e5eaf3}
#note{min-height:16px;margin-top:10px;color:#b9a47d;font-family:system-ui,sans-serif;font-size:9.5px}
@media(max-width:760px){.layout{grid-template-columns:minmax(0,1fr)}aside{order:-1}#choices{grid-template-columns:minmax(0,1fr)}}
`,
    `<div class="app">
  <header>
    <div><div class="eyebrow">Novel Creator · Interactive Edition</div><h1>${escapeHtml(title)}</h1></div>
    <small>${graph.scenes.length} 场景 / ${graph.edges.length} 条分支</small>
  </header>
  <div class="layout">
    <main>
      <div id="scene-media"></div>
      <h2 id="scene-title">载入中</h2>
      <div id="scene-body"></div>
      <div id="choices"></div>
      <div id="note"></div>
    </main>
    <aside>
      <div class="card" id="variables"><span>变量</span></div>
      <div class="card"><span>存档</span><div class="row"><button id="save">存档</button> <button id="load">读档</button></div></div>
    </aside>
  </div>
  <footer><button id="back">回退</button><button id="restart">重开</button></footer>
</div>
<script id="story-data" type="application/json">${safeJson(graph)}</script>
<script>${interactiveJs(slug, showVariables, allowBack)}</script>`,
  );

  return {
    format: 'interactive',
    title,
    files: [
      { name: `${slug}-interactive.html`, mime: 'text/html;charset=utf-8', content: html },
      { name: `${slug}-story.json`, mime: 'application/json', content: JSON.stringify(graph, null, 2) },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · 互动小说\n\n- 直接打开 \`${slug}-interactive.html\` 即可游玩，无需服务器。\n- 条件、变量、历史回退、浏览器本地存读档均为内置运行时。\n- 选项布局：${choiceLayout}；变量面板：${showVariables ? '显示' : '隐藏'}；回退：${allowBack ? '允许' : '禁用'}。\n- 原始故事图另存为 \`${slug}-story.json\`，可用于二次开发。\n`,
      },
    ],
    notes: ['互动 HTML 不依赖后端；图片与音频仍引用原媒体 URL。'],
  };
}

/* ---------------------------------------------------------------- galgame */

function webGalValue(value: StoryValue): string {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function webGalCondition(condition: string): string {
  return condition.replace(
    /(^|\s|&&|\|\|)!(?!=)\s*([A-Za-z0-9_\u4e00-\u9fa5]+)/g,
    '$1$2==false',
  );
}

function webGalChoiceText(value: string): string {
  return value.replace(/:/g, '：').replace(/\|/g, '｜').replace(/;/g, '；');
}

function webGalSceneLabel(id: string): string {
  const safe = safeId(id);
  return safe.startsWith('scene_') ? safe : `scene_${safe}`;
}

function webGalEffects(effects: StoryEffect[] | undefined): string[] {
  return (effects ?? []).map((effect) => {
    const value =
      effect.op === 'add'
        ? `${effect.variable}+${typeof effect.value === 'number' ? effect.value : Number(effect.value ?? 1)}`
        : effect.op === 'toggle'
          ? `!${effect.variable}`
          : webGalValue(effect.value ?? '');
    return `setVar:${effect.variable}=${value};`;
  });
}

function buildWebGalAssets(
  graph: StoryGraph,
  chapterMedia: MediaAsset[],
): { assets: Array<{ file: string; url: string; kind: MediaAsset['kind']; role: string; sceneId: string }>; byScene: Map<string, { bg: MediaAsset | undefined; cg: MediaAsset | undefined; figures: MediaAsset[]; bgm: MediaAsset | undefined; voice: MediaAsset | undefined; sfx: MediaAsset[] }> } {
  const byScene = new Map<string, { bg: MediaAsset | undefined; cg: MediaAsset | undefined; figures: MediaAsset[]; bgm: MediaAsset | undefined; voice: MediaAsset | undefined; sfx: MediaAsset[] }>();
  const assets: Array<{ file: string; url: string; kind: MediaAsset['kind']; role: string; sceneId: string }> = [];
  const bgm = chapterMedia.find((asset) => asset.kind === 'audio' && asset.role === 'bgm');
  const voice = chapterMedia.find((asset) => asset.kind === 'audio' && ['voice', 'voiceover'].includes(asset.role ?? ''));
  graph.scenes.forEach((scene) => {
    const bg = backgroundOf(scene, chapterMedia);
    const cg = cgOf(scene);
    const figures = standingsOf(scene, chapterMedia);
    const sceneBgm = audioOf(scene, chapterMedia, ['bgm']) ?? bgm;
    const sceneVoice = audioOf(scene, chapterMedia, ['voice', 'voiceover']) ?? voice;
    const sceneSfx = assetsOf(scene, chapterMedia).filter((asset) => asset.kind === 'audio' && asset.role === 'sfx');
    byScene.set(scene.id, { bg, cg, figures, bgm: sceneBgm, voice: sceneVoice, sfx: sceneSfx });
    if (bg) assets.push({ file: assetFileName('bg', scene, bg, 0), url: bg.url, kind: bg.kind, role: bg.role ?? 'background', sceneId: scene.id });
    if (cg) assets.push({ file: assetFileName('cg', scene, cg, 0), url: cg.url, kind: cg.kind, role: 'cg', sceneId: scene.id });
    figures.forEach((figure, index) => {
      assets.push({ file: assetFileName('fig', scene, figure, index), url: figure.url, kind: figure.kind, role: figure.role ?? 'standing', sceneId: scene.id });
    });
    if (sceneBgm) assets.push({ file: assetFileName('bgm', scene, sceneBgm, 0), url: sceneBgm.url, kind: sceneBgm.kind, role: 'bgm', sceneId: scene.id });
    if (sceneVoice) {
      assets.push({ file: assetFileName('voice', scene, sceneVoice, 0), url: sceneVoice.url, kind: sceneVoice.kind, role: sceneVoice.role ?? 'voice', sceneId: scene.id });
    }
    sceneSfx.forEach((asset, index) => {
      assets.push({ file: assetFileName('sfx', scene, asset, index), url: asset.url, kind: asset.kind, role: 'sfx', sceneId: scene.id });
    });
  });
  return { assets, byScene };
}

export function buildWebGalScript(graph: StoryGraph, chapterTitle: string, chapterMedia: MediaAsset[] = []): string {
  const { byScene } = buildWebGalAssets(graph, chapterMedia);
  const lines: string[] = [
    '; Novel Creator · WebGAL 4.x export',
    `; ${chapterTitle}`,
    '; 资源清单见 assets.json；图片放入 background / figure，音频放入 bgm。',
    '',
  ];
  for (const variable of graph.variables ?? []) {
    lines.push(`setVar:${variable.id}=${webGalValue(variable.initial)};`);
  }
  const firstBgmEntry = [...byScene.entries()].find(([, item]) => item.bgm);
  if (firstBgmEntry) {
    const scene = graph.scenes.find((item) => item.id === firstBgmEntry[0]);
    if (scene) lines.push(`bgm:${assetFileName('bgm', scene, firstBgmEntry[1].bgm!, 0)};`);
  }
  lines.push('');

  for (const scene of graph.scenes) {
    const media = byScene.get(scene.id);
    lines.push(`label:${webGalSceneLabel(scene.id)};`);
    if (media?.cg) lines.push(`changeBg:${assetFileName('cg', scene, media.cg, 0)} -next;`);
    else if (media?.bg) lines.push(`changeBg:${assetFileName('bg', scene, media.bg, 0)} -next;`);
    else lines.push('changeBg:none -next;');
    if (media?.cg) {
      lines.push('changeFigure:none -next;');
    } else if (media && media.figures.length > 0) {
      media.figures.forEach((figure, index) => {
        const position = index === 0 ? '-left' : '-right';
        lines.push(`changeFigure:${assetFileName('fig', scene, figure, index)} ${position} -next;`);
      });
    } else {
      lines.push('changeFigure:none -next;');
    }
    if (media?.bgm) lines.push(`bgm:${assetFileName('bgm', scene, media.bgm, 0)};`);
    lines.push(`旁白:【${webGalChoiceText(scene.title)}】;`);
    for (const beat of parseGalgameBeats(scene.content).beats) {
      if (beat.line) {
        const part = beat.line;
        lines.push(`${part.narrative ? '旁白' : webGalChoiceText(part.speaker)}:${webGalChoiceText(part.text)};`);
        continue;
      }
      const directive = beat.directive!;
      if (directive.type === 'background') {
        if (media?.bg) lines.push(`changeBg:${assetFileName('bg', scene, media.bg, 0)} -next;`);
        else lines.push('// [背景] 当前场景没有背景资产');
        continue;
      }
      if (directive.type === 'cg') {
        if (media?.cg) {
          lines.push(`changeBg:${assetFileName('cg', scene, media.cg, 0)} -next;`);
          lines.push('changeFigure:none -next;');
        } else {
          lines.push('// [CG] 当前场景没有挂载 role=cg 资产');
        }
        continue;
      }
      if (directive.type === 'hide') {
        lines.push('changeFigure:none -next;');
        continue;
      }
      if (directive.type === 'figures') {
        const shown = (directive.figures ?? [1]).map((index) => media?.figures[index - 1]).filter(Boolean);
        if (shown.length === 0) {
          lines.push(`// [立绘:${(directive.figures ?? [1]).join(',')}] 当前场景没有对应立绘`);
        } else {
          shown.forEach((figure, index) => {
            const position = index === 0 ? '-left' : '-right';
            lines.push(`changeFigure:${assetFileName('fig', scene, figure!, index)} ${position} -next;`);
          });
        }
        continue;
      }
      if (directive.type === 'bgm') {
        if (media?.bgm) lines.push(`bgm:${assetFileName('bgm', scene, media.bgm, 0)};`);
        else lines.push('// [BGM] 当前章节没有 BGM 资产');
        continue;
      }
      if (directive.type === 'voice') {
        if (media?.voice) lines.push(`playVoice:${assetFileName('voice', scene, media.voice, 0)};`);
        else lines.push('// [语音] 当前章节没有语音资产');
        continue;
      }
      if (directive.type === 'se') {
        const asset = media ? resolveGalgameSfx(media.sfx, directive.value ?? '') : undefined;
        if (asset) {
          const index = media!.sfx.indexOf(asset);
          lines.push(`playEffect:${assetFileName('sfx', scene, asset, index)};`);
        } else {
          lines.push(`// ${directive.raw} 没有匹配的音效资产`);
        }
        continue;
      }
      if (directive.type === 'wait') {
        lines.push(`wait:${directive.ms ?? 600};`);
        continue;
      }
      lines.push(`// ${directive.raw} 为预览效果，WebGAL 需自定义动画`);
    }
    lines.push('');

    const outgoing = graph.edges.filter((edge) => edge.from === scene.id);
    if (outgoing.length === 0) {
      lines.push(`jumpLabel:ending_${safeId(scene.id)};`);
      lines.push('');
      continue;
    }
    const choices = outgoing.filter((edge) => edge.kind === 'choice');
    if (choices.length > 0) {
      const options = choices.map((edge) => {
        const condition = edge.condition ? `(${webGalCondition(edge.condition)})->` : '';
        return `${condition}${webGalChoiceText(edge.label ?? '继续')}:edge_${safeId(edge.id)}`;
      });
      lines.push(`choose:${options.join('|')};`);
    } else {
      const autos = outgoing.filter((edge) => edge.kind === 'auto');
      const unconditional = autos.find((edge) => !edge.condition);
      if (unconditional) {
        const target = unconditional.effects && unconditional.effects.length > 0
          ? `edge_${safeId(unconditional.id)}`
          : webGalSceneLabel(unconditional.to);
        lines.push(`jumpLabel:${target};`);
      } else {
        autos.forEach((edge) => {
          const target = edge.effects && edge.effects.length > 0
            ? `edge_${safeId(edge.id)}`
            : webGalSceneLabel(edge.to);
          lines.push(`jumpLabel:${target} -when=${webGalCondition(edge.condition ?? '')};`);
        });
        if (autos.length === 0) lines.push('jumpLabel:end;');
      }
    }
    lines.push('');
  }

  for (const edge of graph.edges) {
    if (edge.kind !== 'choice' && (!edge.effects || edge.effects.length === 0)) continue;
    lines.push(`label:edge_${safeId(edge.id)};`);
    lines.push(...webGalEffects(edge.effects));
    lines.push(`jumpLabel:${webGalSceneLabel(edge.to)};`);
    lines.push('');
  }
  const endings = graph.scenes.filter((scene) => !graph.edges.some((edge) => edge.from === scene.id));
  endings.forEach((scene, index) => {
    lines.push(`label:ending_${safeId(scene.id)};`);
    lines.push(`; ENDING ${index + 1}: ${scene.title}`);
    lines.push('end;');
    lines.push('');
  });
  lines.push('label:end;', 'end;', '');
  return lines.join('\n');
}

function buildGalgameExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  chapterMedia: MediaAsset[],
  generatedAt: Date,
): FormatExportBundle {
  const slug = slugify(title);
  const { assets } = buildWebGalAssets(graph, chapterMedia);
  const script = buildWebGalScript(graph, title, chapterMedia);
  const scriptName = `chapter_${slug}.txt`;
  const sceneCount = graph.scenes.length;
  const layout = buildGalgameLayout(profiles.galgame, {
    chars: graph.scenes.reduce((sum, scene) => sum + scene.content.replace(/\s/g, '').length, 0),
    lines: graph.scenes.reduce((sum, scene) => sum + parseGalgameBeats(scene.content).beats.filter((beat) => beat.line).length, 0),
    choices: graph.edges.filter((edge) => edge.kind === 'choice').length,
    figures: Math.max(
      0,
      ...graph.scenes.map((scene) => (scene.media ?? []).filter((asset) => asset.kind === 'image' && asset.role === 'standing').length),
    ),
  });
  return {
    format: 'galgame',
    title,
    files: [
      { name: scriptName, mime: 'text/plain;charset=utf-8', content: script },
      {
        name: 'assets.json',
        mime: 'application/json',
        content: JSON.stringify(
          {
            schema: 'novel-creator/webgal-assets@1',
            chapter: title,
            generatedAt: generatedAt.toISOString(),
            settings: {
              width: profiles.galgame.width,
              height: profiles.galgame.height,
              quality: profiles.galgame.quality,
              detail: profiles.galgame.detail,
              textSpeed: profileNumber(profiles.galgame, 'textSpeed', 28),
              dialogueOpacity: profileNumber(profiles.galgame, 'dialogueOpacity', 0.88),
              bgmVolume: profileNumber(profiles.galgame, 'bgmVolume', 0.65),
              voiceVolume: profileNumber(profiles.galgame, 'voiceVolume', 0.9),
            },
            assets,
          },
          null,
          2,
        ),
      },
      {
        name: 'layout.json',
        mime: 'application/json',
        content: JSON.stringify(
          {
            schema: 'novel-creator/galgame-layout@1',
            chapter: title,
            ...layout,
          },
          null,
          2,
        ),
      },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · WebGAL 导出\n\n## 导入\n1. 在 WebGAL Terre 新建项目。\n2. 把 \`${scriptName}\` 放到项目的 \`game/scene/\` 目录。\n3. 按 \`assets.json\` 的 \`file\` 字段把背景放入 \`game/background/\`，立绘放入 \`game/figure/\`，音频放入 \`game/bgm/\`。\n4. 在项目入口场景中执行 \`changeScene:${slug};\`（文件名去掉 .txt）。\n\n## 已生成\n- ${sceneCount} 个场景 label、选择分支、变量初值与边效果。\n- 背景、立绘、BGM 指令；语音资产列在 assets.json，可在 WebGAL 中手动绑定。\n- 演出参数：${profileNumber(profiles.galgame, 'textSpeed', 28)}ms/字、对话框 ${Math.round(profileNumber(profiles.galgame, 'dialogueOpacity', 0.88) * 100)}%、BGM ${Math.round(profileNumber(profiles.galgame, 'bgmVolume', 0.65) * 100)}%。\n- 布局 token 见 layout.json：${layout.density} · ${layout.fontPx}px/${layout.lineHeight} · 对话框上限 ${layout.dialogueMaxHeightPct}%。\n`,
      },
    ],
    notes: ['WebGAL 脚本已生成；远程媒体 URL 需先按 assets.json 下载成本地资源。'],
  };
}

/* ------------------------------------------------------------------ video */

function srtTime(seconds: number): string {
  const value = Math.max(0, seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = Math.floor(value % 60);
  const ms = Math.round((value - Math.floor(value)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function buildVideoExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  generatedAt: Date,
  shotDirections: ShotDirectionMap = {},
  chapterMedia: MediaAsset[] = [],
): FormatExportBundle {
  const slug = slugify(title);
  const secondsPerShot = profileNumber(profiles.video, 'secondsPerShot', 8);
  const shots = buildStoryboard(graph, { secondsPerShot });
  const directed = normalizeShotDirections(
    shotDirections,
    shots.map((shot) => shot.sceneId),
  );
  const directedShots = applyShotDirections(shots, directed);
  const audioPlan = buildVideoAudioPlan(graph, directedShots, chapterMedia);
  let cursor = 0;
  const cues = directedShots.map((shot) => {
    const start = cursor;
    const end = cursor + shot.duration;
    cursor = end;
    return { shot, start, end };
  });
  const subtitleMaxChars = profileNumber(profiles.video, 'subtitleMaxChars', 36);
  const srtCues = buildVideoSubtitleCues(directedShots, { maxChars: subtitleMaxChars });
  const burnSubtitles = profileBool(profiles.video, 'burnSubtitles', true);
  const letterbox = profileBool(profiles.video, 'letterbox', false);
  const subtitleSize = profileNumber(profiles.video, 'subtitleSize', 18);
  const srt = srtCues
    .map((cue) => `${cue.index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.lines.join('\n')}\n`)
    .join('\n');
  const renderSpec = resolveVideoRenderSpec({
    width: profiles.video.width,
    height: profiles.video.height,
    fps: Number(profileText(profiles.video, 'fps', '30')) || 30,
    quality: profiles.video.quality,
    codec: (profileText(profiles.video, 'codec', 'auto') as VideoCodecChoice) ?? 'auto',
    hdr: profileBool(profiles.video, 'hdr10', false),
    durationSeconds: cursor,
    letterbox,
    burnSubtitles,
    subtitleSize,
  });
  const csv = [
    '\ufeff序号,场景ID,标题,开始(秒),结束(秒),时长(秒),景别,运镜,转场,画面,片段,字幕',
    ...cues.map(({ shot, start, end }) =>
      [
        shot.index + 1,
        shot.sceneId,
        shot.title,
        start.toFixed(2),
        end.toFixed(2),
        shot.duration,
        SHOT_SIZE_LABELS[shot.size],
        CAMERA_MOVE_LABELS[shot.move],
        SHOT_TRANSITION_LABELS[shot.transition],
        shot.image?.url ?? '',
        shot.clip?.url ?? '',
        shot.text.replace(/\n/g, ' ').slice(0, 120),
      ]
        .map((value) => csvCell(String(value)))
        .join(','),
    ),
  ].join('\n');
  const manifest = {
    schema: 'novel-creator/video@1',
    chapter: title,
    generatedAt: generatedAt.toISOString(),
    settings: {
      width: profiles.video.width,
      height: profiles.video.height,
      quality: profiles.video.quality,
      detail: profiles.video.detail,
      fps: profileText(profiles.video, 'fps', '30'),
      secondsPerShot,
      subtitleSize,
      subtitleMaxChars,
      subtitleCues: srtCues.length,
      burnSubtitles,
      letterbox,
      render: {
        ...renderSpec,
        summary: describeVideoRender(renderSpec),
        ffmpeg: videoRenderFfmpegArgs(renderSpec),
      },
      shotDirections: Object.keys(directed).length,
      transitions: directedShots.filter((shot, index) => index > 0 && shot.transition !== 'cut').length,
      audio: audioPlan.tracks,
    },
    duration: cursor,
    audio: {
      schema: audioPlan.schema,
      voice: audioPlan.tracks.voice,
      bgm: audioPlan.tracks.bgm,
      sfx: audioPlan.tracks.sfx,
      warnings: audioPlan.warnings,
    },
    subtitles: srtCues.map((cue) => ({
      index: cue.index + 1,
      shotIndex: cue.shotIndex + 1,
      start: cue.start,
      end: cue.end,
      text: cue.text,
      lines: cue.lines,
    })),
    shots: cues.map(({ shot, start, end }) => ({
      index: shot.index + 1,
      sceneId: shot.sceneId,
      title: shot.title,
      start,
      end,
      duration: shot.duration,
      size: shot.size,
      sizeLabel: SHOT_SIZE_LABELS[shot.size],
      move: shot.move,
      moveLabel: CAMERA_MOVE_LABELS[shot.move],
      transition: shot.transition,
      transitionLabel: SHOT_TRANSITION_LABELS[shot.transition],
      image: shot.image?.url ?? null,
      clip: shot.clip?.url ?? null,
      voice: shot.voice?.url ?? null,
      subtitle: shot.text,
    })),
  };
  return {
    format: 'video',
    title,
    files: [
      { name: `${slug}.srt`, mime: 'application/x-subrip;charset=utf-8', content: srt },
      { name: `${slug}-storyboard.csv`, mime: 'text/csv;charset=utf-8', content: csv },
      {
        name: `${slug}-audio-plan.json`,
        mime: 'application/json',
        content: JSON.stringify(audioPlan, null, 2),
      },
      { name: `${slug}-render.json`, mime: 'application/json', content: JSON.stringify(manifest, null, 2) },
      {
        name: `${slug}-render.filters.txt`,
        mime: 'text/plain;charset=utf-8',
        content: [
          '# 视频渲染参数（由形态参数推导，可直接拼进 FFmpeg）',
          `# ${describeVideoRender(renderSpec)}`,
          `# 预计体积 ${renderSpec.estimatedBytes ? `${(renderSpec.estimatedBytes / 1024 / 1024).toFixed(1)} MB` : '未知'} · GOP ${renderSpec.gop} 帧 · faststart`,
          videoRenderFfmpegArgs(renderSpec).join(' '),
          '',
        ].join('\n'),
      },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · 视频导出\n\n- \`${slug}.srt\`：按旁白分句生成的字幕轨，单条 ≤${subtitleMaxChars} 字、最多两行，每行 ≤18 字。\n- \`${slug}-storyboard.csv\`：剪映/达芬奇/Excel 可读的分镜表，含景别、运镜与转场。\n- \`${slug}-audio-plan.json\`：逐镜旁白、原声、BGM 与音效引用；缺原声的镜头已列入 warnings。\n- \`${slug}-render.json\`：${profiles.video.width}×${profiles.video.height} · ${profileText(profiles.video, 'fps', '30')}fps · 单镜 ${secondsPerShot}s 的渲染清单，含转场、音频轨统计、逐条字幕时间与渲染规格。\n- \`${slug}-render.filters.txt\`：${describeVideoRender(renderSpec)}，含码率上限、GOP、色彩标记与 AAC 音频参数。\n- 当前交付的是预演、渲染清单与音频轨计划；真实片段合成、TTS 旁白和转场叠加仍由剪映/FFmpeg 完成。\n`,
      },
    ],
    notes: ['视频导出是“分镜 + 字幕 + 音频轨 + 渲染清单”，不是已渲染成片。'],
  };
}

/* ------------------------------------------------------------------- game */

function buildGodotAssets(graph: StoryGraph): string {
  const assets = new Map<string, { id: string; file: string; url: string; kind: string; role: string; sceneId: string }>();
  graph.scenes.forEach((scene) => {
    (scene.media ?? []).forEach((asset, index) => {
      if (assets.has(asset.id)) return;
      assets.set(asset.id, {
        id: asset.id,
        file: assetFileName('asset', scene, asset, index),
        url: asset.url,
        kind: asset.kind,
        role: asset.role ?? '',
        sceneId: scene.id,
      });
    });
  });
  return JSON.stringify(
    {
      schema: 'novel-creator/godot-assets@1',
      note: '把 source 中的文件下载到 godot/assets/，文件名保持一致；main.gd 通过 local 映射加载。',
      source: Object.fromEntries([...assets.values()].map((asset) => [asset.file, asset.url])),
      local: Object.fromEntries([...assets.values()].map((asset) => [asset.id, `res://assets/${asset.file}`])),
      assets: [...assets.values()],
    },
    null,
    2,
  );
}

function buildGodotProject(title: string, manifest: GameManifest): string {
  return `; Generated by Novel Creator
config_version=5

[application]
config/name=${JSON.stringify(title)}
run/main_scene="res://main.tscn"

[display]
window/size/viewport_width=${manifest.settings.width}
window/size/viewport_height=${manifest.settings.height}
window/stretch/mode="canvas_items"

[rendering]
renderer/rendering_method="forward_plus"
`;
}

function buildGodotScene(): string {
  return `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://main.gd" id="1_main"]

[node name="Main" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
grow_horizontal = 2
grow_vertical = 2
script = ExtResource("1_main")
`;
}

function buildGodotScript(): string {
  return `extends Control

var story: Dictionary = {}
var assets: Dictionary = {}
var state: Dictionary = {}
var title_label: Label
var body_label: RichTextLabel
var vars_label: Label
var choices_box: VBoxContainer
var bg_rect: TextureRect
var back_button: Button

func _ready() -> void:
    _load_data()
    _build_ui()
    reset_story()

func _load_data() -> void:
    var file := FileAccess.open("res://story.json", FileAccess.READ)
    if file == null:
        push_error("story.json not found")
        return
    var parsed = JSON.parse_string(file.get_as_text())
    if typeof(parsed) == TYPE_DICTIONARY:
        story = parsed
    var af := FileAccess.open("res://assets.json", FileAccess.READ)
    if af != null:
        var parsed_assets = JSON.parse_string(af.get_as_text())
        if typeof(parsed_assets) == TYPE_DICTIONARY:
            assets = parsed_assets

func _build_ui() -> void:
    var bg_color := ColorRect.new()
    bg_color.color = Color(0.02, 0.03, 0.05)
    bg_color.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
    add_child(bg_color)
    bg_rect = TextureRect.new()
    bg_rect.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
    bg_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
    bg_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
    add_child(bg_rect)
    var panel := PanelContainer.new()
    panel.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
    panel.offset_left = 64
    panel.offset_right = -64
    panel.offset_top = -430
    panel.offset_bottom = -42
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.03, 0.04, 0.07, 0.92)
    style.border_color = Color(0.35, 0.29, 0.2)
    style.border_width_left = 1
    style.border_width_right = 1
    style.border_width_top = 1
    style.border_width_bottom = 1
    style.corner_radius_top_left = 14
    style.corner_radius_top_right = 14
    style.corner_radius_bottom_left = 14
    style.corner_radius_bottom_right = 14
    panel.add_theme_stylebox_override("panel", style)
    add_child(panel)
    var vbox := VBoxContainer.new()
    vbox.add_theme_constant_override("separation", 8)
    panel.add_child(vbox)
    var tools := HBoxContainer.new()
    vbox.add_child(tools)
    back_button = Button.new()
    back_button.text = "回退"
    back_button.pressed.connect(_on_back)
    tools.add_child(back_button)
    var restart_button := Button.new()
    restart_button.text = "重开"
    restart_button.pressed.connect(reset_story)
    tools.add_child(restart_button)
    title_label = Label.new()
    title_label.add_theme_font_size_override("font_size", 28)
    title_label.add_theme_color_override("font_color", Color(0.94, 0.88, 0.76))
    vbox.add_child(title_label)
    vars_label = Label.new()
    vars_label.add_theme_font_size_override("font_size", 14)
    vars_label.add_theme_color_override("font_color", Color(0.6, 0.64, 0.72))
    vbox.add_child(vars_label)
    body_label = RichTextLabel.new()
    body_label.custom_minimum_size = Vector2(0, 230)
    body_label.bbcode_enabled = false
    body_label.fit_content = true
    body_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    body_label.add_theme_font_size_override("normal_font_size", 22)
    body_label.add_theme_color_override("default_color", Color(0.81, 0.83, 0.88))
    vbox.add_child(body_label)
    choices_box = VBoxContainer.new()
    vbox.add_child(choices_box)

func reset_story() -> void:
    if story.is_empty():
        return
    var variables := {}
    for variable in story.get("variables", []):
        variables[variable.get("id", "")] = variable.get("initial", null)
    state = {
        "scene_id": story.get("entry", ""),
        "variables": variables,
        "visited": [story.get("entry", "")],
        "history": []
    }
    render()

func find_scene(id: String) -> Dictionary:
    for scene in story.get("scenes", []):
        if scene.get("id", "") == id:
            return scene
    return {}

func render() -> void:
    if state.is_empty():
        return
    var scene := find_scene(state["scene_id"])
    title_label.text = scene.get("title", "")
    body_label.text = scene.get("content", "")
    var variable_text := "变量 "
    for key in state["variables"].keys():
        variable_text += str(key) + ":" + str(state["variables"][key]) + "  "
    vars_label.text = variable_text
    _update_background(scene)
    back_button.disabled = state["history"].size() == 0
    for child in choices_box.get_children():
        child.queue_free()
    var choices = scene.get("choices", [])
    if choices.is_empty():
        var ending := Label.new()
        ending.text = "到达结局 · 已访问 " + str(state["visited"].size()) + " 个场景"
        choices_box.add_child(ending)
        return
    for choice in choices:
        var button := Button.new()
        button.text = choice.get("label", "继续")
        button.custom_minimum_size = Vector2(0, 52)
        button.disabled = not _eval_condition(choice.get("condition", ""), state["variables"])
        button.pressed.connect(_on_choice.bind(choice))
        choices_box.add_child(button)

func _on_choice(choice: Dictionary) -> void:
    _apply_effects(state["variables"], choice.get("effects", []))
    state["history"].append(state["scene_id"])
    state["scene_id"] = choice.get("to", "")
    if not state["visited"].has(state["scene_id"]):
        state["visited"].append(state["scene_id"])
    render()

func _on_back() -> void:
    if state["history"].is_empty():
        return
    state["scene_id"] = state["history"].pop_back()
    render()

func _update_background(scene: Dictionary) -> void:
    bg_rect.texture = null
    var local: Dictionary = assets.get("local", {})
    for media in scene.get("media", []):
        if media.get("kind", "") != "image":
            continue
        var role: String = media.get("role", "")
        if role != "background" and role != "cg":
            continue
        var path: String = local.get(media.get("id", ""), "")
        if path != "" and ResourceLoader.exists(path):
            bg_rect.texture = load(path)
        return

func _apply_effects(variables: Dictionary, effects: Array) -> void:
    for effect in effects:
        var name: String = effect.get("variable", "")
        if name == "":
            continue
        var op: String = effect.get("op", "set")
        if op == "set":
            variables[name] = effect.get("value", null)
        elif op == "add":
            variables[name] = float(variables.get(name, 0)) + float(effect.get("value", 0))
        elif op == "toggle":
            variables[name] = not bool(variables.get(name, false))

func _eval_condition(condition: String, variables: Dictionary) -> bool:
    var text := condition.strip_edges()
    if text == "":
        return true
    for group in text.split("||"):
        var all_true := true
        for term in group.split("&&"):
            if not _eval_term(term.strip_edges(), variables):
                all_true = false
                break
        if all_true:
            return true
    return false

func _eval_term(term: String, variables: Dictionary) -> bool:
    if term == "":
        return true
    var negate := false
    if term.begins_with("!"):
        negate = true
        term = term.substr(1).strip_edges()
    var operator := ""
    var key := term
    var raw := ""
    for candidate in [">=", "<=", "==", "!=", ">", "<"]:
        var index := term.find(candidate)
        if index != -1:
            operator = candidate
            key = term.substr(0, index).strip_edges()
            raw = term.substr(index + candidate.length()).strip_edges()
            break
    var left = variables.get(key, null)
    var result := false
    if operator == "":
        result = left != null and left != false and left != "" and left != 0
    else:
        var right = _parse_literal(raw)
        if operator == "==":
            result = left == right
        elif operator == "!=":
            result = left != right
        elif operator == ">":
            result = typeof(left) in [TYPE_INT, TYPE_FLOAT] and typeof(right) in [TYPE_INT, TYPE_FLOAT] and float(left) > float(right)
        elif operator == "<":
            result = typeof(left) in [TYPE_INT, TYPE_FLOAT] and typeof(right) in [TYPE_INT, TYPE_FLOAT] and float(left) < float(right)
        elif operator == ">=":
            result = typeof(left) in [TYPE_INT, TYPE_FLOAT] and typeof(right) in [TYPE_INT, TYPE_FLOAT] and float(left) >= float(right)
        elif operator == "<=":
            result = typeof(left) in [TYPE_INT, TYPE_FLOAT] and typeof(right) in [TYPE_INT, TYPE_FLOAT] and float(left) <= float(right)
    return not result if negate else result

func _parse_literal(raw: String) -> Variant:
    var value := raw.strip_edges()
    if value == "true":
        return true
    if value == "false":
        return false
    if value.is_valid_int():
        return int(value)
    if value.is_valid_float():
        return float(value)
    if value.length() >= 2:
        var first := value[0]
        var last := value[value.length() - 1]
        if (first == '"' and last == '"') or (first == "'" and last == "'"):
            return value.substr(1, value.length() - 2)
    return value
`;
}

function buildGameExport(
  graph: StoryGraph,
  title: string,
  profiles: FormatProfiles,
  generatedAt: Date,
): FormatExportBundle {
  const slug = slugify(title);
  const manifest = buildGameManifest(graph, title, {
    quality: profiles.game.quality,
    detail: profiles.game.detail,
    width: profiles.game.width,
    height: profiles.game.height,
    target: profileText(profiles.game, 'target', 'pc'),
    interaction: profileText(profiles.game, 'interaction', 'explore'),
    artStyle: profileText(profiles.game, 'artStyle', 'stylized-realism'),
    verticalSliceMinutes: profileNumber(profiles.game, 'verticalSliceMinutes', 15),
  });
  const assets = buildGodotAssets(graph);
  return {
    format: 'game',
    title,
    files: [
      { name: 'godot/story.json', mime: 'application/json', content: JSON.stringify(manifest, null, 2) },
      { name: 'godot/project.godot', mime: 'text/plain;charset=utf-8', content: buildGodotProject(title, manifest) },
      { name: 'godot/main.tscn', mime: 'text/plain;charset=utf-8', content: buildGodotScene() },
      { name: 'godot/main.gd', mime: 'text/plain;charset=utf-8', content: buildGodotScript() },
      { name: 'godot/assets.json', mime: 'application/json', content: assets },
      {
        name: 'README.md',
        mime: 'text/markdown;charset=utf-8',
        content: `# ${title} · Godot 4 叙事游戏骨架\n\n## 运行\n1. 用 Godot 4.4+ 打开 \`godot/\` 目录。\n2. 直接运行 \`main.tscn\`，即可看到基于 \`story.json\` 的对话、选项、条件与变量。\n3. 把 \`godot/assets.json\` 里 \`source\` 的文件下载到 \`godot/assets/\`，文件名保持一致，背景图会自动加载。\n\n## 已生成\n- Godot 4 工程：\`project.godot\`、\`main.tscn\`、\`main.gd\`。\n- 数据桥：${manifest.stats.scenes} 场景、${manifest.stats.choices} 条选择、${manifest.stats.variables} 个变量。\n- 规格：${manifest.settings.width}×${manifest.settings.height} · ${manifest.settings.target} · ${manifest.settings.interaction} · ${manifest.settings.artStyle} · ${manifest.settings.verticalSliceMinutes} 分钟 vertical slice。\n\n当前是可运行的叙事垂直切片骨架，不是 AAA 场景与角色资产管线。Blender 资产按 \`sceneId + role\` 对齐。\n`,
      },
    ],
    notes: ['Godot 骨架可直接运行；远程媒体需按 assets.json 下载到 res://assets/。'],
  };
}

export function buildFormatExport(
  graph: StoryGraph,
  title: string,
  format: ChapterFormat,
  options: FormatExportOptions = {},
): FormatExportBundle {
  const profiles = options.profiles ?? defaultFormatProfiles();
  const chapterMedia = options.chapterMedia ?? [];
  const generatedAt = options.generatedAt ?? new Date();
  let bundle: FormatExportBundle;
  switch (format) {
    case 'text':
      bundle = buildTextExport(graph, title, profiles, generatedAt, options.epubAssets ?? [], options.epubCover);
      break;
    case 'illustrated':
      bundle = buildIllustratedExport(graph, title, profiles, chapterMedia, generatedAt, options.epubAssets ?? [], options.epubCover);
      break;
    case 'interactive':
      bundle = buildInteractiveExport(graph, title, profiles, generatedAt);
      break;
    case 'galgame':
      bundle = buildGalgameExport(graph, title, profiles, chapterMedia, generatedAt);
      break;
    case 'video':
      bundle = buildVideoExport(graph, title, profiles, generatedAt, options.shotDirections ?? {}, chapterMedia);
      break;
    case 'game':
      bundle = buildGameExport(graph, title, profiles, generatedAt);
      break;
    default:
      throw new Error(`未知形态：${String(format)}`);
  }
  bundle.files.push({
    name: 'export.json',
    mime: 'application/json',
    content: JSON.stringify(
      {
        schema: 'novel-creator/format-export@1',
        format,
        title,
        generatedAt: generatedAt.toISOString(),
        profile: profiles[format],
        quality: options.quality ?? null,
        notes: bundle.notes,
      },
      null,
      2,
    ),
  });
  return bundle;
}

export function buildAllFormatExports(
  graph: StoryGraph,
  title: string,
  formats: ChapterFormat[],
  options: FormatExportOptions = {},
): FormatExportBundle[] {
  return formats.map((format) => buildFormatExport(graph, title, format, options));
}




