import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildAllFormatExports, buildFormatExport, buildWebGalScript } from '../src/core/format-export.ts';
import { defaultFormatProfiles } from '../src/core/format-settings.ts';
import type { MediaAsset } from '../src/core/media.ts';
import type { StoryGraph } from '../src/core/story.ts';
import { buildZip } from '../src/core/zip.ts';

const at = 1_700_000_000_000;
const image = (id: string, role: NonNullable<MediaAsset['role']>, prompt: string, url = `https://example.test/${id}.png`): MediaAsset => ({
  id,
  kind: 'image',
  url,
  mime: 'image/png',
  provider: 'seedream',
  model: 'seedream-5',
  prompt,
  role,
  createdAt: at,
});
const audio = (id: string, role: NonNullable<MediaAsset['role']>): MediaAsset => ({
  id,
  kind: 'audio',
  url: `https://example.test/${id}.mp3`,
  mime: 'audio/mpeg',
  provider: 'minimax',
  model: 'speech-2.5',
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
      content: '子时将近，墓园里的风忽然停了。\n苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。',
      media: [image('bg1', 'background', '午夜墓园，冷雾'), image('st1', 'standing', '苏婉婉，黑裙，提灯')],
    },
    {
      id: 's2',
      title: '地下敲击',
      content: '墓碑下传来第二声敲击。\n林风按住左臂旧伤，听见泥土深处有东西在翻身。',
      media: [image('bg2', 'background', '墓碑下的石阶'), image('st2', 'standing', '林风，风衣')],
    },
    {
      id: 's3',
      title: '门后',
      content: '铜镜照向门缝。\n门后没有路，只有一片正在呼吸的黑暗。',
      media: [image('bg3', 'background', '门后的深渊')],
    },
  ],
  edges: [
    { id: 'e1', from: 's1', to: 's2', kind: 'choice', label: '跟下去', condition: 'fear < 3', effects: [{ variable: 'fear', op: 'add', value: 1 }] },
    { id: 'e2', from: 's2', to: 's3', kind: 'auto' },
  ],
  variables: [{ id: 'fear', name: '恐惧', type: 'number', initial: 0 }],
};

const profiles = defaultFormatProfiles();
profiles.text.values.fontSize = 16;
profiles.illustrated.values.layout = 'stacked';
profiles.illustrated.values.imageAspect = '4 / 3';
profiles.illustrated.values.imageFit = 'contain';
profiles.illustrated.values.captionDetail = 'prompt';
profiles.interactive.values.showVariables = false;
profiles.video.values.secondsPerShot = 12;
profiles.video.values.fps = '60';
profiles.video.values.subtitleSize = 20;
profiles.video.values.letterbox = true;
profiles.game.width = 1920;
profiles.game.height = 1080;

const generatedAt = new Date('2026-11-28T12:00:00+08:00');

test('text export：TXT/Markdown/HTML 三件套，HTML 应用字号版心', () => {
  const bundle = buildFormatExport(story, '第 6 章：墓碑试炼', 'text', { profiles, generatedAt });
  const txt = bundle.files.find((file) => file.name.endsWith('.txt'))!.content;
  const md = bundle.files.find((file) => file.name.endsWith('.md'))!.content;
  const html = bundle.files.find((file) => file.name.endsWith('.html'))!.content;
  assert.match(txt, /墓碑前/);
  assert.match(txt, /地下敲击/);
  assert.match(md, /^# 第 6 章/m);
  assert.match(html, /--typo-size:16px/);
  assert.match(html, /--typo-indent:2em/);
  assert.match(html, /本章完/);
});

test('text export：附带 EPUB，mimetype 是第一个未压缩条目', () => {
  const bundle = buildFormatExport(story, '第 6 章：墓碑试炼', 'text', { profiles, generatedAt });
  const epub = bundle.files.find((file) => file.name.endsWith('.epub'))!;
  assert.ok(epub, '缺少 epub 文件');
  assert.equal(epub.mime, 'application/epub+zip');
  const bytes = epub.bytes!;
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'PK\u0003\u0004');
  const nameLength = bytes[26]! | (bytes[27]! << 8);
  const extraLength = bytes[28]! | (bytes[29]! << 8);
  assert.equal(new TextDecoder().decode(bytes.slice(30, 30 + nameLength)), 'mimetype');
  const dataStart = 30 + nameLength + extraLength;
  assert.equal(new TextDecoder().decode(bytes.slice(dataStart, dataStart + 20)), 'application/epub+zip');
});

test('illustrated export：比例、裁切、布局、图注都进 HTML', () => {
  const bundle = buildFormatExport(story, '第 6 章', 'illustrated', { profiles, generatedAt });
  const html = bundle.files.find((file) => file.name.endsWith('.html'))!.content;
  const assets = bundle.files.find((file) => file.name.endsWith('assets.json'))!.content;
  assert.match(html, /aspect-ratio:4 \/ 3/);
  assert.match(html, /object-fit:contain/);
  assert.match(html, /stacked/);
  assert.match(html, /午夜墓园，冷雾/);
  assert.match(html, /https:\/\/example\.test\/bg1\.png/);
  assert.match(assets, /s1/);
});

test('interactive export：单文件运行时，嵌入故事并关闭变量面板', () => {
  const unsafeStory: StoryGraph = {
    ...story,
    scenes: story.scenes.map((scene, index) =>
      index === 0 ? { ...scene, content: `${scene.content}\n</script><script>alert(1)</script>` } : scene,
    ),
  };
  const bundle = buildFormatExport(unsafeStory, '第 6 章', 'interactive', { profiles, generatedAt });
  const html = bundle.files.find((file) => file.name.endsWith('.html'))!.content;
  assert.match(html, /Interactive Edition/);
  assert.match(html, /SHOW_VARIABLES = false/);
  assert.match(html, /function evalCondition/);
  assert.match(html, /story-data/);
  assert.match(html, /\\u003c\/script/);
  assert.ok(!html.includes('</script><script>alert(1)</script>'), '故事内容不能提前闭合 script');
  const json = bundle.files.find((file) => file.name.endsWith('story.json'))!.content;
  assert.match(json, /"entry": "s1"/);
});

test('galgame export：WebGAL label/choose/setVar 与资源清单', () => {
  const script = buildWebGalScript(story, '第 6 章');
  assert.match(script, /label:scene_s1;/);
  assert.match(script, /changeBg:bg_s1_1\.png -next;/);
  assert.match(script, /changeFigure:fig_s1_1\.png -left -next;/);
  assert.match(script, /choose:\(fear < 3\)->跟下去:edge_e1;/);
  assert.match(script, /label:edge_e1;/);
  assert.match(script, /setVar:fear=fear\+1;/);
  assert.match(script, /jumpLabel:scene_s3;/);

  const bundle = buildFormatExport(story, '第 6 章', 'galgame', { profiles, generatedAt, chapterMedia: [audio('bgm', 'bgm'), audio('voice', 'voice')] });
  const assets = bundle.files.find((file) => file.name === 'assets.json')!.content;
  assert.match(assets, /webgal-assets@1/);
  assert.match(assets, /"role": "bgm"/);
  assert.match(assets, /"role": "voice"/);
});

test('galgame export：场景 CG 覆盖背景与立绘，台词按角色前缀输出', () => {
  const cgStory: StoryGraph = {
    ...story,
    scenes: story.scenes.map((scene) =>
      scene.id === 's1'
        ? {
            ...scene,
            content: '苏婉婉：「你终于来了。」\n她提灯站在最后一排墓碑前。',
            media: [...(scene.media ?? []), image('cg1', 'cg', '苏婉婉回眸 CG')],
          }
        : scene,
    ),
  };
  const script = buildWebGalScript(cgStory, '第 6 章');
  assert.match(script, /changeBg:cg_s1_1\.png -next;/);
  assert.match(script, /changeFigure:none -next;/);
  assert.match(script, /苏婉婉:你终于来了。;/);
  const bundle = buildFormatExport(cgStory, '第 6 章', 'galgame', { profiles, generatedAt });
  const assets = JSON.parse(bundle.files.find((file) => file.name === 'assets.json')!.content);
  assert.ok(assets.assets.some((item: { role: string }) => item.role === 'cg'));
});

test('galgame 演出指令：背景、CG、立绘、等待、语音按正文顺序输出', () => {
  const directed: StoryGraph = {
    ...story,
    scenes: story.scenes.map((scene) =>
      scene.id === 's1'
        ? {
            ...scene,
            content:
              '[bg]\n苏婉婉：「你终于来了。」\n[cg]\n[立绘:1]\n[等待:900]\n[语音]\n[音效:door]\n[隐藏立绘]\n林风：听见了吗？',
            media: [...(scene.media ?? []), image('cg1', 'cg', '苏婉婉回眸 CG'), audio('door', 'sfx')],
          }
        : scene,
    ),
  };
  const script = buildWebGalScript(directed, '第 6 章', [audio('voice1', 'voice')]);
  assert.match(script, /changeBg:bg_s1_1\.png -next;/);
  assert.match(script, /changeBg:cg_s1_1\.png -next;/);
  assert.match(script, /changeFigure:fig_s1_1\.png -left -next;/);
  assert.match(script, /wait:900;/);
  assert.match(script, /playVoice:voice_s1_1\.mp3;/);
  assert.match(script, /playEffect:sfx_s1_1\.mp3;/);
  assert.match(script, /changeFigure:none -next;/);
  assert.match(script, /苏婉婉:你终于来了。;/);
  assert.match(script, /林风:听见了吗？;/);
  assert.match(script, /jumpLabel:ending_s3;/);
  assert.match(script, /label:ending_s3;/);
  assert.match(script, /; ENDING 1: 门后/);
  assert.match(script, /end;/);
  const bundle = buildFormatExport(directed, '第 6 章', 'galgame', { profiles, generatedAt });
  const assets = JSON.parse(bundle.files.find((file) => file.name === 'assets.json')!.content);
  assert.ok(assets.assets.some((item: { role: string; file: string }) => item.role === 'sfx' && item.file === 'sfx_s1_1.mp3'));
  const layout = JSON.parse(bundle.files.find((file) => file.name === 'layout.json')!.content);
  assert.equal(layout.schema, 'novel-creator/galgame-layout@1');
  assert.equal(layout.fontPx, 12.5);
  assert.ok(layout.dialogueMaxHeightPct >= 42);
});

test('video export：SRT 时间轴、CSV 分镜与渲染清单使用规格', () => {
  const bundle = buildFormatExport(story, '第 6 章', 'video', { profiles, generatedAt });
  const srt = bundle.files.find((file) => file.name.endsWith('.srt'))!.content;
  const csv = bundle.files.find((file) => file.name.endsWith('.csv'))!.content;
  const manifest = JSON.parse(bundle.files.find((file) => file.name.endsWith('render.json'))!.content);
  assert.match(srt, /00:00:00,000 --> 00:00:0[0-9],[0-9]{3}/);
  assert.match(srt, /子时将近/);
  assert.ok(manifest.subtitles.length > manifest.shots.length);
  assert.equal(manifest.settings.subtitleMaxChars, 36);  assert.ok(csv.startsWith('\ufeff序号'));
  assert.equal(manifest.settings.fps, '60');
  assert.equal(manifest.settings.secondsPerShot, 12);
  assert.equal(manifest.settings.letterbox, true);
  assert.equal(manifest.duration, 36);
  assert.equal(manifest.shots.length, 3);
});

test('video export：逐镜调度覆盖时长、景别与运镜，并同步 CSV/manifest/SRT', () => {
  const bundle = buildFormatExport(story, '第 6 章', 'video', {
    profiles,
    generatedAt,
    shotDirections: {
      s1: { sceneId: 's1', duration: 3, size: 'close', move: 'push', transition: 'dissolve' },
      s2: { sceneId: 's2', duration: 5, size: 'wide', move: 'pan_left', transition: 'fade' },
      s9: { sceneId: 's9', duration: 40, size: 'detail', move: 'pull', transition: 'slide' },
    },
  });
  const srt = bundle.files.find((file) => file.name.endsWith('.srt'))!.content;
  const csv = bundle.files.find((file) => file.name.endsWith('.csv'))!.content;
  const manifest = JSON.parse(bundle.files.find((file) => file.name.endsWith('render.json'))!.content);
  assert.match(srt, /00:00:00,000 --> 00:00:0[0-2],[0-9]{3}/);
  assert.match(srt, /00:00:03,000 --> 00:00:0[3-7],[0-9]{3}/);
  assert.match(csv, /"近景","推镜"/);
  assert.match(csv, /"远景","左摇"/);
  assert.match(csv, /"叠化"/);
  assert.match(csv, /"淡入"/);
  assert.equal(manifest.settings.shotDirections, 2);
  assert.equal(manifest.settings.transitions, 1);
  assert.equal(manifest.duration, 20);
  assert.equal(manifest.shots[0].transition, 'dissolve');
  assert.equal(manifest.shots[0].transitionLabel, '叠化');
  assert.equal(manifest.shots[1].transition, 'fade');
  assert.match(manifest.settings.render.summary, /H\.264|HEVC/);
  assert.ok(manifest.settings.render.bitrate > 0);
  assert.ok(manifest.settings.render.ffmpeg.includes('-c:v'));
  const audio = JSON.parse(
    bundle.files.find((file) => file.name.endsWith('audio-plan.json'))!.content,
  );
  assert.equal(audio.schema, 'novel-creator/video-audio@1');
  assert.equal(audio.duration, 20);
  assert.equal(audio.cues.length, 3);
  assert.ok(audio.warnings.some((warning: string) => warning.includes('没有原声')));
  assert.deepEqual(
    manifest.shots.slice(0, 2).map((shot: { size: string; move: string; duration: number }) => [
      shot.duration,
      shot.size,
      shot.move,
    ]),
    [
      [3, 'close', 'push'],
      [5, 'wide', 'pan_left'],
    ],
  );
});

test('video export：单条字幕上限来自形态参数，并约束 SRT 与 manifest', () => {
  const customProfiles = {
    ...profiles,
    video: { ...profiles.video, values: { ...profiles.video.values, subtitleMaxChars: 24 } },
  };
  const bundle = buildFormatExport(story, '第 6 章', 'video', { profiles: customProfiles, generatedAt });
  const manifest = JSON.parse(bundle.files.find((file) => file.name.endsWith('render.json'))!.content);
  const srt = bundle.files.find((file) => file.name.endsWith('.srt'))!.content;
  assert.equal(manifest.settings.subtitleMaxChars, 24);
  assert.ok(manifest.subtitles.length > 0);
  for (const cue of manifest.subtitles) {
    assert.ok(cue.text.length <= 24, cue.text);
    for (const line of cue.lines) assert.ok(line.length <= 18, line);
  }
  const srtLines = srt.split('\n').filter((line) => /[\u4e00-\u9fa5]/.test(line));
  assert.ok(srtLines.every((line) => line.length <= 18), srtLines.join(' | '));
});

test('game export：Godot 工程骨架与 manifest 使用游戏规格', () => {
  const bundle = buildFormatExport(story, '第 6 章', 'game', { profiles, generatedAt });
  const manifest = JSON.parse(bundle.files.find((file) => file.name === 'godot/story.json')!.content);
  const project = bundle.files.find((file) => file.name === 'godot/project.godot')!.content;
  const script = bundle.files.find((file) => file.name === 'godot/main.gd')!.content;
  const assets = bundle.files.find((file) => file.name === 'godot/assets.json')!.content;
  assert.equal(manifest.settings.width, 1920);
  assert.equal(manifest.settings.height, 1080);
  assert.match(project, /viewport_width=1920/);
  assert.match(project, /run\/main_scene="res:\/\/main.tscn"/);
  assert.match(script, /func _eval_condition/);
  assert.match(script, /choice\.get\("condition"/);
  assert.match(assets, /res:\/\/assets\/asset_s1_1\.png/);
});

test('all formats：六种形态都能导出，单形态内文件名不重复', () => {
  const bundles = buildAllFormatExports(story, '第 6 章', ['text', 'illustrated', 'interactive', 'galgame', 'video', 'game'], { profiles, generatedAt });
  assert.equal(bundles.length, 6);
  for (const bundle of bundles) {
    const names = bundle.files.map((file) => file.name);
    assert.equal(new Set(names).size, names.length, `${bundle.format} 内文件名重复`);
    assert.ok(bundle.files.every((file) => file.content.length > 0 || (file.bytes?.length ?? 0) > 0));
    const meta = JSON.parse(bundle.files.find((file) => file.name === 'export.json')!.content);
    assert.equal(meta.format, bundle.format);
    assert.equal(meta.profile.width, profiles[bundle.format].width);
    assert.equal(meta.profile.height, profiles[bundle.format].height);
  }
});

test('export.json：记录质量门禁快照与补齐项，区分正式版和试玩版', () => {
  const bundle = buildFormatExport(story, '第 6 章', 'text', {
    profiles,
    generatedAt,
    quality: {
      score: 72,
      status: 'partial',
      passed: false,
      minScore: 80,
      allowedStatuses: ['ready'],
      repairs: [
        { checkId: 'body', label: '正文体量', priority: 1, action: '补正文至 ≥ 180 字' },
      ],
    },
  });
  const meta = JSON.parse(bundle.files.find((file) => file.name === 'export.json')!.content);
  assert.equal(meta.quality.score, 72);
  assert.equal(meta.quality.passed, false);
  assert.equal(meta.quality.minScore, 80);
  assert.equal(meta.quality.repairs[0].checkId, 'body');
  assert.deepEqual(meta.quality.allowedStatuses, ['ready']);
});

test('zip：store 格式可写出，EOCD 记录正确条目数', () => {
  const bytes = buildZip(
    [
      { name: 'README.md', content: '# export' },
      { name: 'story.json', content: '{"ok":true}' },
    ],
    new Date('2024-01-02T03:04:06'),
  );
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const eocd = bytes.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50);
  assert.equal(view.getUint16(eocd + 10, true), 2);
  assert.equal(view.getUint16(eocd + 8, true), 2);
});

test('illustrated export：传入 epubAssets 时插图内嵌，并附 EPUB 结构自检', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const bundle = buildFormatExport(story, '第 6 章', 'illustrated', {
    profiles,
    generatedAt,
    epubAssets: [{ url: 'https://example.test/bg1.png', name: 'bg1.png', mime: 'image/png', bytes: png }],
    epubCover: { url: 'https://example.test/bg1.png', name: 'cover.png', mime: 'image/png', bytes: png },
  });
  const epub = bundle.files.find((file) => file.name.endsWith('.epub'))!;
  const raw = new TextDecoder().decode(epub.bytes!);
  assert.match(raw, /OEBPS\/images\/bg1\.png/);
  assert.match(raw, /<img src="images\/bg1\.png"/);
  assert.match(raw, /properties="cover-image"/);

  const report = JSON.parse(bundle.files.find((file) => file.name.endsWith('-epub-check.json'))!.content);
  assert.equal(report.schema, 'novel-creator/epub-check@1');
  assert.equal(report.ok, true);
  assert.equal(report.errors, 0);
  assert.equal(report.typography.preset, 'epub');
});
