/**
 * nodes/index —— 节点清单
 * P1 带 5 个基础节点；P4 增加上下文装配，长篇链路靠它控制预算。
 */

import type { NodeImplementation } from '../core/registry.ts';
import { createRegistry } from '../core/registry.ts';
import assemble from './context/assemble.ts';
import chapter from './io/chapter.ts';
import userInput from './io/user-input.ts';
import checkConsistency from './llm/check-consistency.ts';
import extractEntities from './llm/extract-entities.ts';
import generate from './llm/generate.ts';
import imageGenerate from './media/image.ts';
import audioGenerate from './media/audio.ts';
import videoGenerate from './media/video.ts';
import constant from './util/constant.ts';
import constantJson from './util/constant-json.ts';
import collect from './util/collect.ts';
import stateExtract from './util/state-extract.ts';
import characterCompile from './util/character.ts';
import functionCall from './util/function-call.ts';
import template from './util/template.ts';
import formatGate from './quality/format-gate.ts';
import repairPlan from './quality/repair-plan.ts';
import fromText from './story/from-text.ts';
import mergeStory from './story/merge.ts';

export const implementations: NodeImplementation[] = [
  userInput,
  chapter,
  generate,
  template,
  constant,
  constantJson,
  collect,
  stateExtract,
  characterCompile,
  functionCall,
  formatGate,
  repairPlan,
  fromText,
  mergeStory,
  assemble,
  extractEntities,
  checkConsistency,
  imageGenerate,
  audioGenerate,
  videoGenerate,
];

export function createDefaultRegistry() {
  return createRegistry(implementations);
}
