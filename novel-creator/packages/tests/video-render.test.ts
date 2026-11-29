import assert from 'node:assert/strict';
import test from 'node:test';

import {
  VIDEO_RENDER_SCHEMA,
  describeVideoRender,
  resolveVideoRenderSpec,
  videoRenderFfmpegArgs,
} from '../src/core/video-render.ts';

test('渲染规格：1080p30 标准档给 H.264 High 4.1 与平台码率内结果', () => {
  const spec = resolveVideoRenderSpec({
    width: 1920,
    height: 1080,
    fps: 30,
    quality: 'standard',
    durationSeconds: 20,
  });
  assert.equal(spec.schema, VIDEO_RENDER_SCHEMA);
  assert.equal(spec.codec, 'h264');
  assert.equal(spec.profile, 'High');
  assert.equal(spec.level, '4.1');
  assert.equal(spec.container, 'mp4');
  assert.equal(spec.aspect, '16:9');
  assert.equal(spec.gop, 60);
  assert.equal(spec.color.primaries, 'bt709');
  assert.equal(spec.color.bitDepth, 8);
  assert.equal(spec.audio.sampleRate, 48000);
  assert.equal(spec.audio.channels, 2);
  assert.ok(spec.bitrate <= spec.maxBitrate);
  assert.ok(spec.bitrate >= 1_500_000);
  assert.ok(spec.estimatedBytes && spec.estimatedBytes > 0);
  assert.match(describeVideoRender(spec), /H\.264 High@4\.1/);
});

test('渲染规格：超清默认 HEVC、10bit HDR，码率不超上限', () => {
  const hdr = resolveVideoRenderSpec({ width: 3840, height: 2160, fps: 60, quality: 'ultra', hdr: true });
  assert.equal(hdr.codec, 'hevc');
  assert.equal(hdr.profile, 'Main 10');
  assert.equal(hdr.level, '5.1');
  assert.equal(hdr.color.primaries, 'bt2020');
  assert.equal(hdr.color.transfer, 'smpte2084');
  assert.equal(hdr.color.bitDepth, 10);
  assert.ok(hdr.bitrate <= hdr.maxBitrate);
  assert.equal(hdr.maxBitrate, Math.round(45 * 1.6) * 1_000_000);
  assert.match(describeVideoRender(hdr), /Rec\.2020 PQ/);
});

test('渲染规格：同画幅下 HEVC 码率低于 H.264，草稿档最低', () => {
  const base = { width: 1920, height: 1080, fps: 30 } as const;
  const h264 = resolveVideoRenderSpec({ ...base, quality: 'high', codec: 'h264' });
  const hevc = resolveVideoRenderSpec({ ...base, quality: 'high', codec: 'hevc' });
  const draft = resolveVideoRenderSpec({ ...base, quality: 'draft', codec: 'h264' });
  assert.ok(hevc.bitrate < h264.bitrate);
  assert.ok(draft.bitrate < h264.bitrate);
});

test('渲染规格：电影黑边走 2.39:1 并降低有效编码高度', () => {
  const spec = resolveVideoRenderSpec({
    width: 1920,
    height: 1080,
    fps: 30,
    quality: 'standard',
    letterbox: true,
  });
  assert.equal(spec.aspect, '2.39:1');
  assert.ok(spec.activeHeight < 1080);
  assert.equal(spec.activeHeight % 2, 0);
  const wide = resolveVideoRenderSpec({ width: 1920, height: 1080, fps: 30, quality: 'standard' });
  assert.ok(spec.bitrate < wide.bitrate);
});

test('渲染规格：FFmpeg 参数包含编码器、色彩标记与 AAC', () => {
  const spec = resolveVideoRenderSpec({ width: 1920, height: 1080, fps: 30, quality: 'standard' });
  const args = videoRenderFfmpegArgs(spec).join(' ');
  assert.match(args, /-c:v libx264/);
  assert.match(args, /-profile:v high/);
  assert.match(args, /-pix_fmt yuv420p/);
  assert.match(args, /-colorspace bt709/);
  assert.match(args, /-color_primaries bt709/);
  assert.match(args, /-c:a aac/);
  assert.match(args, /-ar 48000/);
  assert.match(args, /-movflags \+faststart/);
});
