/**
 * core/index —— 公开 API
 */

export { Engine } from './engine.ts';
export type { EngineOptions, RunOptions, RunSummary, RetryPolicy } from './engine.ts';
export { CancelledError, EngineError, MissingInputError, isRetryable, toEngineError } from './errors.ts';
export type { EngineErrorInfo, ErrorKind } from './errors.ts';
export { NodeRegistry, createRegistry } from './registry.ts';
export type { NodeImplementation } from './registry.ts';
export { MemoryCheckpointStore } from './checkpoint.ts';
export type { CheckpointStore, NodeCheckpoint } from './checkpoint.ts';
export { MemoryContentCache } from './content-cache.ts';
export type { ContentCache, ContentCacheEntry, ContentCacheStats, MemoryContentCacheOptions } from './content-cache.ts';
export { UsageLedger } from './ledger.ts';
export type { BudgetConfig, LedgerSnapshot, PriceRule } from './ledger.ts';
export { buildIndex, parseRef, refToString, topologicalOrder, validateWorkflow } from './graph.ts';
export type { GraphIndex } from './graph.ts';
export { checkParams, parseWorkflow } from './schema.ts';
export { createNodeContext } from './context.ts';
export type { LogLevel, NodeContext, NodeLogger } from './context.ts';
export {
  CharacterFunctionRegistry,
  defaultFunctionAccess,
  invokeCharacterFunction,
  scopedFunctionAccess,
} from './function-registry.ts';
export type {
  CharacterFunctionHandler,
  FunctionAccessPolicy,
  FunctionCallContext,
  FunctionCallResult,
  FunctionLogger,
  FunctionProfile,
  InvokeFunctionArgs,
} from './function-registry.ts';
export { validateJsonSchema } from './json-schema.ts';
export type { EngineEvent, EventSink } from './events.ts';
export { assembleContext } from './context-budget.ts';
export type { AssembledContext, ContextReport, ContextSection, SectionReport } from './context-budget.ts';
export {
  WORLDBOOK_PORT_SCHEMA,
  buildCharacterBook,
  characterBookFromCard,
  describeWorldbookImport,
  exportLoreEntry,
  exportWorldbook,
  loreLogicFromInt,
  lorePositionFromInt,
  loreRoleFromInt,
  parseWorldbook,
  worldbookJson,
} from './worldbook-port.ts';
export type { CharacterBook, WorldbookExportOptions, WorldbookFormat, WorldbookImportResult } from './worldbook-port.ts';
export {
  LOREBOOK_SCHEMA,
  LORE_EXPLAIN_SCHEMA,
  LORE_LOGIC_LABELS,
  LORE_POSITION_LABELS,
  LORE_POSITION_ORDER,
  describeLorebook,
  emptyLoreState,
  evaluateLorebook,
  explainLorebook,
  lorebookSkips,
  normalizeLoreEntries,
  normalizeLoreEntry,
  renderLorebook,
} from './lorebook.ts';
export type {
  LoreActivationReason,
  LoreEffect,
  LoreExplain,
  LoreExplainRow,
  LoreExplainStatus,
  LoreCharacterFilter,
  LoreGroupScoring,
  LoreTrigger,
  LoreEntry,
  LoreHit,
  LoreLogic,
  LoreOptions,
  LorePosition,
  LorePositionType,
  LoreRecursion,
  LoreReport,
  LoreResult,
  LoreRole,
  LoreScanInput,
  LoreSettings,
  LoreSkip,
  LoreSkipReason,
  LoreState,
  LoreStrategy,
} from './lorebook.ts';
export {
  MEMORY_KIND_LABELS,
  MEMORY_SCHEMA,
  buildMemoryBlock,
  foldStateEvents,
  localDigest,
  memorySections,
  renderDigests,
  renderSnapshot,
} from './memory.ts';
export type {
  ChapterDigest,
  DigestRenderOptions,
  FoldOptions,
  MemoryBlockOptions,
  MemoryConflict,
  MemoryEntry,
  MemoryInput,
  MemoryKind,
  MemorySection,
  MemorySnapshot,
  MemorySource,
  MemoryThread,
  SnapshotRenderOptions,
  StateEvent,
} from './memory.ts';
export {
  DEFAULT_MAX_EVENTS,
  STATE_EXTRACTION_SCHEMA,
  extractStateEvents,
  mergeStateEvents,
  parseStateEventsJson,
  stateExtractPrompt,
} from './state-extract.ts';
export type { ExtractStateOptions, StateExtraction } from './state-extract.ts';
export { estimateTokens, truncateToTokens } from './tokens.ts';
export { Bm25Index, snippetAround, tokenize } from './bm25.ts';
export type { Bm25Doc, Bm25Hit } from './bm25.ts';
export { EntityArchive } from './entities.ts';
export type { EntityRecord } from './entities.ts';
export {
  transitionChapter,
  normalizeChapterState,
  isPublishedChapter,
  isReviewableChapter,
} from './chapter-state.ts';
export type { ChapterEvent, ChapterState } from './chapter-state.ts';
export type {
  ChapterDraft,
  GenerateMediaRequest,
  GenerateMediaResult,
  GenerateTextRequest,
  GenerateTextResult,
  HostCapabilities,
  HostPort,
  RequestInputRequest,
} from './host-port.ts';
export { isMediaAsset } from './media.ts';
export type { MediaAsset, MediaKind, MediaRole, MediaUsageDraft } from './media.ts';
export {
  DEFAULT_FORMAT_GATE_POLICY,
  FORMAT_PROFILE_SPECS,
  GATE_STATUSES,
  QUALITY_LABELS,
  QUALITY_LEVELS,
  applyQualityPreset,
  defaultFormatGatePolicy,
  defaultFormatProfile,
  defaultFormatProfiles,
  describeProfile,
  formatQualityTarget,
  normalizeFormatGatePolicy,
  normalizeFormatProfile,
  normalizeFormatProfiles,
  profileBool,
  profileNumber,
  profileText,
} from './format-settings.ts';
export type {
  FormatFieldOption,
  FormatFieldSpec,
  FormatGatePolicy,
  FormatGateStatus,
  FormatGroupSpec,
  FormatProfile,
  FormatProfileSpec,
  FormatProfiles,
  FormatQualityTarget,
  FormatValue,
  QualityLevel,
} from './format-settings.ts';
export { auditChapterFormats, auditStatusLabel } from './format-audit.ts';
export type { AuditCheckStatus, AuditStatus, FormatAudit, FormatAuditCheck } from './format-audit.ts';
export { QUALITY_GRADE_LABELS, analyzeFormatQuality, qualitySummary } from './format-quality.ts';
export type {
  FormatQuality,
  QualityDimension,
  QualityFinding,
  QualityGrade,
  QualitySeverity,
} from './format-quality.ts';
export { analyzeProse, containsPlaceholder } from './prose-quality.ts';
export type { ProseMetrics } from './prose-quality.ts';
export { evaluateFormatGate, formatRepairPlan } from './format-gate.ts';
export type {
  FormatGateItem,
  FormatGateOptions,
  FormatGateReason,
  FormatGateReport,
  FormatRepairStep,
  RepairPriority,
} from './format-gate.ts';
export { buildFormatRepairPlan } from './format-repair.ts';
export type {
  FormatRepairPlan,
  FormatRepairStage,
  FormatRepairTask,
  RepairStageId,
  RepairStageMode,
} from './format-repair.ts';
export { buildRepairWorkflowFragment } from './format-repair-workflow.ts';
export type { RepairWorkflowFragment, RepairWorkflowOptions } from './format-repair-workflow.ts';
export {
  WORKFLOW_TEMPLATE_PACK_LIMIT,
  WORKFLOW_TEMPLATE_PACK_META,
  WORKFLOW_TEMPLATE_PACK_SCHEMA,
  createWorkflowTemplatePack,
  mergeWorkflowTemplatePack,
  parseWorkflowTemplatePack,
  serializeWorkflowTemplatePack,
} from './workflow-pack.ts';
export type { WorkflowTemplateImportResult, WorkflowTemplatePack } from './workflow-pack.ts';
export {
  WORKFLOW_TEMPLATE_SCHEMA,
  createWorkflowTemplate,
  instantiateWorkflowTemplate,
  parseWorkflowTemplate,
  serializeWorkflowTemplate,
  summarizeWorkflowTemplate,
} from './workflow-template.ts';
export type {
  InstantiatedTemplate,
  WorkflowTemplate,
  WorkflowTemplateSummary,
} from './workflow-template.ts';
export { buildAllFormatExports, buildFormatExport, buildWebGalScript } from './format-export.ts';
export type { ExportFile, FormatExportBundle, FormatExportOptions, FormatExportQuality } from './format-export.ts';
export { buildZip } from './zip.ts';
export type { ZipEntry } from './zip.ts';
export {
  TYPOGRAPHY_SCHEMA,
  TYPOGRAPHY_PRESETS,
  TYPOGRAPHY_PRESET_LABELS,
  TYPOGRAPHY_FONT_STACKS,
  TYPOGRAPHY_FONT_LABELS,
  resolveTypography,
  typographyCss,
  typographyFindings,
  typographyScore,
  describeTypography,
} from './typography.ts';
export type { TypographySpec, TypographyPreset, TypographyFigureLayout, TypographyCaptionStyle, TypographyFinding } from './typography.ts';
export { EPUB_SCHEMA, buildEpub, validateEpub } from './epub.ts';
export type {
  EpubChapter,
  EpubScene,
  EpubImageRef,
  EpubAsset,
  EpubOptions,
  EpubResult,
  EpubCheck,
  EpubCheckIssue,
} from './epub.ts';
export {
  CHARACTER_SLOTS,
  characterSlug,
  defaultCharacterProfile,
  importCharacterCard,
  normalizeCharacterProfile,
  readCharacterSlot,
  slotIsEmpty,
} from './character-profile.ts';
export type {
  CharacterAsset,
  CharacterCapability,
  CharacterIdentity,
  CharacterImportResult,
  CharacterFunction,
  CharacterFunctionEffect,
  CharacterKind,
  CharacterKnowledge,
  CharacterNarrative,
  CharacterPersona,
  CharacterPolicy,
  CharacterProduction,
  CharacterProfile,
  CharacterProfileDraft,
  CharacterProvenance,
  CharacterRelation,
  CharacterSlot,
  CharacterSpeech,
  CharacterStatus,
  CharacterVoice,
} from './character-profile.ts';
export { compileCharacterNote, parseCharacterNote } from './character-note.ts';
export type {
  CharacterNote,
  CharacterNoteCompileOptions,
  CharacterNoteCompileReport,
  CharacterNoteCompileResult,
  CharacterNoteSection,
} from './character-note.ts';
export {
  CHARACTER_API_BUNDLE_SCHEMA,
  MCP_TOOLS_SCHEMA,
  buildCharacterApiBundle,
} from './character-api.ts';
export type {
  CharacterApiBundle,
  CharacterApiOptions,
  CharacterInterfaceCatalog,
  McpTool,
  McpToolManifest,
  OpenApiDocument,
} from './character-api.ts';
export {
  CHARACTER_CARD_SCHEMA,
  createCharacterCard,
  parseCharacterCard,
  serializeCharacterCard,
} from './character-card.ts';
export type { CharacterCard, CreateCharacterCardOptions } from './character-card.ts';
export {
  CHARACTER_CARD_PNG_SCHEMA,
  describeCharacterCardPng,
  isPng,
  looksLikeCardKeyword,
  readCharacterCardFromPng,
  readPngChunks,
  readPngTextChunks,
  writeCharacterCardToPng,
} from './character-card-png.ts';
export type {
  CharacterCardPngRead,
  PngChunk,
  PngTextChunk,
  WriteCharacterCardPngOptions,
} from './character-card-png.ts';
export {
  CHARACTER_CARD_IMPORT_SCHEMA,
  noteFromCharacterCard,
  unwrapCardData,
} from './character-card-import.ts';
export type { CharacterCardImport } from './character-card-import.ts';
export {
  CHARX_ASSET_DIR,
  CHARX_CARD_FILE,
  CHARX_SCHEMA,
  buildCharx,
  charxAssetUri,
  mimeFromName,
  readCharx,
  safeAssetName,
} from './charx.ts';
export type { CharxAsset, CharxPackage, BuildCharxOptions } from './charx.ts';
export {
  buildGalgameStagePlan,
  parseGalgameBeats,
  parseGalgameLines,
} from './galgame-stage.ts';
export {
  buildGalgameTimeline,
  resolveGalgameSfx,
  resolveTimelineIndex,
  timelineEntry,
} from './galgame-timeline.ts';
export type { GalgameTimeline, GalgameTimelineEntry } from './galgame-timeline.ts';
export { buildGalgameLayout } from './galgame-layout.ts';
export type { GalgameDensity, GalgameLayoutInput, GalgameLayoutPlan } from './galgame-layout.ts';
export type {
  GalgameBeat,
  GalgameCgEntry,
  GalgameDirective,
  GalgameDirectiveType,
  GalgameEnding,
  GalgameLine,
  GalgameStagePlan,
  GalgameStageScene,
} from './galgame-stage.ts';
export {
  FUNCTION_BINDING_PROTOCOL,
  FUNCTION_BINDING_PROTOCOLS,
  FUNCTION_BINDING_SCHEMA,
  buildFunctionAccess,
  buildHttpFunctionHandler,
  normalizeFunctionBinding,
  registerFunctionBindings,
} from './function-binding.ts';
export type {
  CharacterFunctionBinding,
  FunctionBindingProtocol,
  HttpFunctionBridgeOptions,
} from './function-binding.ts';
export {
  buildCharacterFunctionChainFragment,
  buildCharacterFunctionFragment,
  buildCharacterFunctionGroupFragment,
} from './character-workflow.ts';
export type {
  CharacterFunctionGroupCall,
  CharacterFunctionGroupWorkflowOptions,
  CharacterFunctionWorkflowOptions,
  CharacterWorkflowFragment,
} from './character-workflow.ts';
export {
  CHARACTER_TARGET_CONTRACTS,
  buildCharacterCompatibilityReport,
  checkCharacterTarget,
  compileCharacterTarget,
} from './character-contracts.ts';
export type {
  CharacterCompatibilityReport,
  CharacterContractOptions,
  CharacterSlotRequirement,
  CharacterTargetCompatibility,
  CharacterTargetContract,
  CharacterTargetId,
  CompiledCharacterTarget,
} from './character-contracts.ts';
export {
  CHAPTER_FORMATS,
  chapterFormatSpec,
  defaultStory,
  ensureStory,
  linearizeStory,
  mainlineSceneIds,
  mainlineScenes,
  normalizeFormats,
  outgoingEdges,
  reachableSceneIds,
  validateStory,
} from './story.ts';
export type {
  ChapterFormat,
  ChapterFormatSpec,
  StoryEdge,
  StoryEdgeKind,
  StoryEffect,
  StoryGraph,
  StoryIssue,
  StoryScene,
  StoryVariable,
} from './story.ts';
export { storyFromText } from './story-from-text.ts';
export type { StoryFromTextOptions } from './story-from-text.ts';
export { mergeStoryDraft } from './story-merge.ts';
export type {
  StoryMergeChange,
  StoryMergeMode,
  StoryMergeOptions,
  StoryMergeReport,
  StoryMergeResult,
} from './story-merge.ts';
export { buildGameManifest, buildStoryboard, sceneDuration } from './story-export.ts';
export type {
  GameChoice,
  GameManifest,
  GameManifestOptions,
  GameScene,
  StoryboardOptions,
  StoryboardShot,
} from './story-export.ts';
export {
  CAMERA_MOVE_LABELS,
  SHOT_SIZE_LABELS,
  SHOT_TRANSITION_LABELS,
  applyShotDirections,
  normalizeShotDirections,
  videoShotDirectionsKey,
} from './video-directing.ts';
export type {
  CameraMove,
  DirectedShot,
  ShotDirection,
  ShotDirectionMap,
  ShotSize,
  ShotTransition,
} from './video-directing.ts';
export {
  VIDEO_AUDIO_SCHEMA,
  buildVideoAudioPlan,
  cleanNarration,
} from './video-audio.ts';
export type {
  VideoAudioCue,
  VideoAudioPlan,
  VideoAudioRef,
} from './video-audio.ts';
export {
  VIDEO_SUBTITLE_MAX_CHARS,
  VIDEO_SUBTITLE_MAX_LINE_CHARS,
  buildVideoSubtitleCues,
  splitSubtitleText,
  videoSubtitleAt,
  wrapSubtitleLines,
} from './video-subtitles.ts';
export type { VideoSubtitleCue } from './video-subtitles.ts';
export {
  VIDEO_RENDER_SCHEMA,
  describeVideoRender,
  resolveVideoRenderSpec,
  videoRenderFfmpegArgs,
} from './video-render.ts';
export type {
  VideoCodec,
  VideoCodecChoice,
  VideoRenderInput,
  VideoRenderSpec,
} from './video-render.ts';
export { StoryPlayer, applyEffects, evaluateCondition } from './story-player.ts';
export type { StoryChoice, StoryHistoryEntry, StoryPlayerState, StoryValue } from './story-player.ts';
export {
  STORY_SAVE_SLOT_COUNT,
  buildStorySaveRecord,
  normalizeStorySaveSlots,
  saveSnippet,
  storySaveSlotsKey,
} from './story-save.ts';
export type { StorySaveInput, StorySaveRecord } from './story-save.ts';
export {
  collectStoryEnding,
  normalizeEndingCollection,
  storyEndingCollectionKey,
} from './story-collection.ts';
export type { StoryEndingCollection } from './story-collection.ts';
export {
  buildReaderDocument,
  longReaderProgressKey,
  normalizeLongReaderProgress,
  readerParagraphs,
  stripReaderDirectives,
} from './long-reader.ts';
export type {
  LongReaderProgress,
  ReaderChapter,
  ReaderChapterSource,
  ReaderDocument,
  ReaderSection,
} from './long-reader.ts';
export type {
  CacheScope,
  Connection,
  Issue,
  NodeCachePolicy,
  NodeFailurePolicy,
  NodeJoinPolicy,
  NodeCategory,
  NodeExecutionRecord,
  NodeInstance,
  NodeSpec,
  ParamSpec,
  ParamType,
  Port,
  PortRef,
  PortType,
  RunStatus,
  UsageDraft,
  UsageRecord,
  Workflow,
} from './types.ts';
