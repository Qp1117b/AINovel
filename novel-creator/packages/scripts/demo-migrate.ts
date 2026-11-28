/**
 * 演示：把一份真实 v1 配置迁移成 v3 工作流，并打印语义有损项。
 * 用法：npm run demo:migrate
 */

import { readFileSync } from 'node:fs';
import { migrateV1Config } from '../src/migrate/v1-config.ts';

const configPath = new URL('../../configs/互动小说无图配置.json', import.meta.url);
const raw = readFileSync(configPath, 'utf8');
const parsed: unknown = JSON.parse(raw);

const result = migrateV1Config(parsed);

console.log('配置:', decodeURIComponent(configPath.pathname.split('/').pop() ?? ''));
console.log(`节点: ${result.workflow.nodes.length}  连线: ${result.workflow.connections.length}`);
console.log(`agents: ${result.stats.agents}（文本 ${result.stats.textAgents}，媒体 ${result.stats.mediaAgents.length}）`);
console.log(`warning: ${result.warnings.length}  error: ${result.errors.length}`);

for (const warning of result.warnings) console.log(`  ⚠ ${warning}`);
for (const error of result.errors) console.log(`  ✗ ${error}`);

if (result.errors.length > 0) {
  console.error('迁移失败：存在静态校验错误');
  process.exit(1);
}
console.log('迁移通过静态校验');
