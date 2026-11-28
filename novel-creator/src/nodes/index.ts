// ║  节点模块入口                                                   ║
// ╚══════════════════════════════════════════════════════════════════╝

import { registerLlmNodes, registerLlmTemplateNode, registerLlmRolesNode } from './llm';
import { registerUserInputNode, registerStateBookNode, registerChapterNode, registerMemoryNode } from './io';
import { registerBranchNode, registerMergeNode, registerLoopNode, registerDelayNode } from './control';
import { registerTemplateNode, registerJsonParseNode, registerVariableNode } from './util';
import { registerTxt2ImgNode, registerFusionNode, registerVariatorNode } from './image';
import { registerMusicNode, registerVoiceNode, registerEditNode } from './audio';

export { registerLlmNodes, registerLlmTemplateNode, registerLlmRolesNode } from './llm';
export { registerUserInputNode, registerStateBookNode, registerChapterNode, registerMemoryNode } from './io';
export { registerBranchNode, registerMergeNode, registerLoopNode, registerDelayNode } from './control';
export { registerTemplateNode, registerJsonParseNode, registerVariableNode } from './util';
export { registerTxt2ImgNode, registerFusionNode, registerVariatorNode } from './image';
export { registerMusicNode, registerVoiceNode, registerEditNode } from './audio';

/**
 * 注册所有内置节点
 */
export function registerAllNodes(): void {
  registerLlmNodes();
  registerLlmTemplateNode();
  registerLlmRolesNode();
  registerUserInputNode();
  registerStateBookNode();
  registerChapterNode();
  registerMemoryNode();
  registerBranchNode();
  registerMergeNode();
  registerLoopNode();
  registerDelayNode();
  registerTemplateNode();
  registerJsonParseNode();
  registerVariableNode();
  registerTxt2ImgNode();
  registerFusionNode();
  registerVariatorNode();
  registerMusicNode();
  registerVoiceNode();
  registerEditNode();
}
