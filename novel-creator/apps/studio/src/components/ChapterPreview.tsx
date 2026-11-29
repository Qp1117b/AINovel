import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CHAPTER_FORMATS,
  CAMERA_MOVE_LABELS,
  QUALITY_LABELS,
  SHOT_SIZE_LABELS,
  SHOT_TRANSITION_LABELS,
  StoryPlayer,
  applyShotDirections,
  auditChapterFormats,
  auditStatusLabel,
  buildFormatExport,
  type EpubAsset,
  buildFormatRepairPlan,
  buildGalgameLayout,
  buildGalgameStagePlan,
  buildGalgameTimeline,
  resolveTimelineIndex,
  timelineEntry,
  buildRepairWorkflowFragment,
  buildGameManifest,
  buildStoryboard,
  buildVideoAudioPlan,
  buildVideoSubtitleCues,
  videoSubtitleAt,
  resolveVideoRenderSpec,
  describeVideoRender,
  buildZip,
  describeProfile,
  evaluateFormatGate,
  mainlineScenes,
  mergeStoryDraft,
  normalizeFormats,
  normalizeShotDirections,
  profileBool,
  profileNumber,
  profileText,
  storyFromText,
  STORY_SAVE_SLOT_COUNT,
  buildStorySaveRecord,
  collectStoryEnding,
  normalizeEndingCollection,
  normalizeStorySaveSlots,
  storyEndingCollectionKey,
  storySaveSlotsKey,
  videoShotDirectionsKey,
  type CameraMove,
  type ChapterFormat,
  type FormatGatePolicy,
  type FormatProfiles,
  type FormatProfile,
  type GalgameBeat,
  type GalgameDirectiveType,
  type GalgameTimeline,
  type GameManifest,
  type MediaAsset,
  type RepairWorkflowFragment,
  type ShotDirectionMap,
  type ShotSize,
  type ShotTransition,
  type StoryChoice,
  type StoryGraph,
  type StoryMergeMode,
  type StoryMergeResult,
  type StoryPlayerState,
  type StorySaveRecord,
  type StoryScene,
} from '@engine/core';
import type { StoryRevision } from '@engine/repo';

interface Props {
  chapterTitle: string;
  chapterIndex: number;
  chapterMedia?: MediaAsset[];
  formats: ChapterFormat[] | undefined;
  profiles: FormatProfiles;
  story: StoryGraph;
  storyRevisions?: StoryRevision[];
  onInsertWorkflow?: (fragment: RepairWorkflowFragment) => void;
  onMergeStory?: (story: StoryGraph, options?: { reason: 'merge'; summary?: string }) => Promise<void>;
  onRestoreStory?: (revisionId: string) => Promise<void>;
  onClose: () => void;
}

const IMAGE_ROLES = ['illustration', 'background', 'cg'];
const FORMAT_SHORT: Record<ChapterFormat, string> = {
  text: '文',
  illustrated: '图',
  interactive: '互',
  galgame: 'G',
  video: '视',
  game: '游',
};
const FORMAT_NAMES: Record<ChapterFormat, string> = {
  text: '小说',
  illustrated: '富文本',
  interactive: '互动',
  galgame: 'Galgame',
  video: '视频',
  game: '游戏',
};
const SAVE_PREFIX = 'novel-studio.story-save.v1.';
const TEXT_FONT_STACKS: Record<string, string> = {
  serif: "'Songti SC', 'Noto Serif SC', Georgia, serif",
  sans: "'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  kai: "'Kaiti SC', 'STKaiti', 'KaiTi', serif",
};

function assetsFor(scene: StoryScene, chapterMedia: MediaAsset[] | undefined): MediaAsset[] {
  return [...(scene.media ?? []), ...(chapterMedia ?? [])];
}

function pickImage(assets: MediaAsset[]): MediaAsset | undefined {
  return assets.find((asset) => asset.kind === 'image' && IMAGE_ROLES.includes(asset.role ?? 'illustration'));
}

function pickAudio(assets: MediaAsset[], roles: string[]): MediaAsset | undefined {
  return assets.find((asset) => asset.kind === 'audio' && roles.includes(asset.role ?? ''));
}

function paragraphs(text: string) {
  const blocks = text.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  return blocks.length > 0 ? blocks : ['本场景还没有正文。'];
}

const DIRECTIVE_LABEL: Record<GalgameDirectiveType, string> = {
  background: '背景',
  cg: 'CG',
  figures: '立绘',
  hide: '隐藏立绘',
  bgm: 'BGM',
  voice: '语音',
  se: '音效',
  wait: '等待',
  flash: '闪白',
  shake: '震动',
  black: '黑屏',
};

function beatLabel(beat: GalgameBeat): string {
  if (beat.line) return beat.line.narrative ? '旁白' : beat.line.speaker;
  const directive = beat.directive;
  if (!directive) return beat.raw;
  if (directive.type === 'wait') return `等待 ${directive.ms ?? 0}ms`;
  if (directive.type === 'figures') return `立绘 ${(directive.figures ?? [1]).join('/')}`;
  return DIRECTIVE_LABEL[directive.type];
}

function clock(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function Artwork({
  asset,
  label,
  compact = false,
  fit,
}: {
  asset?: MediaAsset;
  label: string;
  compact?: boolean;
  fit?: string;
}) {
  return asset ? (
    <img
      className={compact ? 'cp-art compact' : 'cp-art'}
      src={asset.url}
      alt={asset.prompt ?? label}
      loading="lazy"
      style={fit ? { objectFit: fit as CSSProperties['objectFit'] } : undefined}
    />
  ) : (
    <div className={`cp-art-empty${compact ? ' compact' : ''}`}>
      <b>{label}</b>
      <small>待生成 · 媒体会绑定到 sceneId + role</small>
    </div>
  );
}

export function ChapterPreview({
  chapterTitle,
  chapterIndex,
  chapterMedia,
  formats,
  profiles,
  story,
  storyRevisions,
  onInsertWorkflow,
  onMergeStory,
  onRestoreStory,
  onClose,
}: Props) {
  const available = normalizeFormats(formats);
  const [format, setFormat] = useState<ChapterFormat>(available[0] ?? 'text');
  const spec = CHAPTER_FORMATS.find((item) => item.id === format) ?? CHAPTER_FORMATS[0]!;
  const currentProfile = profiles[format];
  const mainline = useMemo(() => mainlineScenes(story), [story]);
  const audits = useMemo(
    () => auditChapterFormats(story, chapterMedia ?? [], profiles),
    [chapterMedia, profiles, story],
  );
  const gate = useMemo(
    () =>
      evaluateFormatGate(audits, {
        formats: [format],
        minScore: currentProfile.gate.minScore,
        allowedStatuses: currentProfile.gate.allowedStatuses,
      }),
    [audits, currentProfile.gate.allowedStatuses, currentProfile.gate.minScore, format],
  );
  const gateMatrix = useMemo(() => {
    const policies = Object.fromEntries(
      CHAPTER_FORMATS.map((item) => [item.id, profiles[item.id].gate]),
    ) as Partial<Record<ChapterFormat, FormatGatePolicy>>;
    return evaluateFormatGate(audits, { policies });
  }, [audits, profiles]);
  const gatePassed = gateMatrix.items.filter((item) => item.passed).length;
  const gateLowest = [...gateMatrix.items].sort((a, b) => a.score - b.score)[0];
  const gateItem = gate.items[0]!;
  const repairPlan = useMemo(
    () => buildFormatRepairPlan(audits[format], gateItem),
    [audits, format, gateItem],
  );
  const [pendingGate, setPendingGate] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeText, setMergeText] = useState('');
  const [mergeMode, setMergeMode] = useState<StoryMergeMode>('append');
  const [mergeResult, setMergeResult] = useState<StoryMergeResult | null>(null);
  const [mergeError, setMergeError] = useState('');
  const [mergeSaving, setMergeSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const videoSeconds = profileNumber(profiles.video, 'secondsPerShot', 8);
  const baseShots = useMemo(
    () => buildStoryboard(story, { secondsPerShot: videoSeconds }),
    [story, videoSeconds],
  );
  const shotDirectionsKey = videoShotDirectionsKey(chapterIndex);
  const [shotDirections, setShotDirections] = useState<ShotDirectionMap>(() => {
    try {
      const raw = localStorage.getItem(shotDirectionsKey);
      return normalizeShotDirections(
        raw ? JSON.parse(raw) : null,
        baseShots.map((shot) => shot.sceneId),
      );
    } catch {
      return {};
    }
  });
  const shots = useMemo(() => applyShotDirections(baseShots, shotDirections), [baseShots, shotDirections]);
  const videoAudioPlan = useMemo(
    () => buildVideoAudioPlan(story, shots, chapterMedia ?? []),
    [story, shots, chapterMedia],
  );
  const playerRef = useRef<StoryPlayer>(new StoryPlayer(story));
  const galLastLineRef = useRef(new Map<string, number>());
  const galPendingLineRef = useRef<number | null>(null);
  const galLineSceneRef = useRef<string | null>(null);
  const videoBgmRef = useRef<HTMLAudioElement | null>(null);
  const [runtime, setRuntime] = useState<StoryPlayerState>(() => playerRef.current.getState());
  const [runtimeError, setRuntimeError] = useState('');
  const [notice, setNotice] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const exportTimer = useRef<number | null>(null);
  const slotsKey = storySaveSlotsKey(chapterIndex);
  const legacySaveKey = `${SAVE_PREFIX}${chapterIndex}`;
  const [saves, setSaves] = useState<Array<StorySaveRecord | null>>(() => {
    try {
      const stored = localStorage.getItem(slotsKey);
      if (stored) return normalizeStorySaveSlots(JSON.parse(stored));
      const legacyRaw = localStorage.getItem(legacySaveKey);
      if (legacyRaw) {
        const legacyState = JSON.parse(legacyRaw) as StoryPlayerState;
        const legacyScene = story.scenes.find((item) => item.id === legacyState.sceneId);
        const thumb = [...(legacyScene?.media ?? []), ...(chapterMedia ?? [])].find(
          (item) => item.kind === 'image' && ['cg', 'background', 'illustration'].includes(item.role ?? ''),
        )?.url;
        return [
          buildStorySaveRecord({
            slot: 1,
            form: format,
            sceneId: legacyState.sceneId,
            sceneTitle: legacyScene?.title ?? '旧版存档',
            content: legacyScene?.content ?? '',
            thumb,
            state: legacyState,
          }),
          ...Array(STORY_SAVE_SLOT_COUNT - 1).fill(null),
        ];
      }
      return Array.from({ length: STORY_SAVE_SLOT_COUNT }, () => null);
    } catch {
      return Array.from({ length: STORY_SAVE_SLOT_COUNT }, () => null);
    }
  });
  const [savePanel, setSavePanel] = useState<'save' | 'load' | null>(null);
  const [videoTick, setVideoTick] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [typedChars, setTypedChars] = useState(0);
  const [galLineIndex, setGalLineIndex] = useState(0);
  const [galEffect, setGalEffect] = useState<'flash' | 'shake' | 'black' | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const [fastForward, setFastForward] = useState(false);
  const [cgViewerIndex, setCgViewerIndex] = useState<number | null>(null);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [bgmPlaying, setBgmPlaying] = useState(false);
  const [voicePlaying, setVoicePlaying] = useState(false);
  const [bgmMuted, setBgmMuted] = useState(false);
  const [bgmLevel, setBgmLevel] = useState(0.65);
  const [voiceLevel, setVoiceLevel] = useState(0.9);
  const bgmRef = useRef<HTMLAudioElement | null>(null);
  const voiceRef = useRef<HTMLAudioElement | null>(null);

  const scene = story.scenes.find((item) => item.id === runtime.sceneId) ?? story.scenes[0];
  const galgamePlan = useMemo(() => buildGalgameStagePlan(story, chapterMedia ?? []), [story, chapterMedia]);
  const galgameScene = galgamePlan.scenes.find((item) => item.sceneId === scene?.id);
  const cgGallery = galgamePlan.cgGallery;
  const cgUnlocked = new Set(runtime.visited);
  const activeCg = cgViewerIndex === null ? null : cgGallery[cgViewerIndex] ?? null;
  const unlockedCgIndexes = cgGallery
    .map((entry, index) => (cgUnlocked.has(entry.sceneId) ? index : -1))
    .filter((index) => index >= 0);
  const cgViewerPos = cgViewerIndex === null ? -1 : unlockedCgIndexes.indexOf(cgViewerIndex);
  const cgPrevIndex = cgViewerPos > 0 ? unlockedCgIndexes[cgViewerPos - 1] : null;
  const cgNextIndex = cgViewerPos >= 0 && cgViewerPos < unlockedCgIndexes.length - 1 ? unlockedCgIndexes[cgViewerPos + 1] : null;
  const galgameTimeline = useMemo<GalgameTimeline | null>(
    () => (galgameScene ? buildGalgameTimeline(galgameScene) : null),
    [galgameScene],
  );
  const galLine = galgameTimeline ? timelineEntry(galgameTimeline, galLineIndex) : null;
  const galgameFullText =
    format === 'galgame' && galgameScene
      ? galgameScene.lines.map((line) => (line.narrative ? line.text : `${line.speaker}：${line.text}`)).join('\n')
      : (scene?.content ?? '');
  const dialogueContent =
    format === 'galgame' && galLine
      ? galLine.narrative
        ? galLine.text
        : `${galLine.speaker}：${galLine.text}`
      : galgameFullText;
  const galgameAtEnd = !galgameTimeline || galLineIndex >= galgameTimeline.entries.length - 1;
  const galgameSpeaker = galLine ? (galLine.narrative ? (scene?.title ?? '旁白') : galLine.speaker) : (scene?.title ?? '');
  const choices = useMemo<StoryChoice[]>(() => playerRef.current.choices(), [runtime]);
  const advanceOnly = choices.length === 1 && choices[0]?.edge.kind === 'auto';
  const galgameLayout = useMemo(
    () =>
      buildGalgameLayout(profiles.galgame, {
        chars: galgameFullText.replace(/\s/g, '').length,
        lines: galgameScene?.lines.length ?? 0,
        choices: choices.length,
        figures: galgameScene?.figures.length ?? 0,
      }),
    [profiles.galgame, galgameFullText.length, galgameScene, choices.length],
  );
  const galgameSpeed = profileNumber(profiles.galgame, 'textSpeed', 28);
  const effectiveSpeed = fastForward ? 10 : galgameSpeed;
  const galgameDialogueOpacity = profileNumber(profiles.galgame, 'dialogueOpacity', 0.88);
  const showStanding = profileBool(profiles.galgame, 'showStanding', true);
  const bgmVolume = profileNumber(profiles.galgame, 'bgmVolume', 0.65);
  const voiceVolume = profileNumber(profiles.galgame, 'voiceVolume', 0.9);
  useEffect(() => {
    setBgmLevel(bgmVolume);
    setVoiceLevel(voiceVolume);
  }, [bgmVolume, voiceVolume]);
  useEffect(() => {
    if (bgmRef.current) {
      bgmRef.current.volume = bgmLevel;
      bgmRef.current.muted = bgmMuted;
    }
    if (voiceRef.current) voiceRef.current.volume = voiceLevel;
  }, [bgmLevel, bgmMuted, voiceLevel]);
  const showVariables = profileBool(profiles.interactive, 'showVariables', true);
  const showConditions = profileBool(profiles.interactive, 'showConditions', true);
  const allowBack = profileBool(profiles.interactive, 'allowBack', true);
  const choiceLayout = profileText(profiles.interactive, 'choiceLayout', 'stacked');
  const showCaption = profileBool(profiles.illustrated, 'showCaption', true);
  const textFontSize = profileNumber(profiles.text, 'fontSize', 15);
  const textLineHeight = profileNumber(profiles.text, 'lineHeight', 1.95);
  const textPageWidth = profileNumber(profiles.text, 'pageWidth', 760);
  const textIndent = profileNumber(profiles.text, 'paragraphIndent', 2);
  const textFont = profileText(profiles.text, 'fontFamily', 'serif');
  const textAlign = profileText(profiles.text, 'align', 'justify');
  const illustratedLayout = profileText(profiles.illustrated, 'layout', 'alternate');
  const illustratedAspect = profileText(profiles.illustrated, 'imageAspect', '16 / 9');
  const illustratedFit = profileText(profiles.illustrated, 'imageFit', 'cover');
  const videoFps = profileText(profiles.video, 'fps', '30');
  const subtitleSize = profileNumber(profiles.video, 'subtitleSize', 18);
  const subtitleMaxChars = profileNumber(profiles.video, 'subtitleMaxChars', 36);
  const burnSubtitles = profileBool(profiles.video, 'burnSubtitles', true);
  const letterbox = profileBool(profiles.video, 'letterbox', false);
  const ending = choices.length === 0;
  const locked = choices.length > 0 && choices.every((choice) => !choice.enabled);
  const typingDone = !scene || typedChars >= dialogueContent.length;
  const visibleText = scene ? dialogueContent.slice(0, Math.min(typedChars, dialogueContent.length)) : '';
  const endingSceneIds = useMemo(
    () => galgamePlan.endings.map((item) => item.sceneId),
    [galgamePlan],
  );
  const endingCollectionKey = storyEndingCollectionKey(chapterIndex);
  const [unlockedEndings, setUnlockedEndings] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(endingCollectionKey);
      return normalizeEndingCollection(raw ? JSON.parse(raw) : null, endingSceneIds);
    } catch {
      return [];
    }
  });
  useEffect(() => {
    setUnlockedEndings((current) => {
      const normalized = normalizeEndingCollection({ endingIds: current }, endingSceneIds);
      return normalized.length === current.length && normalized.every((id, index) => id === current[index])
        ? current
        : normalized;
    });
  }, [endingSceneIds]);
  useEffect(() => {
    if (!ending || !scene || runtime.history.length === 0 || !endingSceneIds.includes(scene.id)) return;
    try {
      const raw = localStorage.getItem(endingCollectionKey);
      const result = collectStoryEnding(raw ? JSON.parse(raw) : null, scene.id, endingSceneIds);
      if (result.newly) localStorage.setItem(endingCollectionKey, JSON.stringify(result.collection));
      setUnlockedEndings(result.collection.endingIds);
    } catch {
      setUnlockedEndings((current) => (current.includes(scene.id) ? current : [...current, scene.id]));
    }
  }, [ending, scene, runtime.history.length, endingSceneIds, endingCollectionKey]);
  const totalVideo = shots.reduce((sum, shot) => sum + shot.duration, 0);
  useEffect(() => {
    setVideoTick((tick) => (tick > totalVideo ? totalVideo : tick));
  }, [totalVideo]);
  const videoCursor = useMemo(() => {
    let start = 0;
    for (const shot of shots) {
      if (videoTick < start + shot.duration || shot === shots[shots.length - 1]) {
        return { shot, start, elapsed: Math.max(0, videoTick - start) };
      }
      start += shot.duration;
    }
    return { shot: shots[0], start: 0, elapsed: 0 };
  }, [shots, videoTick]);
  const videoSegments = useMemo(() => {
    let start = 0;
    return shots.map((shot) => {
      const segment = { shot, start, width: totalVideo > 0 ? (shot.duration / totalVideo) * 100 : 0 };
      start += shot.duration;
      return segment;
    });
  }, [shots, totalVideo]);
  const videoCue = videoCursor.shot
    ? videoAudioPlan.cues.find((cue) => cue.index === videoCursor.shot!.index + 1) ?? null
    : null;
  const videoSubtitles = useMemo(
    () => buildVideoSubtitleCues(shots, { maxChars: subtitleMaxChars }),
    [shots, subtitleMaxChars],
  );
  const videoRenderSpec = useMemo(
    () =>
      resolveVideoRenderSpec({
        width: profiles.video.width,
        height: profiles.video.height,
        fps: Number(videoFps) || 30,
        quality: profiles.video.quality,
        codec: (profileText(profiles.video, 'codec', 'auto') as 'auto' | 'h264' | 'hevc') ?? 'auto',
        hdr: profileBool(profiles.video, 'hdr10', false),
        durationSeconds: totalVideo,
        letterbox,
        burnSubtitles,
        subtitleSize,
      }),
    [profiles.video, videoFps, totalVideo, letterbox, burnSubtitles, subtitleSize],
  );
  const videoSubtitle = videoSubtitleAt(videoSubtitles, videoTick);

  useEffect(() => () => {
    if (exportTimer.current) window.clearTimeout(exportTimer.current);
  }, []);

  useEffect(() => {
    setPendingGate(false);
    setCgViewerIndex(null);
    setMixerOpen(false);
  }, [format]);

  useEffect(() => {
    const pending = galPendingLineRef.current;
    galPendingLineRef.current = null;
    setGalLineIndex(pending ?? 0);
    setGalEffect(null);
  }, [runtime.sceneId, format]);

  useEffect(() => {
    if (format !== 'galgame') return;
    if (galLineSceneRef.current !== runtime.sceneId) {
      galLineSceneRef.current = runtime.sceneId;
      return;
    }
    galLastLineRef.current.set(runtime.sceneId, galLineIndex);
  }, [format, runtime.sceneId, galLineIndex]);

  useEffect(() => {
    if (format !== 'galgame') return;
    setVoicePlaying(false);
  }, [format, runtime.sceneId, galLineIndex]);

  useEffect(() => {
    if (!galgameTimeline) return;
    setGalLineIndex((index) => resolveTimelineIndex(galgameTimeline, index));
  }, [galgameTimeline]);

  useEffect(() => {
    if (format !== 'galgame' || !galLine) return;
    const effect = galLine.black ? 'black' : galLine.flash ? 'flash' : galLine.shake ? 'shake' : null;
    if (!effect) return;
    setGalEffect(effect);
    const timer = window.setTimeout(() => setGalEffect(null), effect === 'black' ? 900 : 520);
    return () => window.clearTimeout(timer);
  }, [format, galLine, galLineIndex]);

  useEffect(() => {
    if (format !== 'galgame' || !galLine || galLine.sfx.length === 0) return;
    const players = galLine.sfx.map((asset) => {
      const audio = new Audio(asset.url);
      audio.volume = Math.max(0, Math.min(1, voiceLevel * 0.85));
      void audio.play().catch(() => undefined);
      return audio;
    });
    return () => {
      players.forEach((audio) => {
        audio.pause();
        audio.currentTime = 0;
      });
    };
  }, [format, galLine, galLineIndex, voiceLevel]);

  useEffect(() => {
    if (format !== 'video' || !videoPlaying) return;
    const timer = setInterval(() => setVideoTick((tick) => Math.min(totalVideo, tick + 1)), 1000);
    return () => clearInterval(timer);
  }, [format, totalVideo, videoPlaying]);

  useEffect(() => {
    if (format === 'video' && videoPlaying && videoTick >= totalVideo) setVideoPlaying(false);
  }, [format, totalVideo, videoPlaying, videoTick]);

  useEffect(() => {
    const url = videoCue?.bgm?.url;
    if (format !== 'video' || !videoPlaying || !url) {
      videoBgmRef.current?.pause();
      videoBgmRef.current = null;
      return;
    }
    let audio = videoBgmRef.current;
    if (!audio || audio.src !== url) {
      audio?.pause();
      audio = new Audio(url);
      audio.loop = true;
      audio.volume = 0.55;
      videoBgmRef.current = audio;
    }
    void audio.play().catch(() => undefined);
    return () => {
      audio.pause();
      videoBgmRef.current = null;
    };
  }, [format, videoPlaying, videoCue?.bgm?.url]);

  useEffect(() => {
    if (format !== 'video' || !videoPlaying || !videoCursor.shot) return;
    const players: HTMLAudioElement[] = [];
    if (videoCue?.voice) {
      const audio = new Audio(videoCue.voice.url);
      audio.volume = 0.9;
      audio.currentTime = Math.min(videoCursor.elapsed, Math.max(0, videoCursor.shot.duration - 0.2));
      void audio.play().catch(() => undefined);
      players.push(audio);
    }
    for (const sfx of videoCue?.sfx ?? []) {
      const audio = new Audio(sfx.url);
      audio.volume = 0.75;
      void audio.play().catch(() => undefined);
      players.push(audio);
    }
    return () => {
      players.forEach((audio) => {
        audio.pause();
        audio.currentTime = 0;
      });
    };
  }, [format, videoPlaying, videoCursor.shot?.id]);

  useEffect(() => {
    if (format !== 'galgame' || !scene) {
      setTypedChars(0);
      return;
    }
    const total = dialogueContent.length;
    setTypedChars(0);
    const timer = setInterval(() => {
      setTypedChars((current) => {
        if (current >= total) {
          clearInterval(timer);
          return total;
        }
        return current + 1;
      });
    }, Math.max(8, effectiveSpeed));
    return () => clearInterval(timer);
  }, [format, effectiveSpeed, runtime.sceneId, dialogueContent.length, galLineIndex]);

  const choose = (edgeId: string): void => {
    try {
      setRuntime(playerRef.current.choose(edgeId));
      setRuntimeError('');
      setNotice('');
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const advanceGalgameLine = (): void => {
    if (format !== 'galgame') return;
    if (!typingDone) {
      setTypedChars(dialogueContent.length);
      return;
    }
    if (!galgameAtEnd) {
      setGalLineIndex((index) => index + 1);
      setTypedChars(0);
      return;
    }
    if (advanceOnly && choices[0]?.enabled) choose(choices[0].edge.id);
  };

  const back = (): void => {
    if (format === 'galgame' && galLineIndex > 0) {
      setGalLineIndex((index) => Math.max(0, index - 1));
      setTypedChars(0);
      setRuntimeError('');
      return;
    }
    const previous = playerRef.current.back();
    if (!previous) {
      setRuntimeError('已经回到本章开头。');
      return;
    }
    if (format === 'galgame') {
      galPendingLineRef.current = galLastLineRef.current.get(previous.sceneId) ?? 0;
    }
    setRuntime(previous);
    setRuntimeError('');
  };

  const restart = (): void => {
    playerRef.current = new StoryPlayer(story);
    galLastLineRef.current.clear();
    galPendingLineRef.current = null;
    galLineSceneRef.current = null;
    setGalLineIndex(0);
    setGalEffect(null);
    setTypedChars(0);
    setRuntime(playerRef.current.getState());
    setRuntimeError('');
    setNotice('');
  };

  const saveProgress = (): void => setSavePanel('save');
  const loadProgress = (): void => setSavePanel('load');

  const persistSaves = (next: Array<StorySaveRecord | null>): void => {
    localStorage.setItem(slotsKey, JSON.stringify(next));
    setSaves(next);
  };

  const sceneThumb = (sceneId: string): string | undefined => {
    const target = story.scenes.find((item) => item.id === sceneId);
    const media = [...(target?.media ?? []), ...(chapterMedia ?? [])];
    const ordered = ['cg', 'background', 'illustration'].flatMap((role) =>
      media.filter((item) => item.kind === 'image' && item.role === role),
    );
    return ordered[0]?.url;
  };

  const storeSlot = (index: number): void => {
    try {
      const current = story.scenes.find((item) => item.id === runtime.sceneId) ?? story.scenes[0];
      if (!current) throw new Error('当前章节没有可存档的场景');
      const record = buildStorySaveRecord({
        slot: index + 1,
        form: format,
        sceneId: current.id,
        sceneTitle: current.title,
        content: current.content,
        ...(format === 'galgame' ? { line: galLineIndex } : {}),
        thumb: sceneThumb(current.id),
        state: runtime,
      });
      const next = [...saves];
      next[index] = record;
      persistSaves(next);
      setSavePanel(null);
      setRuntimeError('');
      setNotice(`已存入存档 ${String(index + 1).padStart(2, '0')} · ${current.title}`);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const restoreSlot = (index: number): void => {
    const record = saves[index];
    if (!record) return;
    try {
      playerRef.current.restore(record.state);
      const restored = playerRef.current.getState();
      const line = record.form === 'galgame' ? (record.line ?? 0) : 0;
      galPendingLineRef.current = restored.sceneId !== runtime.sceneId ? line : null;
      setGalLineIndex(line);
      setTypedChars(0);
      setRuntime(restored);
      setSavePanel(null);
      setRuntimeError('');
      setNotice(`已读取存档 ${String(index + 1).padStart(2, '0')} · ${record.sceneTitle}${record.form === 'galgame' ? ` · 第 ${line + 1} 句` : ''}`);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const clearSlot = (index: number): void => {
    try {
      const next = [...saves];
      next[index] = null;
      persistSaves(next);
      setNotice(`已清空存档 ${String(index + 1).padStart(2, '0')}`);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const hasSave = saves.some(Boolean);

  const toggleBgm = (): void => {
    const audio = bgmRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => setNotice('浏览器拦截了音频播放，请再点一次播放。'));
    } else {
      audio.pause();
    }
  };

  const replayVoice = (): void => {
    const audio = voiceRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    void audio.play().catch(() => setNotice('语音暂时无法播放，请检查音频地址。'));
  };

  useEffect(() => {
    if (format !== 'galgame' || (!autoPlay && !fastForward) || !typingDone) return;
    const timer = window.setTimeout(() => {
      if (!galgameAtEnd) {
        setGalLineIndex((index) => index + 1);
        setTypedChars(0);
        return;
      }
      if (!advanceOnly) return;
      const next = choices.find((choice) => choice.enabled);
      if (!next) return;
      try {
        setRuntime(playerRef.current.choose(next.edge.id));
        setRuntimeError('');
        setNotice('');
      } catch (error) {
        setRuntimeError(error instanceof Error ? error.message : String(error));
      }
    }, fastForward ? 220 : 1600);
    return () => window.clearTimeout(timer);
  }, [
    format,
    autoPlay,
    fastForward,
    typingDone,
    galgameAtEnd,
    advanceOnly,
    choices,
    runtime.sceneId,
    galLineIndex,
  ]);

  useEffect(() => {
    if (format !== 'galgame') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || (event.code !== 'Space' && event.code !== 'Enter')) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      event.preventDefault();
      advanceGalgameLine();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [format, typingDone, dialogueContent.length, advanceOnly, choices, galgameAtEnd, galLineIndex]);

  useEffect(() => {
    if (cgViewerIndex === null) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Escape') {
        setCgViewerIndex(null);
        return;
      }
      if (event.code === 'ArrowLeft' && cgPrevIndex !== null) setCgViewerIndex(cgPrevIndex);
      if (event.code === 'ArrowRight' && cgNextIndex !== null) setCgViewerIndex(cgNextIndex);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cgViewerIndex, cgPrevIndex, cgNextIndex]);

  useEffect(() => {
    if (!savePanel) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Escape') setSavePanel(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [savePanel]);

  const downloadManifest = (manifest: GameManifest): void => {
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${chapterTitle.replace(/[^\w\u4e00-\u9fa5-]+/g, '-') || 'chapter'}-godot.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const downloadRepairPlan = (): void => {
    const blob = new Blob([JSON.stringify(repairPlan, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${chapterTitle.replace(/[^\w\u4e00-\u9fa5-]+/g, '-') || 'chapter'}-${format}-repair-plan.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const insertRepairWorkflow = (): void => {
    if (!onInsertWorkflow) return;
    const fragment = buildRepairWorkflowFragment(repairPlan, {
      chapterTitle,
      profiles,
      idPrefix: `repair_${chapterIndex}_${format}`,
    });
    onInsertWorkflow(fragment);
    setPendingGate(false);
  };

  const collectEpubAssets = async (): Promise<EpubAsset[]> => {
    const unique = new Map<string, MediaAsset>();
    for (const asset of chapterMedia ?? []) {
      if (asset.kind === 'image' && !unique.has(asset.url)) unique.set(asset.url, asset);
    }
    for (const scene of story.scenes) {
      for (const asset of scene.media ?? []) {
        if (asset.kind === 'image' && !unique.has(asset.url)) unique.set(asset.url, asset);
      }
    }
    const picked = [...unique.values()].slice(0, 12);
    const tasks = Promise.all(
      picked.map(async (asset, offset): Promise<EpubAsset | null> => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 3500);
        try {
          const response = await fetch(asset.url, { signal: controller.signal });
          if (!response.ok) return null;
          const mime = (response.headers.get('content-type') ?? asset.mime).split(';')[0]?.trim() || asset.mime;
          const ext = (mime.split('/')[1] ?? 'png').replace('jpeg', 'jpg');
          return {
            url: asset.url,
            name: `img-${offset + 1}.${ext}`,
            mime,
            bytes: new Uint8Array(await response.arrayBuffer()),
          } satisfies EpubAsset;
        } catch {
          // 跨域、超时或图片已失效：保留远程引用，不阻断导出
          return null;
        } finally {
          window.clearTimeout(timer);
        }
      }),
    );
    // 兜底：任何一张图卡住都不该让“导出”无限转圈，6 秒后按已取到的部分打包。
    const settled = await Promise.race<Array<EpubAsset | null>>([
      tasks,
      new Promise<Array<EpubAsset | null>>((resolve) => {
        window.setTimeout(() => resolve([]), 6000);
      }),
    ]);
    return settled.filter((item): item is EpubAsset => item !== null);
  };

  const exportChapter = async (force = false): Promise<void> => {
    if (!force && !gateItem.passed) {
      setPendingGate(true);
      return;
    }
    setPendingGate(false);
    try {
      if (exportTimer.current) window.clearTimeout(exportTimer.current);
      setExportNotice('正在打包导出…');
      const wantEmbed = format === 'illustrated' && profiles.illustrated.values['embedImages'] === true;
      const epubAssets = wantEmbed ? await collectEpubAssets() : [];
      const bundle = buildFormatExport(story, chapterTitle, format, {
        profiles,
        chapterMedia,
        shotDirections,
        generatedAt: new Date(),
        epubAssets,
        ...(format === 'illustrated' && epubAssets[0] ? { epubCover: epubAssets[0] } : {}),
        quality: {
          score: gateItem.score,
          status: gateItem.status,
          passed: gateItem.passed,
          minScore: gateItem.minScore,
          allowedStatuses: gateItem.allowedStatuses,
          repairs: gate.repairs.map((item) => ({
            checkId: item.checkId,
            label: item.label,
            priority: item.priority,
            action: item.repair,
          })),
        },
      });
      const bytes = buildZip(bundle.files.map((file) => ({ name: file.name, content: file.bytes ?? file.content })));
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${chapterTitle.replace(/[^\w\u4e00-\u9fa5-]+/g, '-') || 'chapter'}-${format}.zip`;
      if (exportTimer.current) window.clearTimeout(exportTimer.current);
      setExportNotice(
        `已导出 ${spec.name} · ${bundle.files.length} 个文件${epubAssets.length > 0 ? ` · 内嵌 ${epubAssets.length} 张插图` : ''}${gateItem.passed ? '' : ' · 试玩版（门禁未通过）'}`,
      );
      // 下载放到下一帧：某些环境里 anchor.click() 会同步阻塞（弹出保存对话框），
      // 先让「已导出」提示落到屏幕上，再触发下载。
      window.setTimeout(() => {
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, 260);
      exportTimer.current = window.setTimeout(() => {
        setExportNotice('');
        exportTimer.current = null;
      }, 3200);
    } catch (error) {
      if (exportTimer.current) window.clearTimeout(exportTimer.current);
      setExportNotice(error instanceof Error ? error.message : String(error));
      exportTimer.current = window.setTimeout(() => {
        setExportNotice('');
        exportTimer.current = null;
      }, 3600);
    }
  };

  const seekShot = (index: number): void => {
    const target = shots.slice(0, index).reduce((sum, shot) => sum + shot.duration, 0);
    setVideoTick(target);
    setVideoPlaying(false);
  };

  const updateShotDirection = (
    sceneId: string,
    patch: { duration?: number; size?: ShotSize; move?: CameraMove; transition?: ShotTransition },
  ): void => {
    const current = shots.find((shot) => shot.sceneId === sceneId);
    if (!current) return;
    const duration =
      patch.duration === undefined
        ? current.duration
        : Math.max(1, Math.min(60, Math.round(patch.duration)));
    const next = normalizeShotDirections(
      {
        ...shotDirections,
        [sceneId]: {
          sceneId,
          duration,
          size: patch.size ?? current.size,
          move: patch.move ?? current.move,
          transition: patch.transition ?? current.transition,
        },
      },
      baseShots.map((shot) => shot.sceneId),
    );
    try {
      localStorage.setItem(shotDirectionsKey, JSON.stringify(next));
      setShotDirections(next);
      setNotice(`镜头 ${current.index + 1} 调度已保存`);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const resetShotDirections = (): void => {
    try {
      localStorage.removeItem(shotDirectionsKey);
      setShotDirections({});
      setNotice('已恢复自动分镜时长与默认景别/运镜/硬切');
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  };

  const previewMerge = (): void => {
    try {
      const draft = storyFromText(mergeText, { title: `${chapterTitle} · 样片` });
      const result = mergeStoryDraft(story, draft, { mode: mergeMode, prefix: 'merge' });
      setMergeResult(result);
      setMergeError('');
    } catch (error) {
      setMergeResult(null);
      setMergeError(error instanceof Error ? error.message : String(error));
    }
  };

  const saveMerge = async (): Promise<void> => {
    if (!mergeResult || !onMergeStory || !mergeResult.report.valid) return;
    setMergeSaving(true);
    setMergeError('');
    try {
      await onMergeStory(mergeResult.story, {
        reason: 'merge',
        summary: mergeResult.report.summary,
      });
      setMergeOpen(false);
      setMergeResult(null);
      setMergeText('');
    } catch (error) {
      setMergeError(error instanceof Error ? error.message : String(error));
    } finally {
      setMergeSaving(false);
    }
  };

  const restoreStory = async (revisionId: string): Promise<void> => {
    if (!onRestoreStory) return;
    setRestoringId(revisionId);
    try {
      await onRestoreStory(revisionId);
      setHistoryOpen(false);
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="chapter-preview-overlay" onMouseDown={onClose}>
      <div className="chapter-preview" onMouseDown={(event) => event.stopPropagation()}>
        <header className="cp-head">
          <div className="cp-head-title">
            <span className="eyebrow">CHAPTER {String(chapterIndex).padStart(2, '0')} · RUNTIME PREVIEW</span>
            <b>{chapterTitle}</b>
            <small>
              {spec.name} · {story.scenes.length} 场景 / {story.edges.length} 条边 · {describeProfile(currentProfile)}
            </small>
          </div>
          <div className="cp-head-actions">
            <span className={`cp-gate-badge ${gateItem.passed ? 'pass' : 'fail'}`}>
              {gateItem.passed ? '门禁通过' : '门禁未通过'} · {gateItem.score}
            </span>
            <button
              className="ghost cp-history-open"
              onClick={() => setHistoryOpen(true)}
              title="查看故事图历史并回滚"
            >
              故事版本 · {storyRevisions?.length ?? 0}
            </button>
            <button
              className="ghost cp-merge-open"
              onClick={() => {
                setMergeOpen(true);
                setMergeResult(null);
                setMergeError('');
              }}
              title="把样片按场景合并回本章故事图"
            >
              合并样片
            </button>
            <button className="ghost cp-export" onClick={() => exportChapter()} title="按当前形态导出 ZIP">
              导出 ZIP
            </button>
            <button className="ghost cp-close" onClick={onClose} title="关闭预览">
              ×
            </button>
          </div>
        </header>
        {exportNotice && <div className="cp-export-toast">{exportNotice}</div>}
        {historyOpen && (
          <div className="cp-merge-dialog" role="dialog" aria-modal="true">
            <div className="cp-merge-card cp-history-card">
              <span className="eyebrow">STORY HISTORY</span>
              <h3>故事版本</h3>
              <p>
                每次保存故事图前，旧图会压入这里，最多保留 20 版。回滚前也会先保存当前版本，
                所以回滚本身可以再被回滚。
              </p>
              <div className="cp-history-list">
                {(storyRevisions ?? []).length === 0 && (
                  <div className="empty">还没有历史版本。分支编辑、样片合并或回滚后会出现在这里。</div>
                )}
                {(storyRevisions ?? []).map((revision) => (
                  <article className="cp-history-entry" key={revision.id}>
                    <div className="cp-history-main">
                      <b>
                        {new Date(revision.at).toLocaleString('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </b>
                      <span className={`cp-history-reason ${revision.reason}`}>
                        {revision.reason === 'merge'
                          ? '合并'
                          : revision.reason === 'branch'
                            ? '分支'
                            : revision.reason === 'restore'
                              ? '回滚'
                              : '手动'}
                      </span>
                    </div>
                    <small>
                      {revision.summary ?? '保存前旧图'} · {revision.story.scenes.length} 场景 /{' '}
                      {revision.story.edges.length} 条边
                    </small>
                    {revision.quality && (
                      <small className="cp-history-quality">
                        六形态 {revision.quality.ready}/{revision.quality.total} 可发布 ·{' '}
                        {CHAPTER_FORMATS.map(
                          (item) => `${FORMAT_SHORT[item.id]} ${revision.quality!.formats[item.id].score}`,
                        ).join(' · ')}
                      </small>
                    )}
                    <button
                      className="ghost"
                      disabled={!onRestoreStory || restoringId === revision.id}
                      onClick={() => void restoreStory(revision.id)}
                    >
                      {restoringId === revision.id ? '回滚中…' : '回滚到此版'}
                    </button>
                  </article>
                ))}
              </div>
              <div className="cp-merge-actions">
                <button className="ghost" onClick={() => setHistoryOpen(false)}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        )}
        {mergeOpen && (
          <div className="cp-merge-dialog" role="dialog" aria-modal="true">
            <div className="cp-merge-card">
              <span className="eyebrow">STORY MERGE</span>
              <h3>合并样片到本章</h3>
              <p>
                每段以 <b>## 场景标题</b> 开头。追加模式不动原结构；同名替换会按标题覆盖正文与素材，
                未匹配的场景仍然追加。
              </p>
              <div className="cp-merge-modes">
                <button
                  className={mergeMode === 'append' ? 'active' : ''}
                  onClick={() => {
                    setMergeMode('append');
                    setMergeResult(null);
                  }}
                >
                  追加到主线
                </button>
                <button
                  className={mergeMode === 'upsert' ? 'active' : ''}
                  onClick={() => {
                    setMergeMode('upsert');
                    setMergeResult(null);
                  }}
                >
                  同名替换 + 追加
                </button>
              </div>
              <textarea
                value={mergeText}
                onChange={(event) => {
                  setMergeText(event.target.value);
                  setMergeResult(null);
                }}
                placeholder={'## 墓碑\n墓碑上刻着陌生的名字。\n\n## 回声\n地下传来敲击声。'}
                spellCheck={false}
              />
              {mergeError && <div className="cp-merge-error">{mergeError}</div>}
              {mergeResult && (
                <div className={`cp-merge-report ${mergeResult.report.valid ? 'pass' : 'fail'}`}>
                  <b>{mergeResult.report.summary}</b>
                  <small>
                    匹配 {mergeResult.report.matchedScenes} · 新增边 {mergeResult.report.addedEdges} · 跳过样片边{' '}
                    {mergeResult.report.skippedDraftEdges}
                  </small>
                  {mergeResult.report.changes.length > 0 && (
                    <ul>
                      {mergeResult.report.changes.slice(0, 8).map((change, index) => (
                        <li key={`${change.type}-${change.sceneId}-${index}`}>
                          <span>{change.type}</span> {change.title} · {change.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                  {mergeResult.report.issues.length > 0 && (
                    <p className="cp-merge-issue">
                      {mergeResult.report.issues.slice(0, 3).map((issue) => issue.message).join('；')}
                    </p>
                  )}
                </div>
              )}
              <div className="cp-merge-actions">
                <button className="ghost" onClick={() => setMergeOpen(false)}>
                  取消
                </button>
                <button className="ghost" onClick={previewMerge} disabled={!mergeText.trim()}>
                  预览合并
                </button>
                <button
                  className="primary"
                  onClick={() => void saveMerge()}
                  disabled={
                    !mergeResult ||
                    !mergeResult.report.valid ||
                    !onMergeStory ||
                    mergeSaving
                  }
                >
                  {mergeSaving ? '保存中…' : '保存到本章'}
                </button>
              </div>
            </div>
          </div>
        )}
        {pendingGate && (
          <div className="cp-gate-dialog" role="dialog" aria-modal="true">
            <div className="cp-gate-card">
              <span className="eyebrow">RELEASE PREFLIGHT</span>
              <h3>质量门禁未通过</h3>
              <p>
                {spec.name} 当前 {gateItem.score} 分，门槛 ≥{gateItem.minScore}，状态
                {auditStatusLabel(gateItem.status)}。导出仍会带上门禁快照，但只能算试玩版。
              </p>
              <div className="cp-gate-path">
                {repairPlan.stages.map((stage) => (
                  <span key={stage.id}>
                    {stage.label}
                    {stage.mode === 'parallel' ? ' ∥' : ''}
                    <b>{stage.tasks.length}</b>
                  </span>
                ))}
              </div>
              {gate.repairs.length > 0 && (
                <div className="cp-gate-repairs">
                  {gate.repairs.slice(0, 3).map((item) => (
                    <div key={item.checkId}>
                      <b>P{item.priority} · {item.label}</b>
                      <small>{item.repair}</small>
                    </div>
                  ))}
                </div>
              )}
              <div className="cp-gate-actions">
                <div className="cp-gate-actions-left">
                  <button className="ghost cp-gate-plan" onClick={downloadRepairPlan}>
                    下载补齐计划
                  </button>
                  {onInsertWorkflow && (
                    <button className="ghost cp-gate-insert" onClick={insertRepairWorkflow}>
                      插入补齐工作流
                    </button>
                  )}
                </div>
                <div className="cp-gate-actions-right">
                  <button className="ghost" onClick={() => setPendingGate(false)}>
                    返回补齐
                  </button>
                  <button className="primary" onClick={() => exportChapter(true)}>
                    仍导出试玩版
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="cp-tabs">
          {CHAPTER_FORMATS.map((item) => {
            const score = gateMatrix.items.find((entry) => entry.format === item.id);
            return (
              <button
                key={item.id}
                className={`cp-tab${format === item.id ? ' active' : ''}${available.includes(item.id) ? ' available' : ''}`}
                data-format={item.id}
                onClick={() => setFormat(item.id)}
                title={
                  score
                    ? `${item.name}：${score.score} 分 · 门槛 ≥${score.minScore} · ${score.passed ? '通过' : '未通过'}`
                    : available.includes(item.id)
                      ? '本章已启用'
                      : '未勾选，仍可预览'
                }
              >
                <i />
                {item.short}
                {score && (
                  <span className={`cp-tab-score ${score.passed ? 'pass' : 'fail'}`}>{score.score}</span>
                )}
              </button>
            );
          })}
          <div className="cp-tabs-note">
            <b>六形态门禁 {gatePassed}/{gateMatrix.items.length}</b>
            {gateLowest ? ` · 最低 ${gateLowest.score} · ${gateLowest.name}` : ''}
            {` · ${available.includes(format) ? '当前已启用' : '当前未勾选 · 样片预览'}`}
          </div>
        </div>

        <div className="cp-body">
          {format === 'text' && (
            <div
              className="cp-reader"
              style={
                {
                  maxWidth: `${textPageWidth}px`,
                  width: '100%',
                  fontFamily: TEXT_FONT_STACKS[textFont] ?? TEXT_FONT_STACKS['serif'],
                  fontSize: `${textFontSize}px`,
                  lineHeight: textLineHeight,
                  '--cp-indent': `${textIndent}em`,
                  '--cp-align': textAlign,
                } as CSSProperties
              }
            >
              <div className="cp-reader-meta">
                <span>主线阅读</span>
                <small>{mainline.length} 场景 · 只走一条路线</small>
              </div>
              {mainline.map((item, index) => (
                <article className="cp-text-scene" key={item.id}>
                  <div className="cp-scene-index">{String(index + 1).padStart(2, '0')}</div>
                  <div className="cp-text-copy">
                    <h2>{item.title}</h2>
                    {paragraphs(item.content).map((part, partIndex) => (
                      <p key={`${item.id}-${partIndex}`}>{part}</p>
                    ))}
                  </div>
                </article>
              ))}
              <div className="cp-endmark">本章完</div>
            </div>
          )}

          {format === 'illustrated' && (
            <div className={`cp-illustrated${illustratedLayout === 'stacked' ? ' stacked' : ''}`}>
              {mainline.map((item, index) => {
                const assets = assetsFor(item, chapterMedia);
                const image = pickImage(assets);
                const captionMode = profileText(profiles.illustrated, 'captionDetail', 'provider');
                return (
                  <article className={`illustrated-scene${index % 2 === 1 ? ' alt' : ''}`} key={item.id}>
                    <figure className="illustrated-art" style={{ aspectRatio: illustratedAspect }}>
                      <Artwork asset={image} label={`场景 ${index + 1} · ${item.title}`} fit={illustratedFit} />
                      {showCaption && image && (
                        <figcaption>
                          <b>{item.title}</b>
                          {captionMode !== 'none' && (
                            <small>
                              {captionMode === 'prompt'
                                ? image.prompt ?? `${image.provider} · ${image.model}`
                                : `${image.provider} · ${image.model}`}
                            </small>
                          )}
                        </figcaption>
                      )}
                    </figure>
                    <div className="illustrated-copy">
                      <span className="cp-kicker">SCENE {String(index + 1).padStart(2, '0')}</span>
                      <h2>{item.title}</h2>
                      {paragraphs(item.content).map((part, partIndex) => (
                        <p key={`${item.id}-${partIndex}`}>{part}</p>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {format === 'interactive' && scene && (
            <div className="cp-play-layout">
              <main className="cp-play-main">
                <div className="cp-play-head">
                  <div>
                    <span className="cp-kicker">场景节点 · {runtime.sceneId}</span>
                    <h2>{scene.title}</h2>
                  </div>
                  <div className="cp-play-tools">
                    {allowBack && (
                      <button className="ghost" onClick={back} disabled={runtime.history.length === 0}>
                        回退
                      </button>
                    )}
                    <button className="ghost" onClick={restart}>
                      重开
                    </button>
                  </div>
                </div>
                <article className="cp-prose">
                  {paragraphs(scene.content).map((part, index) => (
                    <p key={`${scene.id}-${index}`}>{part}</p>
                  ))}
                </article>
                {ending ? (
                  <div className="cp-ending">
                    <b>到达结局</b>
                    <span>已访问 {runtime.visited.length} 个场景 · 本章分支结束</span>
                    <button className="primary" onClick={restart}>
                      从头开始
                    </button>
                  </div>
                ) : (
                  <div className={`cp-choices ${choiceLayout}`}>
                    <div className="cp-choices-head">
                      <span>选择出口</span>
                      {locked && <small>条件都不满足，检查变量或分支</small>}
                    </div>
                    {choices.map((choice) => (
                      <button
                        key={choice.edge.id}
                        className="cp-choice"
                        disabled={!choice.enabled}
                        onClick={() => choose(choice.edge.id)}
                      >
                        <span>{choice.label || '继续'}</span>
                        <small>
                          → {choice.edge.to}
                          {showConditions && choice.edge.condition ? ` · 条件 ${choice.edge.condition}` : ''}
                        </small>
                      </button>
                    ))}
                  </div>
                )}
                {(runtimeError || notice) && (
                  <div className={`cp-runtime-note${runtimeError ? ' error' : ''}`}>{runtimeError || notice}</div>
                )}
              </main>
              <aside className="cp-play-rail">
                {showVariables && (
                  <section>
                    <span className="cp-rail-label">变量</span>
                    <div className="cp-vars">
                      {Object.entries(runtime.variables).length === 0 && <small>本章没有变量</small>}
                      {Object.entries(runtime.variables).map(([key, value]) => (
                        <div className="cp-var" key={key}>
                          <span>{key}</span>
                          <b>{String(value)}</b>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                <section>
                  <span className="cp-rail-label">运行时</span>
                  <div className="cp-runtime-facts">
                    <span>已访问</span>
                    <b>{runtime.visited.length}</b>
                    <span>历史步数</span>
                    <b>{runtime.history.length}</b>
                    <span>状态</span>
                    <b>{ending ? '结束' : locked ? '卡住' : '可推进'}</b>
                  </div>
                </section>
                {endingSceneIds.length > 0 && (
                  <section>
                    <span className="cp-rail-label">结局收集</span>
                    <div className="cp-ending-head">
                      <b>{unlockedEndings.length} / {endingSceneIds.length}</b>
                      <small>{unlockedEndings.length === endingSceneIds.length ? '全收集' : '跨重开与读档保留'}</small>
                    </div>
                    <div className="cp-ending-list">
                      {galgamePlan.endings.map((item) => (
                        <span
                          key={item.sceneId}
                          className={unlockedEndings.includes(item.sceneId) ? 'is-unlocked' : ''}
                        >
                          <i>{item.label}</i>
                          {item.title}
                        </span>
                      ))}
                    </div>
                  </section>
                )}
                <div className="cp-save-row">
                  <button className="ghost" onClick={saveProgress}>
                    存档
                  </button>
                  <button className="ghost" onClick={loadProgress} disabled={!hasSave}>
                    读档
                  </button>
                </div>
                <small className="cp-rail-hint">存档槽只记录当前场景、变量与历史；分支数据仍在章节里。</small>
              </aside>
            </div>
          )}

          {format === 'galgame' && scene && (
            <div className="gal-wrap">
              <div
                className={`gal-stage${galEffect ? ` is-${galEffect}` : ''}`}
                style={
                  {
                    aspectRatio: `${profiles.galgame.width} / ${profiles.galgame.height}`,
                    ...galgameLayout.cssVars,
                  } as CSSProperties
                }
              >
                {(() => {
                  const plan = galgamePlan.scenes.find((item) => item.sceneId === scene.id);
                  const background = galLine && !galLine.background ? undefined : plan?.background;
                  const cg = galLine?.cg ? plan?.cg : undefined;
                  const standings = galLine
                    ? galLine.figures
                        .map((index) => plan?.figures[index - 1])
                        .filter((asset): asset is MediaAsset => Boolean(asset))
                    : (plan?.figures ?? []);
                  const bgm = plan?.bgm;
                  const voice = plan?.voice;
                  const voiceCue = galLine?.voice ? plan?.voice : undefined;
                  return (
                    <>
                      <div className="gal-backdrop">
                        {background ? (
                          <img src={background.url} alt={background.prompt ?? '场景背景'} />
                        ) : (
                          <div className="gal-backdrop-empty">
                            <span>BACKGROUND</span>
                            <small>{scene.id} · 背景待生成</small>
                          </div>
                        )}
                      </div>
                      {galEffect === 'flash' && <div className="gal-effect-flash" />}
                      {galEffect === 'black' && <div className="gal-effect-black" />}
                      {cg && (
                        <div className="gal-cg">
                          <img src={cg.url} alt={cg.prompt ?? '事件 CG'} />
                          <span className="gal-cg-badge">EVENT CG</span>
                        </div>
                      )}
                      <div className="gal-standings">
                        {showStanding &&
                          !cg &&
                          standings.map((asset) => (
                            <img key={asset.id} src={asset.url} alt={asset.prompt ?? '角色立绘'} />
                          ))}
                      </div>
                      <div className="gal-topline">
                        <span>CH.{String(chapterIndex).padStart(2, '0')}</span>
                        <small>{scene.title}</small>
                      </div>
                      {(bgm || voice) && (
                        <div className="gal-audio-hidden" aria-hidden="true">
                          {bgm && (
                            <audio
                              key={bgm.url}
                              ref={(element) => {
                                bgmRef.current = element;
                                if (element) {
                                  element.volume = bgmLevel;
                                  element.muted = bgmMuted;
                                }
                              }}
                              preload="auto"
                              src={bgm.url}
                              loop
                              autoPlay
                              onPlay={() => setBgmPlaying(true)}
                              onPause={() => setBgmPlaying(false)}
                            />
                          )}
                          {voiceCue && (
                            <audio
                              key={`${voiceCue.url}-${galLineIndex}`}
                              ref={(element) => {
                                voiceRef.current = element;
                                if (element) element.volume = voiceLevel;
                              }}
                              preload="auto"
                              src={voiceCue.url}
                              autoPlay
                              onPlay={() => setVoicePlaying(true)}
                              onPause={() => setVoicePlaying(false)}
                              onEnded={() => setVoicePlaying(false)}
                            />
                          )}
                        </div>
                      )}
                      <div
                        className="gal-dialogue"
                        style={{ '--gal-alpha': galgameDialogueOpacity } as CSSProperties}
                      >
                        {(!galLine || !galLine.narrative) && (
                          <div className="gal-speaker">
                            <i />
                            <span>{galgameSpeaker}</span>
                            <i />
                          </div>
                        )}
                        <div
                          className="gal-lines"
                          onClick={advanceGalgameLine}
                        >
                          {visibleText.trim() && paragraphs(visibleText).map((part, index) => (
                            <p key={`${scene.id}-${index}`}>{part}</p>
                          ))}
                          {!typingDone && <span className="gal-caret" />}
                        </div>
                        {(runtimeError || notice) && (
                          <div className={`cp-runtime-note${runtimeError ? ' error' : ''}`}>{runtimeError || notice}</div>
                        )}
                        {!galgameAtEnd ? (
                          <div className="gal-advance-row">
                            <button
                              className={`gal-advance${fastForward ? ' is-fast' : ''}`}
                              onClick={advanceGalgameLine}
                            >
                              <span>下一句</span>
                              <i>▼</i>
                            </button>
                          </div>
                        ) : ending ? (
                          <div className="gal-ending">
                            <span>本章结束</span>
                            <button className="ghost" onClick={restart}>
                              从开头重玩
                            </button>
                          </div>
                        ) : advanceOnly && typingDone ? (
                          <div className="gal-advance-row">
                            <button
                              className={`gal-advance${fastForward ? ' is-fast' : ''}`}
                              onClick={() => choose(choices[0]!.edge.id)}
                            >
                              <span>点击继续</span>
                              <i>▼</i>
                            </button>
                          </div>
                        ) : null}
                        {mixerOpen && (bgm || voice) && (
                          <div className="gal-mixer" role="group" aria-label="声音控制">
                            <div className="gal-mixer-head">
                              <span>声音</span>
                              <button type="button" onClick={() => setMixerOpen(false)} aria-label="关闭声音控制">
                                ×
                              </button>
                            </div>
                            {bgm && (
                              <div className="gal-mixer-row">
                                <span className="gal-mixer-label">BGM</span>
                                <button
                                  type="button"
                                  className="gal-mixer-play"
                                  onClick={toggleBgm}
                                  aria-label={bgmPlaying ? '暂停 BGM' : '播放 BGM'}
                                >
                                  {bgmPlaying ? 'Ⅱ' : '▶'}
                                </button>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  value={Math.round(bgmLevel * 100)}
                                  onChange={(event) => setBgmLevel(Number(event.target.value) / 100)}
                                  aria-label="BGM 音量"
                                />
                                <button
                                  type="button"
                                  className={`gal-mixer-mute${bgmMuted ? ' is-on' : ''}`}
                                  onClick={() => setBgmMuted((value) => !value)}
                                  aria-label={bgmMuted ? '取消静音' : '静音 BGM'}
                                >
                                  {bgmMuted ? '静音' : '原声'}
                                </button>
                              </div>
                            )}
                            {voice && (
                              <div className="gal-mixer-row">
                                <span className="gal-mixer-label">VOICE</span>
                                <button
                                  type="button"
                                  className="gal-mixer-play is-text"
                                  onClick={replayVoice}
                                  aria-label="重播语音"
                                >
                                  重播
                                </button>
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  value={Math.round(voiceLevel * 100)}
                                  onChange={(event) => setVoiceLevel(Number(event.target.value) / 100)}
                                  aria-label="语音音量"
                                />
                                <small>{voicePlaying ? '播放中' : '待播'}</small>
                              </div>
                            )}
                          </div>
                        )}
                        <div className="gal-controls">
                          <button
                            className={`gal-control${autoPlay ? ' is-on' : ''}`}
                            onClick={() => setAutoPlay((value) => !value)}
                            title="自动播放：台词显示完后自动进入下一句"
                          >
                            <i className="gal-dot" />
                            自动
                          </button>
                          <button
                            className={`gal-control${fastForward ? ' is-on' : ''}`}
                            onClick={() => setFastForward((value) => !value)}
                            title="快进：文字瞬时显示并快速推进"
                          >
                            <i className="gal-dot" />
                            快进
                          </button>
                          <span className="gal-control-sep" />
                          <button className="gal-control" onClick={back} disabled={runtime.history.length === 0}>
                            回退
                          </button>
                          <button className="gal-control" onClick={saveProgress}>
                            存档
                          </button>
                          <button className="gal-control" onClick={loadProgress} disabled={!hasSave}>
                            读档
                          </button>
                          {(bgm || voice) && (
                            <>
                              <span className="gal-control-sep" />
                              <button
                                className={`gal-control${mixerOpen ? ' is-on' : ''}`}
                                onClick={() => setMixerOpen((value) => !value)}
                                aria-expanded={mixerOpen}
                              >
                                声音
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      {!ending && typingDone && galgameAtEnd && !advanceOnly && choices.length > 0 && (
                        <div className="gal-choice-layer">
                          {choices.map((choice, index) => (
                            <button
                              key={choice.edge.id}
                              className="gal-choice"
                              disabled={!choice.enabled}
                              style={{ animationDelay: `${index * 55}ms` } as CSSProperties}
                              onClick={() => choose(choice.edge.id)}
                            >
                              <span className="gal-choice-index">{String(index + 1).padStart(2, '0')}</span>
                              <span className="gal-choice-main">{choice.label || '继续'}</span>
                              {choice.edge.condition && <small>{choice.edge.condition}</small>}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
              {(() => {
                const plan = galgamePlan.scenes.find((item) => item.sceneId === scene.id);
                if (!plan || plan.beats.length === 0) return null;
                const directives = plan.beats.filter((beat) => beat.kind === 'directive').length;
                return (
                  <div className="gal-beats">
                    <div className="gal-beats-head">
                      <span>演出序列</span>
                      <small>
                        {plan.beats.length} 拍 · {directives} 条指令 · {galgameLayout.density}{' '}
                        {galgameLayout.fontPx}px
                        {galgamePlan.warnings.length > 0 ? ` · ${galgamePlan.warnings.length} 条告警` : ''}
                      </small>
                    </div>
                    <div className="gal-beat-track">
                      {plan.beats.map((beat) => (
                        <span
                          key={beat.index}
                          className={`gal-beat ${beat.kind === 'directive' ? 'is-directive' : ''}${
                            beat.index === galLine?.beatIndex ? ' is-active' : ''
                          }`}
                          title={beat.raw}
                        >
                          <b>{beat.index}</b>
                          {beatLabel(beat)}
                        </span>
                      ))}
                    </div>
                    {galgamePlan.endings.length > 0 && (
                      <div className="gal-endings">
                        <span>
                          终局 <em>{unlockedEndings.length}/{endingSceneIds.length}</em>
                        </span>
                        {galgamePlan.endings.map((ending) => (
                          <b
                            key={ending.sceneId}
                            className={unlockedEndings.includes(ending.sceneId) ? 'is-unlocked' : 'is-locked'}
                          >
                            {ending.label} · {ending.title}
                            {unlockedEndings.includes(ending.sceneId) ? ' ✓' : ''}
                          </b>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
              {cgGallery.length > 0 && (
                <div className="gal-cg-gallery">
                  <div className="gal-cg-gallery-head">
                    <span>CG 鉴赏</span>
                    <small>
                      {cgGallery.length} 张 · 已解锁 {unlockedCgIndexes.length}/{cgGallery.length}
                    </small>
                  </div>
                  <div className="gal-cg-thumbs">
                    {cgGallery.map((entry, index) => {
                      const unlocked = cgUnlocked.has(entry.sceneId);
                      return (
                        <button
                          key={`${entry.sceneId}-${entry.asset.id}`}
                          type="button"
                          className={`gal-cg-thumb${unlocked ? '' : ' is-locked'}`}
                          disabled={!unlocked}
                          onClick={() => setCgViewerIndex(index)}
                          aria-label={unlocked ? `查看 CG：${entry.caption}` : `CG 未解锁：${entry.sceneId}`}
                        >
                          <span className="gal-cg-thumb-image">
                            <img src={entry.asset.url} alt={unlocked ? entry.caption : '未解锁 CG'} />
                            {!unlocked && (
                              <span className="gal-cg-lock">
                                <b>LOCKED</b>
                                <small>未解锁</small>
                              </span>
                            )}
                          </span>
                          <span className="gal-cg-thumb-caption">
                            <b>{entry.sceneId}</b>
                            <small>{unlocked ? entry.caption : '推进到该场景后解锁'}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {activeCg && cgViewerIndex !== null && (
                <div
                  className="gal-cg-viewer"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`CG 鉴赏：${activeCg.caption}`}
                  onClick={(event) => {
                    if (event.target === event.currentTarget) setCgViewerIndex(null);
                  }}
                >
                  <div className="gal-cg-viewer-top">
                    <div>
                      <span>CG 鉴赏</span>
                      <small>
                        {String(cgViewerPos + 1).padStart(2, '0')} / {String(unlockedCgIndexes.length).padStart(2, '0')}
                      </small>
                    </div>
                    <button type="button" className="gal-cg-viewer-close" onClick={() => setCgViewerIndex(null)}>
                      ×
                    </button>
                  </div>
                  <div className="gal-cg-viewer-stage">
                    <button
                      type="button"
                      className="gal-cg-viewer-nav is-prev"
                      disabled={cgPrevIndex === null}
                      onClick={() => cgPrevIndex !== null && setCgViewerIndex(cgPrevIndex)}
                      aria-label="上一张 CG"
                    >
                      ‹
                    </button>
                    <img src={activeCg.asset.url} alt={activeCg.caption} />
                    <button
                      type="button"
                      className="gal-cg-viewer-nav is-next"
                      disabled={cgNextIndex === null}
                      onClick={() => cgNextIndex !== null && setCgViewerIndex(cgNextIndex)}
                      aria-label="下一张 CG"
                    >
                      ›
                    </button>
                  </div>
                  <div className="gal-cg-viewer-foot">
                    <div>
                      <span>{activeCg.sceneId}</span>
                      <b>{activeCg.caption}</b>
                    </div>
                    <small>← → 切换 · Esc 关闭</small>
                  </div>
                </div>
              )}
              <div className="gal-caption">
                <span>
                  演出预览：{galgameSpeed}ms/字 · 第 {galLine ? galLine.index + 1 : 0}/
                  {galgameTimeline?.entries.length ?? 0} 句 · 对话框 {Math.round(galgameDialogueOpacity * 100)}% · BGM{' '}
                  {Math.round(bgmLevel * 100)}% · 语音 {Math.round(voiceLevel * 100)}% · 布局{' '}
                  {galgameLayout.density} {galgameLayout.fontPx}px/{galgameLayout.lineHeight}
                </span>
                <small>
                  WebGAL 导出按“角色：台词”解析；演出指令支持背景 / CG / 立绘 / BGM / 语音 / 等待；终局场景自动生成结局。
                </small>
              </div>
            </div>
          )}

          {format === 'video' && (
            <div className="cp-video">
              {shots.length === 0 ? (
                <div className="empty">没有分镜。先在本章添加场景。</div>
              ) : (
                <>
                  <div
                    className={`cp-video-stage${letterbox ? ' letterbox' : ''}`}
                    style={{ aspectRatio: `${profiles.video.width} / ${profiles.video.height}` }}
                  >
                    <div
                      key={videoCursor.shot?.id ?? 'empty'}
                      className={`cp-video-frame is-${videoCursor.shot?.transition ?? 'cut'}`}
                    >
                      {videoCursor.shot?.image ? (
                        <img src={videoCursor.shot.image.url} alt={videoCursor.shot.title} />
                      ) : videoCursor.shot?.clip ? (
                        <video src={videoCursor.shot.clip.url} muted autoPlay loop playsInline />
                      ) : (
                        <div className="cp-video-empty">
                          <span>SHOT {String((videoCursor.shot?.index ?? 0) + 1).padStart(2, '0')}</span>
                          <b>{videoCursor.shot?.title}</b>
                          <small>分镜图待生成 · 当前按场景时长预演</small>
                        </div>
                      )}
                    </div>
                    <div className="cp-video-shade" />
                    <div className="cp-video-top">
                      <span>{chapterTitle}</span>
                      <small>
                        {videoFps}fps · {clock(videoTick)} / {clock(totalVideo)}
                      </small>
                    </div>
                    {videoCursor.shot && (
                      <div className="cp-video-spec">
                        <b>{String(videoCursor.shot.index + 1).padStart(2, '0')}</b>
                        <span>{videoCursor.shot.title}</span>
                        <small>
                          {SHOT_SIZE_LABELS[videoCursor.shot.size]} · {CAMERA_MOVE_LABELS[videoCursor.shot.move]} ·{' '}
                          {SHOT_TRANSITION_LABELS[videoCursor.shot.transition]}
                        </small>
                      </div>
                    )}
                    {burnSubtitles && (
                      <div className="cp-video-subtitle" style={{ fontSize: `${subtitleSize}px` }}>
                        {videoSubtitle
                          ? videoSubtitle.lines.map((line, index) => <span key={`${videoSubtitle.index}-${index}`}>{line}</span>)
                          : '旁白待生成'}
                      </div>
                    )}
                  </div>
                  <div className="cp-video-controls">
                    <button className="primary" onClick={() => {
                      if (videoTick >= totalVideo) setVideoTick(0);
                      setVideoPlaying((playing) => !playing);
                    }}>
                      {videoPlaying ? '暂停' : '播放'}
                    </button>
                    <button
                      className="ghost"
                      onClick={() => seekShot(Math.max(0, (videoCursor.shot?.index ?? 0) - 1))}
                    >
                      上一镜
                    </button>
                    <button
                      className="ghost"
                      onClick={() => seekShot(Math.min(shots.length - 1, (videoCursor.shot?.index ?? 0) + 1))}
                    >
                      下一镜
                    </button>
                    <div className="cp-video-progress">
                      <i style={{ width: `${totalVideo > 0 ? (videoTick / totalVideo) * 100 : 0}%` }} />
                    </div>
                  </div>
                  <div className="cp-video-ruler">
                    <div className="cp-video-ruler-track">
                      {videoSegments.map(({ shot, start, width }) => (
                        <button
                          key={shot.id}
                          className={`cp-video-segment${videoCursor.shot?.id === shot.id ? ' active' : ''}`}
                          style={{ width: `${width}%` }}
                          title={`${shot.title} · ${shot.duration}s`}
                          onClick={() => seekShot(shot.index)}
                        >
                          <b>{String(shot.index + 1).padStart(2, '0')}</b>
                          <span>{clock(start)}</span>
                          <em>{shot.duration}s</em>
                        </button>
                      ))}
                      <i
                        className="cp-video-playhead"
                        style={{ left: `${totalVideo > 0 ? Math.min(100, (videoTick / totalVideo) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                  <div className="cp-video-tech">
                    <div>
                      <span>画幅</span>
                      <b>{videoRenderSpec.aspect}</b>
                      <small>{videoRenderSpec.width}×{videoRenderSpec.height}</small>
                    </div>
                    <div>
                      <span>编码</span>
                      <b>{videoRenderSpec.codecLabel}</b>
                      <small>{videoRenderSpec.profile}@{videoRenderSpec.level}</small>
                    </div>
                    <div>
                      <span>码率</span>
                      <b>{videoRenderSpec.bitrateMbps.toFixed(1)} Mbps</b>
                      <small>上限 {(videoRenderSpec.maxBitrate / 1e6).toFixed(0)}</small>
                    </div>
                    <div>
                      <span>音频</span>
                      <b>AAC {videoRenderSpec.audio.sampleRate / 1000} kHz</b>
                      <small>{Math.round(videoRenderSpec.audio.bitrate / 1000)} kbps · 立体声</small>
                    </div>
                    <div>
                      <span>预估体积</span>
                      <b>
                        {videoRenderSpec.estimatedBytes
                          ? `${(videoRenderSpec.estimatedBytes / 1024 / 1024).toFixed(1)} MB`
                          : '待估'}
                      </b>
                      <small>{videoRenderSpec.color.hdr ? 'Rec.2020 PQ' : 'Rec.709'} · GOP {videoRenderSpec.gop}</small>
                    </div>
                  </div>
                  <details className="cp-shot-board">
                    <summary className="cp-shot-board-head">
                      <span>镜头调度</span>
                      <b>{shots.length} 镜</b>
                      <small>
                        {Object.keys(shotDirections).length} 个手工覆盖 · 未覆盖沿用自动时长/中景固定/硬切
                      </small>
                      <i aria-hidden>调整</i>
                    </summary>
                    <div className="cp-shot-board-body">
                      <div className="cp-shot-board-tools">
                        <span>逐镜改时长、景别、运镜与转场，改动即时写入预演与导出。</span>
                        <button
                          className="ghost"
                          disabled={Object.keys(shotDirections).length === 0}
                          onClick={resetShotDirections}
                        >
                          恢复自动
                        </button>
                      </div>
                      <div className="cp-shot-table">
                      {shots.map((shot) => (
                        <div
                          key={shot.id}
                          className={`cp-shot-row${shotDirections[shot.sceneId] ? ' is-directed' : ''}`}
                        >
                          <span className="cp-shot-row-no">{String(shot.index + 1).padStart(2, '0')}</span>
                          <b title={shot.title}>{shot.title}</b>
                          <label>
                            <span>时长</span>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={shot.duration}
                              onChange={(event) =>
                                updateShotDirection(shot.sceneId, { duration: Number(event.target.value) })
                              }
                            />
                          </label>
                          <label>
                            <span>景别</span>
                            <select
                              value={shot.size}
                              onChange={(event) =>
                                updateShotDirection(shot.sceneId, { size: event.target.value as ShotSize })
                              }
                            >
                              {(Object.entries(SHOT_SIZE_LABELS) as Array<[ShotSize, string]>).map(([id, label]) => (
                                <option key={id} value={id}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>运镜</span>
                            <select
                              value={shot.move}
                              onChange={(event) =>
                                updateShotDirection(shot.sceneId, { move: event.target.value as CameraMove })
                              }
                            >
                              {(Object.entries(CAMERA_MOVE_LABELS) as Array<[CameraMove, string]>).map(([id, label]) => (
                                <option key={id} value={id}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>转场</span>
                            <select
                              value={shot.transition}
                              onChange={(event) =>
                                updateShotDirection(shot.sceneId, { transition: event.target.value as ShotTransition })
                              }
                            >
                              {(Object.entries(SHOT_TRANSITION_LABELS) as Array<[ShotTransition, string]>).map(([id, label]) => (
                                <option key={id} value={id}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button className="ghost cp-shot-seek" onClick={() => seekShot(shot.index)}>
                            定位
                          </button>
                        </div>
                      ))}
                      </div>
                    </div>
                  </details>
                  <div className="cp-video-note">
                    <span>
                      {profiles.video.width}×{profiles.video.height} · {videoFps}fps · 默认单镜 {videoSeconds}s ·{' '}
                      {burnSubtitles ? '烧录字幕' : '软字幕'} {subtitleSize}px · 旁白{' '}
                      {videoAudioPlan.tracks.narrationChars} 字 / 原声 {videoAudioPlan.tracks.voice} 段 / 音效{' '}
                      {videoAudioPlan.tracks.sfx} 条
                    </span>
                    <small>
                      时长、景别、运镜、转场已写入 SRT / CSV / render.json；音频计划写入 audio-plan.json
                      {videoAudioPlan.warnings.length > 0 ? ` · ${videoAudioPlan.warnings.length} 条音频告警` : ''}。
                    </small>
                  </div>
                </>
              )}
            </div>
          )}

          {format === 'game' && (
            <GameBridge
              chapterTitle={chapterTitle}
              story={story}
              profile={profiles.game}
              onDownload={downloadManifest}
            />
          )}
        </div>

        {savePanel && (
          <div
            className="cp-save-overlay"
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) setSavePanel(null);
            }}
          >
            <section className="cp-save-panel" role="dialog" aria-modal="true" aria-label="章节存档槽">
              <header className="cp-save-head">
                <div>
                  <span>SAVE / LOAD</span>
                  <b>{savePanel === 'save' ? '存入进度' : '读取进度'}</b>
                  <small>
                    {chapterTitle} · {STORY_SAVE_SLOT_COUNT} 个槽位 · 本地保存
                  </small>
                </div>
                <button type="button" className="cp-save-close" onClick={() => setSavePanel(null)} aria-label="关闭存档面板">
                  ×
                </button>
              </header>
              <div className="cp-save-grid">
                {saves.map((record, index) => (
                  <div key={index} className={`cp-save-slot${record ? ' has-data' : ''}`}>
                    <span className="cp-save-no">{String(index + 1).padStart(2, '0')}</span>
                    <button
                      type="button"
                      className="cp-save-main"
                      disabled={!record && savePanel === 'load'}
                      onClick={() => (savePanel === 'save' ? storeSlot(index) : restoreSlot(index))}
                    >
                      {record ? (
                        <>
                          <span
                            className="cp-save-thumb"
                            style={record.thumb ? { backgroundImage: `url(${record.thumb})` } : undefined}
                            aria-hidden="true"
                          />
                          <span className="cp-save-copy">
                            <b>{record.sceneTitle}</b>
                            <small>
                              {FORMAT_NAMES[record.form] ?? record.form} ·{' '}
                              {new Date(record.savedAt).toLocaleString('zh-CN', {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </small>
                            <i>{record.snippet || '（空场景）'}</i>
                          </span>
                          <em>{savePanel === 'save' ? '覆盖' : '读取'}</em>
                        </>
                      ) : (
                        <span className="cp-save-empty">
                          <b>空档</b>
                          <small>{savePanel === 'save' ? '点击存入当前进度' : '暂无可读取进度'}</small>
                        </span>
                      )}
                    </button>
                    {record && savePanel === 'save' && (
                      <button type="button" className="cp-save-clear" onClick={() => clearSlot(index)} title="清空该槽位" aria-label="清空该槽位">
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <footer className="cp-save-foot">
                <span>存档只存在本机浏览器；换设备或清缓存会丢失。</span>
                <span>覆盖会替换原槽位进度。</span>
              </footer>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function GameBridge({
  chapterTitle,
  story,
  profile,
  onDownload,
}: {
  chapterTitle: string;
  story: StoryGraph;
  profile: FormatProfile;
  onDownload: (manifest: GameManifest) => void;
}) {
  const manifest = useMemo(
    () =>
      buildGameManifest(story, chapterTitle, {
        quality: profile.quality,
        detail: profile.detail,
        width: profile.width,
        height: profile.height,
        target: profileText(profile, 'target', 'pc'),
        interaction: profileText(profile, 'interaction', 'explore'),
        artStyle: profileText(profile, 'artStyle', 'stylized-realism'),
        verticalSliceMinutes: profileNumber(profile, 'verticalSliceMinutes', 15),
      }),
    [chapterTitle, profile, story],
  );
  const settings = manifest.settings;
  return (
    <div className="cp-game">
      <div className="cp-game-top">
        <div>
          <span className="eyebrow">GODOT DATA BRIDGE · AAA 设计态</span>
          <h2>叙事游戏导出清单</h2>
          <p>
            StoryGraph 先导出为 Godot 可读的 manifest；场景、对白、选项、条件与变量都保留结构化。
            Blender 资产按 <code>sceneId + role</code> 对齐。当前不生成 3A 场景，只保证数据桥可导入。
          </p>
        </div>
        <button className="primary" onClick={() => onDownload(manifest)}>
          下载 Godot JSON
        </button>
      </div>

      <div className="cp-game-stats">
        <div><b>{manifest.stats.scenes}</b><span>场景</span></div>
        <div><b>{manifest.stats.choices}</b><span>选择边</span></div>
        <div><b>{manifest.stats.variables}</b><span>变量</span></div>
        <div><b>{manifest.stats.media}</b><span>场景媒体</span></div>
        <div><b>{manifest.entry}</b><span>入口</span></div>
      </div>

      <div className="cp-game-spec">
        <span>
          {QUALITY_LABELS[settings.quality as keyof typeof QUALITY_LABELS] ?? settings.quality} · 精细 {settings.detail}
        </span>
        <span>
          {settings.width}×{settings.height}
        </span>
        <span>{settings.target}</span>
        <span>{settings.interaction}</span>
        <span>{settings.artStyle}</span>
        <span>{settings.verticalSliceMinutes} 分钟 slice</span>
      </div>

      <div className="cp-pipeline">
        <div>
          <span>01</span>
          <b>StoryGraph</b>
          <small>章节唯一事实源</small>
        </div>
        <i />
        <div>
          <span>02</span>
          <b>Godot 4</b>
          <small>场景 / 对话 / 选择 / 状态</small>
        </div>
        <i />
        <div>
          <span>03</span>
          <b>Blender</b>
          <small>角色 / 场景 / 分镜预演</small>
        </div>
      </div>

      <div className="cp-game-grid">
        <div className="cp-game-scenes">
          {manifest.scenes.map((scene) => (
            <div className={`cp-game-scene${scene.ending ? ' ending' : ''}`} key={scene.id}>
              <div>
                <span>{scene.id}</span>
                <b>{scene.title}</b>
              </div>
              <small>
                {scene.choices.length} 出口
                {scene.ending ? ' · 结局' : ''}
                {scene.media.length > 0 ? ` · ${scene.media.length} 资产` : ''}
              </small>
              {scene.choices.length > 0 && (
                <div className="cp-game-choices">
                  {scene.choices.map((choice) => (
                    <span key={choice.id}>
                      {choice.label || '继续'} → {choice.to}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="cp-game-json">
          <div className="cp-game-json-head">
            <span>manifest preview</span>
            <small>{manifest.schema}</small>
          </div>
          <pre>{JSON.stringify(manifest, null, 2)}</pre>
        </div>
      </div>
      <div className="cp-game-note">
        <span>长期目标：叙事向 AAA 游戏。</span>
        <small>运行时走 Godot，资产与预演走 Blender；规模化表演与角色资产等 Fable 5.2 一代再谈。</small>
      </div>
    </div>
  );
}





