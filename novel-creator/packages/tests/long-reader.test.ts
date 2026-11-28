import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildReaderDocument,
  longReaderProgressKey,
  normalizeLongReaderProgress,
  readerParagraphs,
  stripReaderDirectives,
} from '../src/core/long-reader.ts';
import type { StoryGraph } from '../src/core/story.ts';

const graph = (scenes: Array<{ id: string; title: string; content: string }>): StoryGraph => ({
  version: '1.0',
  entry: scenes[0]!.id,
  scenes: scenes.map((scene) => ({ ...scene })),
  edges: scenes.slice(1).map((scene, index) => ({
    id: `e${index + 1}`,
    from: scenes[index]!.id,
    to: scene.id,
    kind: 'auto' as const,
  })),
});

test('连续阅读：章节按 index 排序，场景段落与字数进入文档', () => {
  const doc = buildReaderDocument([
    { id: 'c2', index: 2, title: '第二夜', content: '门外有风。' },
    {
      id: 'c1',
      index: 1,
      title: '第一夜',
      content: '整章正文不应覆盖故事图。',
      story: graph([
        { id: 's1', title: '墓碑前', content: '子时将近。\n苏婉婉来了。' },
        { id: 's2', title: '地下', content: '第二声敲击。' },
      ]),
    },
  ]);
  assert.deepEqual(
    doc.chapters.map((chapter) => chapter.id),
    ['c1', 'c2'],
  );
  assert.equal(doc.chapters[0]!.sections.length, 2);
  assert.deepEqual(doc.chapters[0]!.sections[0]!.paragraphs, ['子时将近。', '苏婉婉来了。']);
  assert.equal(doc.chapters[0]!.chars, 17);
  assert.equal(doc.totalChars, 22);
  assert.equal(doc.minutes, 1);
});

test('连续阅读：空章、重复 id 与坏 index 被跳过', () => {
  const doc = buildReaderDocument([
    { id: 'a', index: 1, title: 'A', content: '  \n[bg:墓园]\n' },
    { id: 'a', index: 2, title: '重复', content: '不会出现。' },
    { id: 'b', index: Number.NaN, title: '坏序号', content: '不会出现。' },
    { id: 'c', index: 3, title: '', content: '有效。' },
  ]);
  assert.deepEqual(
    doc.chapters.map((chapter) => chapter.id),
    ['c'],
  );
  assert.equal(doc.chapters[0]!.title, '第 3 章');
});

test('阅读正文：演出指令被剥离，普通方括号文本保留', () => {
  assert.equal(
    stripReaderDirectives('[bg]\n[wait:600]\n[unknown]\n正文'),
    '[unknown]\n正文',
  );
  assert.deepEqual(readerParagraphs('[cg]\n第一段\n\n第二段'), ['第一段', '第二段']);
});

test('阅读进度：归一比例、拒绝未知章节与坏记录', () => {
  assert.deepEqual(
    normalizeLongReaderProgress(
      { chapterId: 'c1', chapterIndex: 1, ratio: 1.4, updatedAt: 10 },
      ['c1'],
    ),
    { chapterId: 'c1', chapterIndex: 1, ratio: 1, updatedAt: 10 },
  );
  assert.equal(
    normalizeLongReaderProgress({ chapterId: 'c9', chapterIndex: 9, ratio: 0.3 }, ['c1']),
    null,
  );
  assert.equal(normalizeLongReaderProgress({ chapterId: 'c1', chapterIndex: 0, ratio: 0.3 }), null);
  assert.equal(normalizeLongReaderProgress('bad'), null);
});

test('阅读进度键：全书一份，与章节存档分开', () => {
  assert.equal(longReaderProgressKey(), 'novel-studio.long-reader.v1');
});
