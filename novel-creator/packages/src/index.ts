/**
 * 包入口
 */

export * from './core/index.ts';
export { MockHost } from './host/mock.ts';
export type { MockFailure, MockHostOptions } from './host/mock.ts';
export { implementations, createDefaultRegistry } from './nodes/index.ts';
export { simpleStory } from './templates/simple-story.ts';
export { longStory } from './templates/long-story.ts';
export { extractEntitiesWorkflow } from './templates/extract-entities.ts';
export { checkConsistencyWorkflow } from './templates/check-consistency.ts';
export { migrateV1Config } from './migrate/v1-config.ts';
export type { MigrationResult, MigrationStats } from './migrate/v1-config.ts';

export { SillyTavernHost } from './host/sillytavern.ts';
export type { SillyTavernHostOptions, TavernTextRunOptions, TavernTextRunResult } from './host/sillytavern.ts';
export { ElectronHost } from './host/electron.ts';
export type { ElectronHostOptions, ElectronIpcBridge } from './host/electron.ts';
export { MediaHost } from './host/media.ts';
export type { MediaHostOptions, MediaProviderConfig } from './host/media.ts';
export { CompositeHost } from './host/composite.ts';
export { MEDIA_DEFAULTS, MEDIA_PRESETS, mediaPreset } from './media/catalog.ts';
export type { MediaDefaults, MediaProtocol, MediaProviderPreset } from './media/catalog.ts';

export { MemoryRepo } from './storage/repo.ts';
export type { ChapterRecord, ProjectRecord, Repo, RunRecord } from './storage/repo.ts';
export { JsonFileRepo } from './storage/json-file.ts';

export { ChapterService } from './app/chapter-service.ts';
export type { RunChapterOptions, RunChapterResult } from './app/chapter-service.ts';
export { LongFormService } from './app/long-form-service.ts';
export type { LongFormOptions, NextChapterOptions, NextChapterResult } from './app/long-form-service.ts';
