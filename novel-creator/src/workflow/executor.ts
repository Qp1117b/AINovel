// ║  工作流执行器                                                  ║
// ║  集成资源系统的工作流执行引擎                                    ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * @module workflow/executor
 */

import { resourceManager } from '../resource/manager';
import { dependencyAnalyzer } from '../resource/dependency-analyzer';
import type { DependencyAnalysis } from '../resource/types';
import type { WorkflowConfig, AgentRole, APIResourceData } from '../resource/types';
import type { Character } from '../database/characters';
import { callLLM, callImageGen, callAudioGen } from '../services/api-caller';
import type { LLMMessage } from '../services/api-caller';

export interface ExecutionContext {
  workflowId: number;
  workflowName: string;
  currentStage: string;
  currentAgent: string;
  variables: Map<string, unknown>;
  outputs: Map<string, unknown>;
  errors: ExecutionError[];
  startTime: number;
  getVariable(key: string): unknown;
  setVariable(key: string, value: unknown): void;
  getOutput(agentId: string, portId: string): unknown;
  setOutput(agentId: string, portId: string, value: unknown): void;
  addError(error: ExecutionError): void;
}

export interface ExecutionError {
  stage: string;
  agent: string;
  message: string;
  error?: Error;
  timestamp: number;
}

export interface ExecutionResult {
  success: boolean;
  workflowId: number;
  duration: number;
  stagesCompleted: number;
  agentsExecuted: number;
  outputs: Map<string, unknown>;
  errors: ExecutionError[];
}

export interface ExecutionOptions {
  maxConcurrency?: number;
  timeout?: number;
  continueOnError?: boolean;
  onStageStart?: (stage: string) => void;
  onStageComplete?: (stage: string) => void;
  onAgentStart?: (agentId: string, agentName: string) => void;
  onAgentComplete?: (agentId: string, agentName: string, output: unknown) => void;
  onAgentError?: (agentId: string, agentName: string, error: Error) => void;
  onProgress?: (progress: ExecutionProgress) => void;
}

export interface ExecutionProgress {
  currentStage: number;
  totalStages: number;
  currentAgent: number;
  totalAgents: number;
  currentStageName: string;
  currentAgentName: string;
}

/**
 * 工作流执行器
 */
export class WorkflowExecutor {
  private workflow: WorkflowConfig | null = null;
  private dependencyAnalysis: DependencyAnalysis | null = null;
  private executionContext: ExecutionContext | null = null;
  private isRunning = false;
  private shouldAbort = false;

  /**
   * 加载工作流配置
   */
  loadWorkflow(workflow: WorkflowConfig): void {
    this.workflow = workflow;
    this.dependencyAnalysis = dependencyAnalyzer.analyze(workflow);
    console.log(`[WorkflowExecutor] 已加载工作流: ${workflow.name}`);
  }

  /**
   * 执行工作流
   */
  async execute(options: ExecutionOptions = {}): Promise<ExecutionResult> {
    if (!this.workflow) {
      throw new Error('未加载工作流');
    }

    if (this.isRunning) {
      throw new Error('工作流正在执行中');
    }

    this.isRunning = true;
    this.shouldAbort = false;

    const startTime = Date.now();
    const result: ExecutionResult = {
      success: true,
      workflowId: this.workflow.id,
      duration: 0,
      stagesCompleted: 0,
      agentsExecuted: 0,
      outputs: new Map(),
      errors: []
    };

    console.log(`[WorkflowExecutor] 开始执行工作流: ${this.workflow.name}`);

    // 初始化执行上下文
    this.executionContext = {
      workflowId: this.workflow.id,
      workflowName: this.workflow.name,
      currentStage: '',
      currentAgent: '',
      variables: new Map(),
      outputs: new Map(),
      errors: [],
      startTime,
      getVariable: (key: string) => this.executionContext?.variables.get(key),
      setVariable: (key: string, value: unknown) => this.executionContext?.variables.set(key, value),
      getOutput: (agentId: string, portId: string) => this.executionContext?.outputs.get(`${agentId}:${portId}`),
      setOutput: (agentId: string, portId: string, value: unknown) => this.executionContext?.outputs.set(`${agentId}:${portId}`, value),
      addError: (error: ExecutionError) => this.executionContext?.errors.push(error)
    };

    try {
      // 按阶段执行
      for (const stage of this.workflow.stages) {
        if (this.shouldAbort) {
          console.log('[WorkflowExecutor] 执行已中止');
          break;
        }

        options.onStageStart?.(stage.name);
        this.executionContext.currentStage = stage.name;

        console.log(`[WorkflowExecutor] 开始阶段: ${stage.name}`);

        const stageResult = await this.executeStage(stage, options);
        
        if (stageResult.errors.length > 0 && !options.continueOnError) {
          result.success = false;
          result.errors.push(...stageResult.errors);
          break;
        }

        result.stagesCompleted++;
        result.agentsExecuted += stageResult.executed;
        options.onStageComplete?.(stage.name);
      }

      result.outputs = this.executionContext.outputs;
      result.errors = this.executionContext.errors;

    } catch (e) {
      result.success = false;
      const error = e instanceof Error ? e : new Error(String(e));
      this.executionContext?.addError({
        stage: this.executionContext.currentStage,
        agent: this.executionContext.currentAgent,
        message: error.message,
        error,
        timestamp: Date.now()
      });
    }

    result.duration = Date.now() - startTime;
    this.isRunning = false;

    console.log(`[WorkflowExecutor] 工作流执行完成: ${result.success ? '成功' : '失败'}, 耗时: ${result.duration}ms`);

    return result;
  }

  /**
   * 执行单个阶段
   */
  private async executeStage(
    stage: { id: string; name: string; agents: string[]; mode: string },
    options: ExecutionOptions
  ): Promise<{ executed: number; errors: ExecutionError[] }> {
    let executed = 0;
    const errors: ExecutionError[] = [];

    if (stage.mode === 'parallel') {
      // 并行执行阶段内的所有 Agent
      const promises = stage.agents.map(agentId => this.executeAgent(agentId, options));
      const results = await Promise.allSettled(promises);
      
      for (const result of results) {
        if (result.status === 'rejected') {
          errors.push({
            stage: stage.name,
            agent: '',
            message: result.reason?.message || 'Unknown error',
            error: result.reason,
            timestamp: Date.now()
          });
        } else if (result.value) {
          executed++;
        }
      }
    } else {
      // 顺序执行
      for (const agentId of stage.agents) {
        if (this.shouldAbort) break;

        try {
          const success = await this.executeAgent(agentId, options);
          if (success) executed++;
        } catch (e) {
          errors.push({
            stage: stage.name,
            agent: agentId,
            message: e instanceof Error ? e.message : String(e),
            error: e instanceof Error ? e : undefined,
            timestamp: Date.now()
          });

          if (!options.continueOnError) break;
        }
      }
    }

    return { executed, errors };
  }

  /**
   * 执行单个 Agent
   */
  private async executeAgent(agentId: string, options: ExecutionOptions): Promise<boolean> {
    const agent = this.workflow?.agents.find(a => a.id === agentId);
    if (!agent) {
      console.warn(`[WorkflowExecutor] 未找到 Agent: ${agentId}`);
      return false;
    }

    this.executionContext!.currentAgent = agentId;
    options.onAgentStart?.(agentId, agent.name);

    console.log(`[WorkflowExecutor] 执行 Agent: ${agent.name} (${agent.role})`);

    try {
      // 检查依赖是否满足
      for (const depId of agent.dependencies) {
        if (!this.executionContext?.outputs.has(`${depId}:result`)) {
          throw new Error(`依赖 ${depId} 未完成`);
        }
      }

      // 获取 API 资源
      const apiResourceInfo = this.findAPIResource(agent.apiConfigId);
      if (!apiResourceInfo) {
        throw new Error(`未找到 API 配置: ${agent.apiConfigId}`);
      }

      // 获取角色数据
      const character = this.getCharacterData(agent.characterId);

      // 执行 Agent
      const output = await this.runAgentLogic(agent, character, apiResourceInfo.data, apiResourceInfo.resourceType, options);

      // 设置输出
      this.executionContext?.setOutput(agentId, 'result', output);
      options.onAgentComplete?.(agentId, agent.name, output);

      return true;

    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      options.onAgentError?.(agentId, agent.name, error);
      this.executionContext?.addError({
        stage: this.executionContext.currentStage,
        agent: agentId,
        message: error.message,
        error,
        timestamp: Date.now()
      });
      return false;
    }
  }

  /**
   * 运行 Agent 逻辑
   */
  private async runAgentLogic(
    agent: AgentRole,
    character: Character | null,
    apiResource: APIResourceData,
    resourceType: string,
    options: ExecutionOptions
  ): Promise<unknown> {
    const inputs = this.getAgentInputs(agent);

    if (resourceType === 'api.image') {
      const prompt = this.buildPrompt(agent, inputs, character);
      const result = await callImageGen(apiResource, prompt, {
        timeout: options.timeout,
        retries: 3
      });
      if (!result.success) {
        throw new Error(result.error || '图像生成 API 调用失败');
      }
      return result.data;
    }

    if (resourceType === 'api.audio') {
      const prompt = this.buildPrompt(agent, inputs, character);
      const result = await callAudioGen(apiResource, prompt, {
        timeout: options.timeout
      });
      if (!result.success) {
        throw new Error(result.error || '音频生成 API 调用失败');
      }
      return result.data;
    }

    return this.callLLMAPI(agent, inputs, apiResource, options);
  }

  private async callLLMAPI(
    agent: AgentRole,
    inputs: Record<string, unknown>,
    api: APIResourceData,
    options: ExecutionOptions
  ): Promise<string> {
    const character = this.getCharacterData(agent.characterId);
    const prompt = this.buildPrompt(agent, inputs, character);

    const messages: LLMMessage[] = [
      { role: 'system', content: agent.role },
      { role: 'user', content: prompt }
    ];

    const result = await callLLM(api, messages, {
      timeout: options.timeout || 60000,
      retries: 3,
      maxTokens: api.maxTokens || 4096,
      temperature: api.temperature ?? 0.7
    });

    if (!result.success) {
      throw new Error(result.error || 'LLM API 调用失败');
    }

    return result.data?.content || '';
  }

  /**
   * 构建提示词
   */
  private buildPrompt(agent: AgentRole, inputs: Record<string, unknown>, character: Character | null): string {
    const parts: string[] = [];

    if (character) {
      parts.push(`角色信息:\n名称: ${character.name}\n描述: ${character.description}\n性格: ${character.personality}`);
    }

    for (const [key, value] of Object.entries(inputs)) {
      parts.push(`${key}: ${value}`);
    }

    return parts.join('\n\n');
  }

  /**
   * 获取 Agent 输入
   */
  private getAgentInputs(agent: AgentRole): Record<string, unknown> {
    const inputs: Record<string, unknown> = {};

    for (const inputId of agent.inputs) {
      // 从上下文获取输入
      const value = this.executionContext?.getVariable(inputId);
      if (value !== undefined) {
        inputs[inputId] = value;
      }
    }

    return inputs;
  }

/**
   * 查找 API 资源
   */
  private findAPIResource(apiConfigId: string): { data: APIResourceData; resourceType: string } | null {
    const resourceTypes = ['api.llm', 'api.image', 'api.audio'];
    for (const type of resourceTypes) {
      const resources = resourceManager.findByType(type as any);
      for (const res of resources) {
        if (res.id === apiConfigId || res.name === apiConfigId) {
          return { data: res.data as APIResourceData, resourceType: type };
        }
      }
    }
    return null;
  }

  /**
   * 获取角色数据
   */
  private getCharacterData(characterId: number): Character | null {
    const charResource = resourceManager.get(`fcrd_char_${characterId}`);
    if (charResource) {
      return charResource.data as Character;
    }
    return null;
  }

  /**
   * 中止执行
   */
  abort(): void {
    if (this.isRunning) {
      this.shouldAbort = true;
      console.log('[WorkflowExecutor] 请求中止执行...');
    }
  }

  /**
   * 检查是否正在运行
   */
  isExecuting(): boolean {
    return this.isRunning;
  }

  /**
   * 获取当前进度
   */
  getProgress(): ExecutionProgress | null {
    if (!this.executionContext || !this.workflow) {
      return null;
    }

    const currentStageIndex = this.workflow.stages.findIndex(s => s.name === this.executionContext?.currentStage);
    const currentStage = this.workflow.stages[currentStageIndex];
    const currentAgentIndex = currentStage?.agents.indexOf(this.executionContext.currentAgent) || 0;

    return {
      currentStage: currentStageIndex + 1,
      totalStages: this.workflow.stages.length,
      currentAgent: currentAgentIndex + 1,
      totalAgents: currentStage?.agents.length || 0,
      currentStageName: this.executionContext.currentStage,
      currentAgentName: this.executionContext.currentAgent
    };
  }

  /**
   * 获取依赖分析
   */
  getDependencyAnalysis(): DependencyAnalysis | null {
    return this.dependencyAnalysis;
  }

  /**
   * 获取可并行执行的 Agent 组
   */
  getParallelGroups(): string[][] {
    if (!this.workflow) return [];
    return dependencyAnalyzer.analyze(this.workflow).sortedOrder.reduce((groups: string[][], nodeId: string) => {
      const node = this.dependencyAnalysis?.graph.get(nodeId);
      const level = node?.length || 0;
      if (!groups[level]) groups[level] = [];
      groups[level].push(nodeId);
      return groups;
    }, []);
  }
}

// 单例
export const workflowExecutor = new WorkflowExecutor();
