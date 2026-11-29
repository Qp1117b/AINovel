import { useMemo, useState } from 'react';
import {
  CHAPTER_FORMATS,
  FORMAT_PROFILE_SPECS,
  GATE_STATUSES,
  QUALITY_LABELS,
  QUALITY_LEVELS,
  applyQualityPreset,
  auditChapterFormats,
  auditStatusLabel,
  describeProfile,
  describeTypography,
  resolveTypography,
  typographyFindings,
  evaluateFormatGate,
  type ChapterFormat,
  type FormatFieldSpec,
  type FormatGatePolicy,
  type FormatGateStatus,
  type FormatProfiles,
  type FormatValue,
  type FormatProfile,
  type MediaAsset,
  type QualityLevel,
  type StoryGraph,
} from '@engine/core';

interface Props {
  profiles: FormatProfiles;
  activeFormats: ChapterFormat[];
  story: StoryGraph;
  media: MediaAsset[] | undefined;
  onSave: (profiles: FormatProfiles) => Promise<void>;
  /** 覆盖项目内所有章节，并把当前草稿设为新章节默认 */
  onApplyAll: (profiles: FormatProfiles) => Promise<number>;
  onClose: () => void;
}

const RESOLUTION_PRESETS = [
  { label: '1080p', width: 1920, height: 1080 },
  { label: '1440p', width: 2560, height: 1440 },
  { label: '4K', width: 3840, height: 2160 },
  { label: '竖屏', width: 1080, height: 1920 },
];

export function FormatSettingsDialog({ profiles, activeFormats, story, media, onSave, onApplyAll, onClose }: Props) {
  const [draft, setDraft] = useState<FormatProfiles>(() => structuredClone(profiles));
  const [selected, setSelected] = useState<ChapterFormat>(activeFormats[0] ?? 'text');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applyAllArmed, setApplyAllArmed] = useState(false);

  const spec = FORMAT_PROFILE_SPECS[selected];
  const profile = draft[selected];
  const audits = useMemo(() => auditChapterFormats(story, media ?? [], draft), [draft, media, story]);
  const audit = audits[selected];
  const gate = useMemo(
    () =>
      evaluateFormatGate(audits, {
        formats: [selected],
        minScore: profile.gate.minScore,
        allowedStatuses: profile.gate.allowedStatuses,
      }),
    [audits, profile.gate.allowedStatuses, profile.gate.minScore, selected],
  );
  const gateItem = gate.items[0]!;

  const patchFormat = (patch: Partial<FormatProfile>): void => {
    setDraft((current) => ({
      ...current,
      [selected]: { ...current[selected], ...patch },
    }));
  };

  const patchValue = (key: string, value: FormatValue): void => {
    setDraft((current) => ({
      ...current,
      [selected]: {
        ...current[selected],
        values: { ...current[selected].values, [key]: value },
      },
    }));
  };

  const patchGate = (patch: Partial<FormatGatePolicy>): void => {
    setDraft((current) => ({
      ...current,
      [selected]: {
        ...current[selected],
        gate: { ...current[selected].gate, ...patch },
      },
    }));
  };

  const toggleGateStatus = (status: FormatGateStatus): void => {
    const current = profile.gate.allowedStatuses;
    const next = current.includes(status)
      ? current.filter((item) => item !== status)
      : [...current, status];
    patchGate({ allowedStatuses: next.length > 0 ? next : ['ready'] });
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const applyAll = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await onApplyAll(draft);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setApplyAllArmed(false);
    } finally {
      setBusy(false);
    }
  };

  const field = (fieldSpec: FormatFieldSpec) => {
    const value = profile.values[fieldSpec.key] ?? fieldSpec.default;
    const id = `${selected}-${fieldSpec.key}`;
    if (fieldSpec.type === 'toggle') {
      return (
        <label className="fmt-toggle" htmlFor={id} key={fieldSpec.key}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => patchValue(fieldSpec.key, event.target.checked)}
          />
          <span>{fieldSpec.label}</span>
        </label>
      );
    }
    if (fieldSpec.type === 'select') {
      return (
        <label className="fmt-field" htmlFor={id} key={fieldSpec.key}>
          <span>{fieldSpec.label}</span>
          <select
            id={id}
            className="rp-input"
            value={String(value)}
            onChange={(event) => patchValue(fieldSpec.key, event.target.value)}
          >
            {fieldSpec.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      );
    }
    if (fieldSpec.type === 'range') {
      return (
        <label className="fmt-field fmt-range" htmlFor={id} key={fieldSpec.key}>
          <span>
            {fieldSpec.label}
            <b>
              {Number(value).toFixed(fieldSpec.step && fieldSpec.step < 1 ? 2 : 0)}
              {fieldSpec.unit}
            </b>
          </span>
          <input
            id={id}
            type="range"
            min={fieldSpec.min}
            max={fieldSpec.max}
            step={fieldSpec.step ?? 1}
            value={Number(value)}
            onChange={(event) => patchValue(fieldSpec.key, Number(event.target.value))}
          />
        </label>
      );
    }
    return (
      <label className="fmt-field" htmlFor={id} key={fieldSpec.key}>
        <span>{fieldSpec.label}</span>
        <input
          id={id}
          type="number"
          className="rp-input"
          min={fieldSpec.min}
          max={fieldSpec.max}
          step={fieldSpec.step ?? 1}
          value={Number(value)}
          onChange={(event) => patchValue(fieldSpec.key, Number(event.target.value))}
        />
      </label>
    );
  };

  return (
    <div className="format-settings-overlay" onMouseDown={onClose}>
      <div className="format-settings" onMouseDown={(event) => event.stopPropagation()}>
        <header className="fmt-head">
          <div>
            <span className="eyebrow">CHAPTER FORMAT PROFILES</span>
            <b>章节形态参数</b>
            <small>六种形态各自保存画质、精细度、渲染尺寸和形态专属参数；预览会按这套规格渲染。</small>
          </div>
          <button className="ghost cp-close" onClick={onClose} disabled={busy}>
            ×
          </button>
        </header>

        <div className="fmt-body">
          <aside className="fmt-list">
            {CHAPTER_FORMATS.map((item) => {
              const itemProfile = draft[item.id];
              return (
                <button
                  key={item.id}
                  className={`fmt-item${selected === item.id ? ' active' : ''}`}
                  data-format={item.id}
                  onClick={() => setSelected(item.id)}
                >
                  <span>
                    <i />
                    {item.short}
                    {activeFormats.includes(item.id) && <em>启用</em>}
                    <b className={`fmt-score ${audits[item.id].status}`}>{audits[item.id].score}</b>
                  </span>
                  <small>{describeProfile(itemProfile)}</small>
                </button>
              );
            })}
            <div className="fmt-list-note">未启用的形态也可以先配好，发布时再勾选。</div>
          </aside>

          <main className="fmt-main">
            <div className="fmt-title">
              <span>{spec.id.toUpperCase()}</span>
              <h2>{spec.name}</h2>
              <p>{spec.summary}</p>
            </div>

            {(selected === 'text' || selected === 'illustrated') && (() => {
              const typo = resolveTypography(profile);
              const warns = typographyFindings(typo).filter((item) => item.level === 'warn');
              return (
                <div className="fmt-typo">
                  <span>排版</span>
                  <b>{describeTypography(typo)}</b>
                  <small>
                    {warns.length === 0
                      ? '参数健康：字号、行高与行宽都在可读区间'
                      : `${warns.length} 条需注意 · ${warns[0]!.message}`}
                  </small>
                </div>
              );
            })()}

            <section className="fmt-quality">
              <div className="fmt-quality-head">
                <h3>内容质量</h3>
                <span className={`fmt-verdict ${audit.status}`}>
                  {audit.score}/100 · {auditStatusLabel(audit.status)}
                </span>
              </div>
              <div className="fmt-target">
                {audit.quality.toUpperCase()} 目标 · 正文 ≥ {audit.target.bodyChars} 字 · 素材覆盖 ≥
                {Math.round(audit.target.mediaCoverage * 100)}% · {audit.target.width}×{audit.target.height}
              </div>
              <div className="fmt-policy">
                <div className="fmt-policy-score">
                  <span>发布最低分</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={profile.gate.minScore}
                    onChange={(event) => patchGate({ minScore: Number(event.target.value) })}
                  />
                  <b>{profile.gate.minScore}</b>
                </div>
                <div className="fmt-policy-status">
                  <span>允许状态</span>
                  {GATE_STATUSES.map((status) => (
                    <button
                      type="button"
                      key={status}
                      className={profile.gate.allowedStatuses.includes(status) ? 'on' : ''}
                      onClick={() => toggleGateStatus(status)}
                    >
                      {auditStatusLabel(status)}
                    </button>
                  ))}
                </div>
              </div>
              <div className={`fmt-gate ${gateItem.passed ? 'pass' : 'fail'}`}>
                <b>{gateItem.passed ? '发布门禁通过' : '发布门禁未通过'}</b>
                <small>{gateItem.threshold}</small>
              </div>
              <div className="fmt-checks">
                {audit.checks.map((item) => (
                  <div className={`fmt-check ${item.status}`} key={item.id}>
                    <i />
                    <b>{item.label}</b>
                    <small>{item.detail}</small>
                  </div>
                ))}
              </div>
              {gate.repairs.length > 0 && (
                <div className="fmt-repairs">
                  <h4>{gateItem.passed ? '可优化项' : '补齐优先级'}</h4>
                  {gate.repairs.slice(0, 5).map((item) => (
                    <div className={`fmt-repair p${item.priority}`} key={`${item.format}-${item.checkId}`}>
                      <span>P{item.priority}</span>
                      <b>{item.label}</b>
                      <small>{item.repair}</small>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="fmt-section">
              <h3>输出规格</h3>
              <div className="fmt-grid">
                <label className="fmt-field">
                  <span>画质档位</span>
                  <select
                    className="rp-input"
                    value={profile.quality}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        [selected]: applyQualityPreset(selected, current[selected], event.target.value as QualityLevel),
                      }))
                    }
                  >
                    {QUALITY_LEVELS.map((quality) => (
                      <option key={quality} value={quality}>
                        {QUALITY_LABELS[quality]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="fmt-field fmt-range">
                  <span>
                    精细度
                    <b>{profile.detail}</b>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={profile.detail}
                    onChange={(event) => patchFormat({ detail: Number(event.target.value) })}
                  />
                </label>
                <label className="fmt-field">
                  <span>渲染宽度</span>
                  <input
                    type="number"
                    className="rp-input"
                    min={320}
                    max={7680}
                    value={profile.width}
                    onChange={(event) => patchFormat({ width: Number(event.target.value) })}
                  />
                </label>
                <label className="fmt-field">
                  <span>渲染高度</span>
                  <input
                    type="number"
                    className="rp-input"
                    min={240}
                    max={4320}
                    value={profile.height}
                    onChange={(event) => patchFormat({ height: Number(event.target.value) })}
                  />
                </label>
              </div>
              <div className="fmt-presets">
                {RESOLUTION_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    className={`fmt-preset${
                      profile.width === preset.width && profile.height === preset.height ? ' active' : ''
                    }`}
                    onClick={() => patchFormat({ width: preset.width, height: preset.height })}
                  >
                    {preset.label}
                    <small>
                      {preset.width}×{preset.height}
                    </small>
                  </button>
                ))}
              </div>
            </section>

            {spec.groups.map((group) => (
              <section className="fmt-section" key={group.title}>
                <h3>{group.title}</h3>
                <div className="fmt-grid">{group.fields.map(field)}</div>
              </section>
            ))}

            {(error) && <div className="fmt-error">{error}</div>}
          </main>
        </div>

        <footer className="fmt-foot">
          <span>保存只影响本章；应用到全部章节会覆盖本项目所有章，并作为之后新章节的默认。</span>
          <div className="row">
            {applyAllArmed ? (
              <>
                <button className="ghost fmt-apply-confirm" onClick={() => setApplyAllArmed(false)} disabled={busy}>
                  取消覆盖
                </button>
                <button className="primary fmt-apply-danger" onClick={() => void applyAll()} disabled={busy}>
                  {busy ? '应用中…' : '确认覆盖全部章节'}
                </button>
              </>
            ) : (
              <button className="ghost" onClick={() => setApplyAllArmed(true)} disabled={busy || !draft}>
                应用到全部章节
              </button>
            )}
            <button className="ghost" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="primary" onClick={() => void save()} disabled={busy}>
              {busy ? '保存中…' : '保存参数'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
