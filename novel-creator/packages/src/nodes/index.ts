/**
 * nodes/index —— 节点清单
 * P1 只带 4 个节点：够把一条真实链路跑通，其余在 P2 按需迁移。
 */

import type { NodeImplementation } from '../core/registry.ts';
import { createRegistry } from '../core/registry.ts';
import chapter from './io/chapter.ts';
import userInput from './io/user-input.ts';
import generate from './llm/generate.ts';
import constant from './util/constant.ts';
import template from './util/template.ts';

export const implementations: NodeImplementation[] = [userInput, chapter, generate, template, constant];

export function createDefaultRegistry() {
  return createRegistry(implementations);
}
