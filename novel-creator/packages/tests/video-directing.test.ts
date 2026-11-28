import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyShotDirections,
  normalizeShotDirections,
  videoShotDirectionsKey,
} from '../src/core/video-directing.ts';

const shots = [
  { id: 'shot_1', index: 0, sceneId: 's1', title: '墓碑前', text: '一', duration: 6 },
  { id: 'shot_2', index: 1, sceneId: 's2', title: '门后', text: '二', duration: 8 },
];

test('逐镜调度：时长夹取、景别/运镜枚举与已知场景过滤', () => {
  const map = normalizeShotDirections(
    {
      s1: { sceneId: 's1', duration: 99, size: 'close', move: 'push' },
      s2: { sceneId: 's2', duration: 0, size: 'unknown', move: 'unknown' },
      ghost: { sceneId: 'ghost', duration: 5, size: 'wide', move: 'static' },
    },
    ['s1', 's2'],
  );
  assert.deepEqual(map.s1, { sceneId: 's1', duration: 60, size: 'close', move: 'push', transition: 'cut' });
  assert.deepEqual(map.s2, { sceneId: 's2', duration: 1, size: 'medium', move: 'static', transition: 'cut' });
  assert.equal(map.ghost, undefined);
});

test('逐镜调度：数组与坏值不会破坏整份调度', () => {
  const map = normalizeShotDirections([
    { sceneId: 's1', duration: '12', size: 'wide', move: 'pan_left' },
    null,
    { sceneId: '', duration: 4 },
  ]);
  assert.deepEqual(map.s1, { sceneId: 's1', duration: 12, size: 'wide', move: 'pan_left', transition: 'cut' });
  assert.equal(Object.keys(map).length, 1);
});

test('逐镜调度：叠加后时长覆盖，未覆盖镜头保持自动时长与中景固定', () => {
  const directed = applyShotDirections(shots, {
    s1: { sceneId: 's1', duration: 3, size: 'detail', move: 'push', transition: 'dissolve' },
  });
  assert.equal(directed[0]!.duration, 3);
  assert.equal(directed[0]!.size, 'detail');
  assert.equal(directed[0]!.move, 'push');
  assert.equal(directed[0]!.transition, 'dissolve');
  assert.equal(directed[1]!.duration, 8);
  assert.equal(directed[1]!.size, 'medium');
  assert.equal(directed[1]!.move, 'static');
  assert.equal(directed[1]!.transition, 'cut');
});

test('逐镜调度：非法转场回退硬切，已知转场保留', () => {
  const map = normalizeShotDirections({
    s1: { sceneId: 's1', transition: 'wipe' },
    s2: { sceneId: 's2', transition: 'slide' },
  });
  assert.equal(map.s1?.transition, 'cut');
  assert.equal(map.s2?.transition, 'slide');
});

test('逐镜调度键：按章隔离', () => {
  assert.equal(videoShotDirectionsKey(6), 'novel-studio.video-directions.v1.6');
});
