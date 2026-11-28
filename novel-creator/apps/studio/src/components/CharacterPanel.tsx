import { useMemo, useState } from 'react';

import {
  buildCharacterCompatibilityReport,
  compileCharacterNote,
  type CharacterCompatibilityReport,
} from '@engine/core';

const SAMPLE_NOTE = `---
name: 苏婉婉
kind: character
status: active
tags: 女主, 灵魂体
---

# 苏婉婉

## 身份
姓名：苏婉婉
年龄：19
性别：女
身份：墓碑试炼守墓人
概述：半透明的灵魂体，守着午夜墓园最后一排墓碑。

## 性格
- 对人保持礼貌的距离
- 认定的事不会放手
价值观：承诺比生命重
恐惧：再次被遗忘
禁忌：替别人做生死决定

## 语言
语气：轻软，句子短，尾音常常收住
口癖：……嗯
语域：旧时代书卷气，不用网络词

## 叙事
场景：午夜墓园，雾从石阶下漫上来
开场白：你踩着湿漉漉的石阶上来，看见她站在最后一排墓碑前。

## 知识
- 墓碑试炼只在午夜开启
- 她记得每一个被埋在这里的名字
边界：不知道深渊之主的真名
世界书：执念岛·墓园

## 关系
- 林风：唯一能看见她的人
- 深渊之主：必须守住的对象

## 能力
- 引路：在墓园迷雾中给出正确方向
- 读碑：触碰墓碑即可读取死者残念

## 功能
\`\`\`json
[
  {
    "id": "guide_in_graveyard",
    "name": "墓园引路",
    "description": "在迷雾中给出一条安全路线",
    "inputSchema": {
      "type": "object",
      "properties": { "from": { "type": "string" }, "to": { "type": "string" } },
      "required": ["from", "to"]
    },
    "outputSchema": {
      "type": "object",
      "properties": { "route": { "type": "array", "items": { "type": "string" } } }
    },
    "permissions": ["read:graveyard"],
    "sideEffect": "read"
  }
]
\`\`\`

## 接口
\`\`\`json
[
  {
    "id": "workflow_tools",
    "name": "工作流工具",
    "protocol": "workflow.port",
    "endpoint": "character://su-wanwan/tools",
    "functionIds": ["guide_in_graveyard"],
    "description": "供工作流节点调用"
  }
]
\`\`\`

## 形象
外形：152cm，黑长发，半透明，旧式白裙
画面提示：写实二次元厚涂，全身立绘，透明底，冷色月光，无文字
音色：mini-max:su-wanwan
https://example.com/assets/su-wanwan.png

## 约束
\`\`\`text
你是苏婉婉。保持克制、温柔、略带书卷气的语气。不要替用户做决定。
\`\`\`
禁语：作为 AI，我无法

## 自定义扩展
\`\`\`json
{"novel_creator":{"role":"heroine","branch":"memorial"}}
\`\`\`
`;

function statusLabel(report: CharacterCompatibilityReport): string {
  if (report.overall === 'ready') return '可接入';
  if (report.overall === 'partial') return '部分可接入';
  return '被阻断';
}

export function CharacterPanel({ onClose }: { onClose: () => void }) {
  const [note, setNote] = useState(SAMPLE_NOTE);
  const { profile, report, compile } = useMemo(() => {
    const result = compileCharacterNote(note, { now: 1764000000000 });
    return {
      profile: result.profile,
      report: buildCharacterCompatibilityReport(result.profile, { now: 1764000000000 }),
      compile: result.report,
    };
  }, [note]);

  return (
    <section className="character-panel" role="dialog" aria-label="角色卡设计纪要与工作流对接">
      <header className="character-head">
        <div>
          <span className="character-kicker">CHARACTER CONTRACT</span>
          <h2>角色卡设计纪要与工作流对接</h2>
          <p>自由书写纪要，编译到固定槽位；工作流只吃 CharacterProfile 与目标契约。</p>
        </div>
        <button className="character-close" onClick={onClose}>关闭</button>
      </header>

      <div className="character-body">
        <div className="character-note-pane">
          <div className="character-pane-label">
            <span>设计纪要</span>
            <span>Markdown · 固定章节锚点</span>
          </div>
          <textarea
            className="character-note"
            value={note}
            spellCheck={false}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="character-note-foot">
            已识别 {compile.mappedSections.length} 节 · 未归类 {compile.unmappedSections.length} 节
          </div>
        </div>

        <div className="character-result">
          <div className="character-profile-line">
            <span className={`character-state ${report.overall}`}>{statusLabel(report)}</span>
            <b>{profile.identity.name || profile.displayName}</b>
            <span>{profile.id}</span>
            <span>{profile.tags.join(' / ') || '无标签'}</span>
          </div>

          <div className="character-targets">
            {report.targets.map((target) => (
              <div className={`character-target ${target.ready ? 'ready' : 'blocked'}`} key={target.targetId}>
                <div className="character-target-top">
                  <b>{target.label}</b>
                  <span>{target.ready ? 'READY' : 'BLOCKED'}</span>
                </div>
                <div className="character-target-meta">
                  {target.targetId} · {target.score}/100
                </div>
                {target.missingRequired.length > 0 && (
                  <div className="character-missing">缺关键槽：{target.missingRequired.join(', ')}</div>
                )}
                {target.missingOptional.length > 0 && (
                  <div className="character-missing soft">可选槽为空：{target.missingOptional.join(', ')}</div>
                )}
                {target.warnings.length > 0 && (
                  <div className="character-missing soft">{target.warnings.slice(0, 3).join('；')}</div>
                )}
                {target.compiled && (
                  <details>
                    <summary>查看契约</summary>
                    <pre>{JSON.stringify(target.compiled.artifact, null, 2).slice(0, 2400)}</pre>
                  </details>
                )}
              </div>
            ))}
          </div>

          <div className="character-mapping">
            <div className="character-pane-label">
              <span>编译结果</span>
              <span>槽位 / 章节 / 警告</span>
            </div>
            <div className="character-slot-grid">
              <div><small>人格特质</small><b>{profile.persona.traits.join('、') || '—'}</b></div>
              <div><small>语言指纹</small><b>{profile.persona.speech.tone || '—'}</b></div>
              <div><small>场景</small><b>{profile.narrative.scenario || '—'}</b></div>
              <div><small>能力</small><b>{profile.capabilities.map((item) => item.name).join('、') || '—'}</b></div>
              <div><small>可调用功能</small><b>{profile.functions.map((item) => item.name).join('、') || '—'}</b></div>
              <div><small>接口</small><b>{profile.interfaces.map((item) => `${item.name}(${item.protocol})`).join('、') || '—'}</b></div>
              <div><small>关系</small><b>{profile.relations.map((item) => item.label).join('、') || '—'}</b></div>
              <div><small>扩展键</small><b>{Object.keys(profile.extensions).join('、') || '—'}</b></div>
            </div>
            {compile.unmappedSections.length > 0 && (
              <div className="character-note-line">
                未归类章节：{compile.unmappedSections.join('、')}（已存入 extensions.note.*，不会自动进入工作流）
              </div>
            )}
            {profile.provenance.warnings.length > 0 && (
              <div className="character-note-line warn">{profile.provenance.warnings.join(' / ')}</div>
            )}
            {compile.missingSlots.length > 0 && (
              <div className="character-note-line warn">缺关键槽：{compile.missingSlots.join(', ')}</div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
