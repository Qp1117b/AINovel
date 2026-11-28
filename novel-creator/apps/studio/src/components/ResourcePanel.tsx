import { useState } from 'react';

import type { MediaKind } from '@engine/core';
import { mediaPreset } from '@engine/media';
import {
  PRESETS,
  mediaCatalogFor,
  mediaSettingsFromPreset,
  presetById,
  type MediaSettings,
  type PresetId,
  type ResourceConfig,
} from '../resource';

export interface ProbeModel {
  id: string;
  name?: string;
  contextLength?: number;
}

export interface ProbeState {
  status: 'idle' | 'testing' | 'ok' | 'fail';
  message: string;
  models: ProbeModel[];
  latencyMs?: number;
}

interface Props {
  open: boolean;
  draft: ResourceConfig;
  probe: ProbeState;
  running: boolean;
  onChange: (patch: Partial<ResourceConfig>) => void;
  onPreset: (id: PresetId) => void;
  onProbe: () => void;
  onApply: () => void;
  onClose: () => void;
}

type Tab = 'text' | MediaKind;

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'text', label: '文本', hint: 'LLM' },
  { id: 'image', label: '图像', hint: 'T2I' },
  { id: 'audio', label: '音频', hint: 'TTS' },
  { id: 'video', label: '视频', hint: 'T2V' },
];

function MediaPanel({
  kind,
  value,
  onChange,
}: {
  kind: MediaKind;
  value: MediaSettings;
  onChange: (next: MediaSettings) => void;
}) {
  const catalog = mediaCatalogFor(kind);
  const preset = mediaPreset(kind, value.presetId);
  const patch = (next: Partial<MediaSettings>): void => onChange({ ...value, ...next });
  const isVideo = kind === 'video';

  return (
    <>
      <section className="rp-section">
        <div className="rp-row rp-row-between">
          <div className="rp-label">启用能力</div>
          <label className="rp-switch">
            <input type="checkbox" checked={value.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
            <span>{value.enabled ? '已启用' : '未启用'}</span>
          </label>
        </div>
        <select
          className="rp-input"
          value={value.presetId}
          onChange={(e) => onChange(mediaSettingsFromPreset(kind, e.target.value, value.enabled))}
        >
          {catalog.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <div className="rp-note">{preset.note}</div>
        {preset.requiresKey && !value.apiKey && <small className="rp-hint">该供应商需要 API Key；留空无法调用。</small>}
      </section>

      {value.enabled && (
        <>
          <section className="rp-section">
            <div className="rp-label">端点与凭据</div>
            <div className="rp-grid">
              <label className="rp-field">
                <span>API 根地址</span>
                <input
                  className="rp-input"
                  value={value.baseUrl}
                  spellCheck={false}
                  placeholder={preset.baseUrl}
                  onChange={(e) => patch({ baseUrl: e.target.value })}
                />
              </label>
              <label className="rp-field">
                <span>{isVideo ? '提交路由' : kind === 'image' ? '生成路由' : '合成路由'}</span>
                <input
                  className="rp-input"
                  value={value.path}
                  spellCheck={false}
                  placeholder={preset.path}
                  onChange={(e) => patch({ path: e.target.value })}
                />
              </label>
            </div>
            {isVideo && (
              <div className="rp-grid">
                <label className="rp-field">
                  <span>查询路由（{'{id}'} 占位）</span>
                  <input
                    className="rp-input"
                    value={value.queryPath}
                    spellCheck={false}
                    placeholder={preset.queryPath ?? '/tasks/{id}'}
                    onChange={(e) => patch({ queryPath: e.target.value })}
                  />
                </label>
                <label className="rp-field">
                  <span>取文件路由（可选）</span>
                  <input
                    className="rp-input"
                    value={value.filePath}
                    spellCheck={false}
                    placeholder={preset.filePath ?? ''}
                    onChange={(e) => patch({ filePath: e.target.value })}
                  />
                </label>
              </div>
            )}
            <label className="rp-field">
              <span>API Key <em>只存本机</em></span>
              <input
                className="rp-input"
                type="password"
                value={value.apiKey}
                spellCheck={false}
                placeholder={
                  preset.id === 'pollinations-image'
                    ? '可选：Pollinations token'
                    : preset.requiresKey
                      ? 'sk-…'
                      : '可选，留空走公共额度'
                }
                onChange={(e) => patch({ apiKey: e.target.value })}
              />
            </label>
            <label className="rp-field">
              <span>模型</span>
              <input
                className="rp-input"
                value={value.model}
                list={`rp-models-${kind}`}
                spellCheck={false}
                onChange={(e) => patch({ model: e.target.value })}
              />
              <datalist id={`rp-models-${kind}`}>
                {preset.models.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </label>
            <label className="rp-check">
              <input type="checkbox" checked={value.viaProxy} onChange={(e) => patch({ viaProxy: e.target.checked })} />
              经工作台 /api/media 同源转发（浏览器直连被 CORS 拦时保持开启）
            </label>
          </section>

          <section className="rp-section">
            <div className="rp-label">默认生成参数</div>
            {kind === 'image' && (
              <div className="rp-grid">
                <label className="rp-field">
                  <span>尺寸</span>
                  <input className="rp-input" value={value.size} onChange={(e) => patch({ size: e.target.value })} />
                </label>
                <label className="rp-field">
                  <span>像素宽 / 高</span>
                  <div className="rp-row">
                    <input
                      className="rp-input rp-num"
                      type="number"
                      min={64}
                      max={8192}
                      value={value.width}
                      onChange={(e) => patch({ width: Number(e.target.value) })}
                    />
                    <input
                      className="rp-input rp-num"
                      type="number"
                      min={64}
                      max={8192}
                      value={value.height}
                      onChange={(e) => patch({ height: Number(e.target.value) })}
                    />
                  </div>
                </label>
              </div>
            )}
            {kind === 'audio' && (
              <div className="rp-grid">
                <label className="rp-field">
                  <span>默认音色</span>
                  <input
                    className="rp-input"
                    value={value.voiceId}
                    list={`rp-voices-${kind}`}
                    spellCheck={false}
                    onChange={(e) => patch({ voiceId: e.target.value })}
                  />
                  <datalist id={`rp-voices-${kind}`}>
                    {(preset.voices ?? []).map((voice) => (
                      <option key={voice} value={voice} />
                    ))}
                  </datalist>
                </label>
                <label className="rp-field">
                  <span>格式</span>
                  <input className="rp-input" value={value.format} onChange={(e) => patch({ format: e.target.value })} />
                </label>
              </div>
            )}
            {isVideo && (
              <div className="rp-grid">
                <label className="rp-field">
                  <span>时长（秒）</span>
                  <input
                    className="rp-input"
                    type="number"
                    min={1}
                    max={30}
                    value={value.duration}
                    onChange={(e) => patch({ duration: Number(e.target.value) })}
                  />
                </label>
                <label className="rp-field">
                  <span>画幅</span>
                  <input className="rp-input" value={value.ratio} onChange={(e) => patch({ ratio: e.target.value })} />
                </label>
                <label className="rp-field">
                  <span>分辨率</span>
                  <input
                    className="rp-input"
                    value={value.resolution}
                    onChange={(e) => patch({ resolution: e.target.value })}
                  />
                </label>
              </div>
            )}
          </section>

          <section className="rp-section">
            <div className="rp-label">媒体计费</div>
            <label className="rp-field">
              <span>每次生成 ¥</span>
              <input
                className="rp-input"
                type="number"
                min={0}
                step={0.01}
                value={value.perCall}
                onChange={(e) => patch({ perCall: Number(e.target.value) })}
              />
              <small>按次计入预算账；供应商按量/分辨率计价时可填均价，0 表示不估价。</small>
            </label>
          </section>
        </>
      )}
    </>
  );
}

export function ResourcePanel({
  open,
  draft,
  probe,
  running,
  onChange,
  onPreset,
  onProbe,
  onApply,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>('text');
  if (!open) return null;
  const preset = presetById(draft.presetId);
  const openai = draft.kind === 'openai';
  const media = tab === 'text' ? null : draft[tab];

  return (
    <div className="resource-overlay" onMouseDown={onClose}>
      <aside className="resource-panel" onMouseDown={(e) => e.stopPropagation()} aria-label="资源与模型设置">
        <header className="rp-head">
          <div>
            <h2>资源与模型</h2>
            <p>文本、图像、音频、视频后端集中在一处；只存本机浏览器。</p>
          </div>
          <button className="ghost rp-close" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <nav className="rp-tabs" aria-label="能力分类">
          {TABS.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? 'active' : ''}
              onClick={() => setTab(item.id)}
            >
              <span>{item.label}</span>
              <small>{item.hint}</small>
              {item.id !== 'text' && draft[item.id].enabled && <i />}
            </button>
          ))}
        </nav>

        {tab === 'text' && (
          <>
            <section className="rp-section">
              <div className="rp-label">接入方式</div>
              <select
                className="rp-input"
                value={draft.presetId}
                onChange={(e) => onPreset(e.target.value as PresetId)}
              >
                {PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              <div className="rp-note">{preset.note}</div>
            </section>

            {openai && (
              <>
                <section className="rp-section">
                  <div className="rp-grid">
                    <label className="rp-field">
                      <span>API 根地址</span>
                      <input
                        className="rp-input"
                        value={draft.baseUrl}
                        placeholder="https://api.example.com/v1"
                        spellCheck={false}
                        onChange={(e) => onChange({ baseUrl: e.target.value })}
                      />
                    </label>
                    <label className="rp-field">
                      <span>Chat 路由</span>
                      <input
                        className="rp-input"
                        value={draft.chatPath}
                        placeholder="/chat/completions"
                        spellCheck={false}
                        onChange={(e) => onChange({ chatPath: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="rp-field">
                    <span>API Key <em>可留空</em></span>
                    <input
                      className="rp-input"
                      type="password"
                      value={draft.apiKey}
                      placeholder={preset.id === 'pollinations' ? '免费端点无需填写' : 'sk-…'}
                      spellCheck={false}
                      onChange={(e) => onChange({ apiKey: e.target.value })}
                    />
                  </label>
                  <label className="rp-field">
                    <span>模型</span>
                    <input
                      className="rp-input"
                      value={draft.model}
                      list="rp-models"
                      placeholder="模型 ID"
                      spellCheck={false}
                      onChange={(e) => onChange({ model: e.target.value })}
                    />
                    <datalist id="rp-models">
                      {probe.models.map((model) => (
                        <option key={model.id} value={model.id}>
                          {model.name ?? model.id}
                        </option>
                      ))}
                    </datalist>
                  </label>
                  <div className="rp-grid">
                    {[
                      ['draft', '草稿角色'],
                      ['review', '审校角色'],
                      ['extract', '抽取角色'],
                    ].map(([role, label]) => (
                      <label className="rp-field" key={role}>
                        <span>{label}</span>
                        <input
                          className="rp-input"
                          value={draft.modelRoles[role] ?? ''}
                          placeholder="留空用默认模型"
                          spellCheck={false}
                          onChange={(e) =>
                            onChange({
                              modelRoles: { ...draft.modelRoles, [role]: e.target.value },
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <div className="rp-row">
                    <button className="ghost" onClick={onProbe} disabled={probe.status === 'testing' || !draft.baseUrl}>
                      {probe.status === 'testing' ? '检测中…' : '检测连接 / 拉模型'}
                    </button>
                    <span className={`rp-status ${probe.status}`}>
                      {probe.status === 'ok' ? '● ' : probe.status === 'fail' ? '○ ' : ''}
                      {probe.message}
                    </span>
                  </div>
                  {probe.models.length > 0 && (
                    <div className="rp-models">
                      {probe.models.slice(0, 12).map((model) => (
                        <button
                          key={model.id}
                          className={`rp-model ${draft.model === model.id ? 'active' : ''}`}
                          title={model.name ?? model.id}
                          onClick={() => onChange({ model: model.id })}
                        >
                          {model.id}
                        </button>
                      ))}
                      {probe.models.length > 12 && <span>+{probe.models.length - 12}</span>}
                    </div>
                  )}
                </section>

                <section className="rp-section">
                  <div className="rp-label">生成参数</div>
                  <div className="rp-grid">
                    <label className="rp-field">
                      <span>温度 {draft.temperature.toFixed(2)}</span>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.05}
                        value={draft.temperature}
                        onChange={(e) => onChange({ temperature: Number(e.target.value) })}
                      />
                    </label>
                    <label className="rp-field">
                      <span>单次最大输出</span>
                      <input
                        className="rp-input"
                        type="number"
                        min={16}
                        max={32768}
                        step={16}
                        value={draft.maxTokens}
                        onChange={(e) => onChange({ maxTokens: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                </section>

                <section className="rp-section">
                  <div className="rp-label">计费与预算</div>
                  <div className="rp-grid">
                    <label className="rp-field">
                      <span>输入 ¥ / M tok</span>
                      <input
                        className="rp-input"
                        type="number"
                        min={0}
                        step={0.01}
                        value={draft.inputPerMTok}
                        onChange={(e) => onChange({ inputPerMTok: Number(e.target.value) })}
                      />
                    </label>
                    <label className="rp-field">
                      <span>输出 ¥ / M tok</span>
                      <input
                        className="rp-input"
                        type="number"
                        min={0}
                        step={0.01}
                        value={draft.outputPerMTok}
                        onChange={(e) => onChange({ outputPerMTok: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                  <label className="rp-field">
                    <span>单次预算 ¥</span>
                    <input
                      className="rp-input"
                      type="number"
                      min={0}
                      step={0.1}
                      value={draft.budgetCny}
                      onChange={(e) => onChange({ budgetCny: Number(e.target.value) })}
                    />
                    <small>达到 80% 预警，超限由内核硬停；媒体按次单价一并计入。</small>
                  </label>
                </section>
                <section className="rp-section">
                  <div className="rp-label">辅助运行</div>
                  <div className="rp-checks">
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.extractEntities}
                        onChange={(e) => onChange({ extractEntities: e.target.checked })}
                      />
                      实体抽取
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.checkConsistency}
                        onChange={(e) => onChange({ checkConsistency: e.target.checked })}
                      />
                      一致性审校
                    </label>
                  </div>
                  <small className="rp-hint">每次长篇多 2 次调用；限流免费档建议关闭。</small>
                </section>
              </>
            )}

            {!openai && (
              <section className="rp-section">
                <div className="rp-note">
                  Mock 宿主按固定应答跑通 UI；要接真实文本，选 Pollinations 免费或任一兼容端点。
                </div>
              </section>
            )}
          </>
        )}

        {tab !== 'text' && media && (
          <MediaPanel
            kind={tab}
            value={media}
            onChange={(next) => onChange({ [tab]: next } as Partial<ResourceConfig>)}
          />
        )}

        <footer className="rp-foot">
          <span className="rp-warn">Key 只存本机 localStorage，不会写入项目文件。</span>
          <div className="rp-row">
            <button className="ghost" onClick={onClose}>
              取消
            </button>
            <button className="primary" onClick={onApply} disabled={running}>
              应用并重载引擎
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
}
