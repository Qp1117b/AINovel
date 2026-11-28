// ║  Agent 依赖分析器                                              ║
// ║  分析工作流中 Agent 的依赖关系，生成依赖图和执行顺序             ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module resource/dependency-analyzer
 */

import type { AgentRole, DependencyAnalysis, WorkflowConfig } from './types';

/**
 * 依赖节点
 */
interface DependencyNode {
  id: string;
  agent: AgentRole;
  dependencies: Set<string>;
  dependents: Set<string>;
  level: number;
}

/**
 * Agent 依赖分析器
 */
export class DependencyAnalyzer {
  private nodes: Map<string, DependencyNode> = new Map();
  private workflowConfig: WorkflowConfig | null = null;

  /**
   * 分析工作流配置
   */
  analyze(workflow: WorkflowConfig): DependencyAnalysis {
    this.workflowConfig = workflow;
    this.nodes.clear();

    console.log('[DependencyAnalyzer] 开始分析依赖...');

    // 1. 构建依赖节点
    this.buildNodes(workflow.agents);

    // 2. 分析依赖关系
    this.analyzeDependencies(workflow.agents, workflow.stages);

    // 3. 计算拓扑排序
    const sortedOrder = this.topologicalSort();

    // 4. 找出关键路径
    const criticalPath = this.findCriticalPath();

    // 5. 检查缺失依赖
    const missingDependencies = this.findMissingDependencies();

    const analysis: DependencyAnalysis = {
      graph: this.buildGraph(),
      sortedOrder,
      criticalPath,
      missingDependencies
    };

    console.log(`[DependencyAnalyzer] 分析完成:`);
    console.log(`  - 节点数: ${this.nodes.size}`);
    console.log(`  - 拓扑排序: ${sortedOrder.join(' → ')}`);
    console.log(`  - 关键路径: ${criticalPath.join(' → ')}`);
    console.log(`  - 缺失依赖: ${missingDependencies.length > 0 ? missingDependencies.join(', ') : '无'}`);

    return analysis;
  }

  /**
   * 构建依赖节点
   */
  private buildNodes(agents: AgentRole[]): void {
    for (const agent of agents) {
      this.nodes.set(agent.id, {
        id: agent.id,
        agent,
        dependencies: new Set(agent.dependencies),
        dependents: new Set(),
        level: 0
      });
    }

    // 构建反向依赖关系
    for (const node of this.nodes.values()) {
      for (const depId of node.dependencies) {
        const depNode = this.nodes.get(depId);
        if (depNode) {
          depNode.dependents.add(node.id);
        }
      }
    }
  }

  /**
   * 分析依赖关系
   */
  private analyzeDependencies(agents: AgentRole[], stages: { id: string; agents: string[]; mode: string }[]): void {
    // 阶段内依赖：sequential 模式下，同一阶段的 agent 按顺序执行
    for (const stage of stages) {
      if (stage.mode === 'sequential' && stage.agents.length > 1) {
        for (let i = 1; i < stage.agents.length; i++) {
          const current = stage.agents[i];
          const previous = stage.agents[i - 1];
          
          const currentNode = this.nodes.get(current);
          if (currentNode) {
            currentNode.dependencies.add(previous);
          }
        }
      }
    }

    // 层级依赖：不同 layer 的 agent 可能存在依赖
    const layerAgents = this.groupByLayer(agents);
    for (const [layer, layerAgentList] of layerAgents) {
      for (let i = 1; i < layerAgentList.length; i++) {
        const current = layerAgentList[i];
        const previous = layerAgentList[i - 1];
        
        const currentNode = this.nodes.get(current.id);
        if (currentNode && !currentNode.dependencies.has(previous.id)) {
          // 同 layer 的 agent 按顺序有隐式依赖
          currentNode.dependencies.add(previous.id);
        }
      }
    }

    // 更新 level（基于 BFS/DFS）
    this.calculateLevels();
  }

  /**
   * 按 layer 分组 agent
   */
  private groupByLayer(agents: AgentRole[]): Map<string, AgentRole[]> {
    const groups = new Map<string, AgentRole[]>();
    
    for (const agent of agents) {
      const layer = agent.layer || 'default';
      if (!groups.has(layer)) {
        groups.set(layer, []);
      }
      groups.get(layer)!.push(agent);
    }

    return groups;
  }

  /**
   * 计算节点的层级（距离根节点的最长路径）
   */
  private calculateLevels(): void {
    // 找出没有依赖的根节点
    const roots: string[] = [];
    for (const [id, node] of this.nodes) {
      if (node.dependencies.size === 0) {
        node.level = 0;
        roots.push(id);
      }
    }

    // BFS 计算层级
    const queue = [...roots];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const currentNode = this.nodes.get(current);
      
      if (!currentNode) continue;

      for (const dependentId of currentNode.dependents) {
        const dependentNode = this.nodes.get(dependentId);
        if (dependentNode) {
          dependentNode.level = Math.max(dependentNode.level, currentNode.level + 1);
          if (!queue.includes(dependentId)) {
            queue.push(dependentId);
          }
        }
      }
    }
  }

  /**
   * 拓扑排序（Kahn 算法）
   */
  private topologicalSort(): string[] {
    const sorted: string[] = [];
    const inDegree = new Map<string, number>();
    
    // 初始化入度
    for (const [id, node] of this.nodes) {
      inDegree.set(id, node.dependencies.size);
    }

    // 从入度为 0 的节点开始
    const queue: string[] = [];
    for (const [id, degree] of inDegree) {
      if (degree === 0) {
        queue.push(id);
      }
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      sorted.push(current);

      const currentNode = this.nodes.get(current);
      if (!currentNode) continue;

      for (const dependentId of currentNode.dependents) {
        const newDegree = (inDegree.get(dependentId) || 0) - 1;
        inDegree.set(dependentId, newDegree);
        
        if (newDegree === 0) {
          queue.push(dependentId);
        }
      }
    }

    // 检查是否有环
    if (sorted.length !== this.nodes.size) {
      console.warn('[DependencyAnalyzer] 检测到循环依赖！');
    }

    return sorted;
  }

  /**
   * 找出关键路径（最长依赖链）
   */
  private findCriticalPath(): string[] {
    const levels = new Map<string, number>();
    
    // 初始化为 0
    for (const [id] of this.nodes) {
      levels.set(id, 0);
    }

    // 拓扑排序
    const sorted = this.topologicalSort();

    // 计算到每个节点的最长路径
    for (const nodeId of sorted) {
      const node = this.nodes.get(nodeId);
      if (!node) continue;

      let maxPrevLevel = 0;
      let maxPrevId = '';

      for (const depId of node.dependencies) {
        const depLevel = levels.get(depId) || 0;
        if (depLevel > maxPrevLevel) {
          maxPrevLevel = depLevel;
          maxPrevId = depId;
        }
      }

      levels.set(nodeId, maxPrevLevel + 1);
    }

    // 找出最长路径的终点
    let maxLevel = 0;
    let endId = '';
    for (const [id, level] of levels) {
      if (level > maxLevel) {
        maxLevel = level;
        endId = id;
      }
    }

    // 回溯构建路径
    const criticalPath: string[] = [];
    let currentId = endId;
    
    while (currentId) {
      criticalPath.unshift(currentId);
      const node = this.nodes.get(currentId);
      if (!node) break;

      // 找到前一个节点
      let prevId = '';
      let maxPrevLevel = -1;
      
      for (const depId of node.dependencies) {
        const depLevel = levels.get(depId) || 0;
        if (depLevel > maxPrevLevel) {
          maxPrevLevel = depLevel;
          prevId = depId;
        }
      }

      currentId = prevId;
      if (!currentId) break;
    }

    return criticalPath;
  }

  /**
   * 查找缺失的依赖
   */
  private findMissingDependencies(): string[] {
    const missing: string[] = [];
    const validIds = new Set(this.nodes.keys());

    for (const node of this.nodes.values()) {
      for (const depId of node.dependencies) {
        if (!validIds.has(depId)) {
          missing.push(`${node.id} -> ${depId}`);
        }
      }
    }

    return [...new Set(missing)];
  }

  /**
   * 构建依赖图
   */
  private buildGraph(): Map<string, string[]> {
    const graph = new Map<string, string[]>();

    for (const [id, node] of this.nodes) {
      graph.set(id, [...node.dependencies]);
    }

    return graph;
  }

  /**
   * 检测死锁
   */
  detectDeadlock(): string[] | null {
    const visited = new Set<string>();
    const recursionStack = new Set<string>();

    const dfs = (nodeId: string): string[] | null => {
      visited.add(nodeId);
      recursionStack.add(nodeId);

      const node = this.nodes.get(nodeId);
      if (!node) return null;

      for (const depId of node.dependencies) {
        if (!visited.has(depId)) {
          const cycle = dfs(depId);
          if (cycle) return cycle;
        } else if (recursionStack.has(depId)) {
          // 发现循环
          return [depId, nodeId];
        }
      }

      recursionStack.delete(nodeId);
      return null;
    };

    for (const [id] of this.nodes) {
      if (!visited.has(id)) {
        const cycle = dfs(id);
        if (cycle) return cycle;
      }
    }

    return null;
  }

  /**
   * 获取可并行执行的 agent 组
   */
  getParallelGroups(): string[][] {
    const groups: string[][] = [];
    const assigned = new Set<string>();

    // 按 level 分组
    const levelGroups = new Map<number, string[]>();
    
    for (const [id, node] of this.nodes) {
      if (!levelGroups.has(node.level)) {
        levelGroups.set(node.level, []);
      }
      levelGroups.get(node.level)!.push(id);
    }

    // 按 level 顺序输出
    const sortedLevels = [...levelGroups.keys()].sort((a, b) => a - b);
    
    for (const level of sortedLevels) {
      const agents = levelGroups.get(level)!.filter(id => !assigned.has(id));
      if (agents.length > 0) {
        groups.push(agents);
        agents.forEach(id => assigned.add(id));
      }
    }

    return groups;
  }

  /**
   * 获取节点信息
   */
  getNode(agentId: string): AgentRole | undefined {
    return this.nodes.get(agentId)?.agent;
  }

  /**
   * 获取所有节点
   */
  getAllNodes(): AgentRole[] {
    return [...this.nodes.values()].map(n => n.agent);
  }
}

// 单例
export const dependencyAnalyzer = new DependencyAnalyzer();

// 便捷函数
export function analyzeDependencies(workflow: WorkflowConfig): DependencyAnalysis {
  return dependencyAnalyzer.analyze(workflow);
}

export function getParallelGroups(workflow: WorkflowConfig): string[][] {
  const analysis = dependencyAnalyzer.analyze(workflow);
  dependencyAnalyzer.analyze(workflow);
  return dependencyAnalyzer.getParallelGroups();
}
