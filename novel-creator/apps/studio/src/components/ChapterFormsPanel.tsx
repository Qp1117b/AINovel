import {
  CHAPTER_FORMATS,
  describeProfile,
  normalizeFormats,
  validateStory,
  type ChapterFormat,
  type FormatProfiles,
  type StoryGraph,
} from '@engine/core';

interface Props {
  formats: ChapterFormat[] | undefined;
  story: StoryGraph;
  profiles: FormatProfiles | null;
  busy: boolean;
  onToggle: (format: ChapterFormat) => void;
  onEditStory: () => void;
  onSettings: () => void;
  onPreview: () => void;
}

export function ChapterFormsPanel({
  formats,
  story,
  profiles,
  busy,
  onToggle,
  onEditStory,
  onSettings,
  onPreview,
}: Props) {
  const active = normalizeFormats(formats);
  const branches = story.edges.filter((edge) => edge.kind === 'choice').length;
  const issues = validateStory(story).filter((issue) => issue.severity === 'error');
  const primary = active[0] ?? 'text';
  const profile = profiles?.[primary];

  return (
    <section className="formats-panel">
      <div className="panel-head">
        <h3 style={{ margin: 0 }}>章节实现形态</h3>
        <span className="format-count">{active.length} / 6</span>
      </div>
      <div className="format-grid">
        {CHAPTER_FORMATS.map((spec) => (
          <button
            key={spec.id}
            className={`format-chip${active.includes(spec.id) ? ' active' : ''}`}
            data-format={spec.id}
            title={spec.description}
            disabled={busy}
            onClick={() => onToggle(spec.id)}
          >
            <i />
            {spec.short}
          </button>
        ))}
      </div>
      <div className="story-bar">
        <span>
          {story.scenes.length} 场景 · {branches} 分支
          {issues.length > 0 ? ` · ${issues.length} 个错误` : ''}
        </span>
      </div>
      <div className="row story-actions">
        <button className="ghost" onClick={onEditStory}>
          分支编辑
        </button>
        <button className="ghost" onClick={onSettings}>
          形态参数
        </button>
      </div>
      <div className="row story-actions">
        <button className="primary" onClick={onPreview}>
          预览六形态
        </button>
      </div>
      {profile && (
        <small className="format-profile">
          {CHAPTER_FORMATS.find((spec) => spec.id === primary)?.short} · {describeProfile(profile)}
          {active.length > 1 ? ` · 另 ${active.length - 1} 套独立规格` : ''}
        </small>
      )}
      <small className="format-hint">
        {CHAPTER_FORMATS.find((spec) => spec.id === active[0])?.description}
        {active.length > 1 ? ` · 另 ${active.length - 1} 种表现共用同一张分支图` : ''}
      </small>
    </section>
  );
}
