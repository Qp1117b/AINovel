import { PRESETS, presetById, type PresetId, type ResourceConfig } from '../resource';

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
  if (!open) return null;
  const preset = presetById(draft.presetId);
  const openai = draft.kind === 'openai';

  return (
    <div className="resource-overlay" onMouseDown={onClose}>
      <aside className="resource-panel" onMouseDown={(e) => e.stopPropagation()} aria-label="资源与模型设置">
        <header className="rp-head">
          <div>
            <h2>资源与模型</h2>
            <p>把生成后端、模型与计费集中在一处；只存本机浏览器。</p>
          </div>
          <button className="ghost rp-close" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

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
                <small>达到 80% 预警，超限由内核硬停。</small>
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
