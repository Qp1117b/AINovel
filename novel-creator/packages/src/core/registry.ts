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

  /**
   * 节点实例对应的 spec：静态端口 + 按参数派生的端口。
   * 校验、上下文、画布都必须走这里，不能直接读 spec(type)。
   */
  specFor(node: NodeInstance): NodeSpec | undefined {
    const impl = this.byType.get(node.type);
    if (!impl) return undefined;
    const spec = impl.spec;
    if (!spec.deriveInputs) return spec;
    const derived = spec.deriveInputs(node, spec);
    return { ...spec, inputs: derived };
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
