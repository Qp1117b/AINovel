/**
 * core/registry —— 节点注册表
 */

import { EngineError } from './errors.ts';
import type { NodeContext } from './context.ts';
import type { NodeInstance, NodeSpec } from './types.ts';

export interface NodeImplementation {
  spec: NodeSpec;
  compute(node: NodeInstance, ctx: NodeContext): Promise<void>;
}

export class NodeRegistry {
  private readonly byType = new Map<string, NodeImplementation>();

  register(impl: NodeImplementation): this {
    const type = impl.spec.type;
    if (this.byType.has(type)) {
      throw new EngineError('validation', `节点类型重复注册：${type}`);
    }
    this.byType.set(type, impl);
    return this;
  }

  get(type: string): NodeImplementation | undefined {
    return this.byType.get(type);
  }

  spec(type: string): NodeSpec | undefined {
    return this.byType.get(type)?.spec;
  }

  types(): string[] {
    return [...this.byType.keys()].sort();
  }

  specs(): NodeSpec[] {
    return this.types().map((t) => this.byType.get(t)!.spec);
  }
}

export function createRegistry(implementations: NodeImplementation[]): NodeRegistry {
  const registry = new NodeRegistry();
  for (const impl of implementations) registry.register(impl);
  return registry;
}
