/**
 * core/story-player —— 与 UI 无关的章节运行时
 *
 * 互动小说、Galgame、视频预演、游戏对话都可以复用这套状态机：
 *   当前场景 + 变量 + 已访问 + 历史 + 可用选择。
 * 视频/游戏只是把「画面」替换成自己的表现层，不重写分支逻辑。
 */

import { EngineError } from './errors.ts';
import type { StoryEdge, StoryEffect, StoryGraph, StoryScene } from './story.ts';

export type StoryValue = number | boolean | string;

export interface StoryHistoryEntry {
  sceneId: string;
  edgeId: string | null;
}

export interface StoryPlayerState {
  sceneId: string;
  variables: Record<string, StoryValue>;
  visited: string[];
  history: StoryHistoryEntry[];
}

export interface StoryChoice {
  edge: StoryEdge;
  label: string;
  enabled: boolean;
}

function parseLiteral(text: string): StoryValue {
  const value = text.trim();
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function compare(left: StoryValue | undefined, operator: string, right: StoryValue): boolean {
  if (left === undefined) return false;
  if (operator === '==') return left === right;
  if (operator === '!=') return left !== right;
  if (operator === '>') return typeof left === 'number' && typeof right === 'number' && left > right;
  if (operator === '<') return typeof left === 'number' && typeof right === 'number' && left < right;
  if (operator === '>=') return typeof left === 'number' && typeof right === 'number' && left >= right;
  if (operator === '<=') return typeof left === 'number' && typeof right === 'number' && left <= right;
  return false;
}

/** 条件表达式：a > 3 && has_key && !dead；支持 ||，&& 优先级更高；空条件视为 true */
export function evaluateCondition(condition: string | undefined, variables: Record<string, StoryValue>): boolean {
  const text = (condition ?? '').trim();
  if (!text) return true;
  return text.split('||').some((group) =>
    group.split('&&').every((term) => {
      const part = term.trim();
      if (!part) return true;
      const match = /^(!)?\s*([A-Za-z0-9_\u4e00-\u9fa5]+)\s*(?:(>=|<=|==|!=|>|<)\s*(.+))?$/.exec(part);
      if (!match) return false;
      const negate = match[1] === '!';
      const key = match[2] ?? '';
      const operator = match[3];
      const raw = match[4];
      const left = variables[key];
      const result =
        operator && raw !== undefined
          ? compare(left, operator, parseLiteral(raw))
          : left !== undefined && left !== false && left !== '' && left !== 0;
      return negate ? !result : result;
    }),
  );
}

export function applyEffects(
  variables: Record<string, StoryValue>,
  effects: StoryEffect[] | undefined,
): Record<string, StoryValue> {
  if (!effects || effects.length === 0) return variables;
  const next = { ...variables };
  for (const effect of effects) {
    if (!effect.variable.trim()) continue;
    const current = next[effect.variable];
    if (effect.op === 'set') {
      if (effect.value !== undefined) next[effect.variable] = effect.value;
    } else if (effect.op === 'add') {
      const delta = typeof effect.value === 'number' ? effect.value : Number(effect.value ?? 1);
      const base = typeof current === 'number' ? current : 0;
      next[effect.variable] = base + (Number.isFinite(delta) ? delta : 0);
    } else if (effect.op === 'toggle') {
      next[effect.variable] = !(typeof current === 'boolean' ? current : false);
    }
  }
  return next;
}

export class StoryPlayer {
  readonly graph: StoryGraph;
  private state: StoryPlayerState;

  constructor(graph: StoryGraph) {
    this.graph = graph;
    const variables: Record<string, StoryValue> = {};
    for (const variable of graph.variables ?? []) variables[variable.id] = variable.initial;
    this.state = { sceneId: graph.entry, variables, visited: [graph.entry], history: [] };
  }

  getState(): StoryPlayerState {
    return {
      sceneId: this.state.sceneId,
      variables: { ...this.state.variables },
      visited: [...this.state.visited],
      history: this.state.history.map((entry) => ({ ...entry })),
    };
  }

  restore(state: StoryPlayerState): void {
    if (!this.graph.scenes.some((scene) => scene.id === state.sceneId)) {
      throw new EngineError('validation', `场景不存在，无法恢复存档：${state.sceneId}`);
    }
    this.state = {
      sceneId: state.sceneId,
      variables: { ...state.variables },
      visited: [...state.visited],
      history: state.history.map((entry) => ({ ...entry })),
    };
  }

  current(): StoryScene {
    const scene = this.graph.scenes.find((item) => item.id === this.state.sceneId);
    if (!scene) throw new EngineError('validation', `当前场景不存在：${this.state.sceneId}`);
    return scene;
  }

  choices(): StoryChoice[] {
    return this.graph.edges
      .filter((edge) => edge.from === this.state.sceneId)
      .map((edge) => ({
        edge,
        label: edge.kind === 'choice' ? (edge.label ?? '') : (edge.label ?? '继续'),
        enabled: evaluateCondition(edge.condition, this.state.variables),
      }));
  }

  choose(edgeId: string): StoryPlayerState {
    const edge = this.graph.edges.find((item) => item.id === edgeId && item.from === this.state.sceneId);
    if (!edge) throw new EngineError('validation', `选择不存在或不属于当前场景：${edgeId}`);
    if (!evaluateCondition(edge.condition, this.state.variables)) {
      throw new EngineError('validation', `选择条件不满足：${edge.label ?? edge.id}`);
    }
    const nextVariables = applyEffects(this.state.variables, edge.effects);
    this.state = {
      sceneId: edge.to,
      variables: nextVariables,
      visited: [...this.state.visited, edge.to],
      history: [...this.state.history, { sceneId: this.state.sceneId, edgeId: edge.id }],
    };
    return this.getState();
  }

  /** 回到上一个场景；没有历史时返回 null */
  back(): StoryPlayerState | null {
    const last = this.state.history[this.state.history.length - 1];
    if (!last) return null;
    const scene = this.graph.scenes.find((item) => item.id === last.sceneId);
    if (!scene) return null;
    this.state = {
      sceneId: last.sceneId,
      variables: { ...this.state.variables },
      visited: [...this.state.visited],
      history: this.state.history.slice(0, -1),
    };
    return this.getState();
  }

  isFinished(): boolean {
    return this.choices().every((choice) => !choice.enabled);
  }
}
