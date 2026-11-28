import assert from 'node:assert/strict';
import test from 'node:test';

import type { DirectedShot } from '../src/core/video-directing.ts';
import {
  VIDEO_SUBTITLE_MAX_CHARS,
  VIDEO_SUBTITLE_MAX_LINE_CHARS,
  buildVideoSubtitleCues,
  splitSubtitleText,
  videoSubtitleAt,
  wrapSubtitleLines,
} from '../src/core/video-subtitles.ts';

function shot(index: number, text: string, duration: number): DirectedShot {
  return {
    id: `shot-${index}`,
    index,
    sceneId: `s${index + 1}`,
    title: `镜头 ${index + 1}`,
    text,
    duration,
    size: 'medium',
    move: 'static',
    transition: 'cut',
  };
}

test('视频字幕：按标点切块，单块不超过上限', () => {
  const chunks = splitSubtitleText(
    '子时将近，墓园里的风忽然停了。苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。门后没有路，只有一片正在呼吸的黑暗。',
  );
  assert.ok(chunks.length >= 2);
  chunks.forEach((chunk) => {
    assert.ok(chunk.length <= VIDEO_SUBTITLE_MAX_CHARS, chunk);
  });
  assert.ok(chunks[0]!.startsWith('子时将近，墓园里的风忽然停了。'));
});

test('视频字幕：长句折成最多两行，每行不超过 18 字', () => {
  const lines = wrapSubtitleLines('苏婉婉把半枚铜镜攥在掌心，镜面映出墓道尽头的一点冷光。');
  assert.ok(lines.length <= 2);
  lines.forEach((line) => assert.ok(line.length <= VIDEO_SUBTITLE_MAX_LINE_CHARS, line));
  assert.deepEqual(wrapSubtitleLines('子时将近，墓园里的风忽然停了。苏婉婉把半枚铜镜攥在掌心，'), [
    '子时将近，墓园里的风忽然停了。',
    '苏婉婉把半枚铜镜攥在掌心，',
  ]);
});

test('视频字幕：按镜头时长与字数分配，时间不越界且首尾连续', () => {
  const shots = [
    shot(0, '子时将近，墓园里的风忽然停了。苏婉婉：你终于来了。', 6),
    shot(1, '', 4),
    shot(2, '门后没有路，只有风。', 8),
  ];
  const cues = buildVideoSubtitleCues(shots);
  assert.ok(cues.length >= 2);
  assert.equal(cues[0]!.start, 0);
  assert.equal(cues[cues.length - 1]!.end, 18);
  for (const cue of cues) {
    assert.ok(cue.start < cue.end, `${cue.start}..${cue.end}`);
    assert.ok(cue.end <= 18);
    assert.ok(cue.lines.length <= 2);
    cue.lines.forEach((line) => assert.ok(line.length <= VIDEO_SUBTITLE_MAX_LINE_CHARS));
  }
  assert.equal(videoSubtitleAt(cues, 0)?.index, 0);
  assert.equal(videoSubtitleAt(cues, 17.5)?.shotIndex, 2);
  assert.equal(videoSubtitleAt(cues, 99)?.index, cues[cues.length - 1]!.index);
});
