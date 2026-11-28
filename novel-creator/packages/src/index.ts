/**
 * 包入口
 */

export * from './core/index.ts';
export { MockHost } from './host/mock.ts';
export type { MockFailure, MockHostOptions } from './host/mock.ts';
export { implementations, createDefaultRegistry } from './nodes/index.ts';
export { simpleStory } from './templates/simple-story.ts';
