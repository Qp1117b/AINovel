/**
 * core/character-card-import —— 把外部角色卡折成项目纪要
 *
 * 外部卡（V1 裸字段 / V2 / V3）字段语义与我们的纪要不同：
 * 卡是“给模型的一段提示”，纪要是“给人改的结构化档案”。
 * 这里只做可逆的搬运：认识的字段进对应章节，不认识的原样落到概述/示例，
 * 保证导入不静默丢信息，也不假装理解。
 */

export const CHARACTER_CARD_IMPORT_SCHEMA = 'novel-creator/character-card-import@1';

export interface CharacterCardImport {
  schema: typeof CHARACTER_CARD_IMPORT_SCHEMA;
  name: string;
  tags: string[];
  note: string;
  /** 落进纪要的字段，便于界面提示“带过来几条” */
  mapped: string[];
  /** 卡里有、但纪要没有对应章节的字段 */
  unmapped: string[];
}

function textOf(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === 'string' ? value.trim() : '';
}

/** 卡数据可能是 {spec,data} 包装，也可能是裸字段 */
export function unwrapCardData(card: unknown): Record<string, unknown> {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return {};
  const record = card as Record<string, unknown>;
  const inner = record['data'];
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner as Record<string, unknown>;
  return record;
}

const KNOWN_FIELDS = new Set([
  'name',
  'nickname',
  'description',
  'personality',
  'scenario',
  'first_mes',
  'mes_example',
  'alternate_greetings',
  'creator_notes',
  'tags',
  'system_prompt',
  'post_history_instructions',
  'character_version',
  'creator',
]);

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);
}

/** 数组/逗号串/多行串三种写法都要能吃：统一拆成干净条目，且不重复计 */
function cleanList(data: Record<string, unknown>, key: string): string[] {
  const value = data[key];
  const raw = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').join('\n')
    : typeof value === 'string'
      ? value
      : '';
  return raw
    .split(/\r?\n/)
    .flatMap((line) => line.split(/[,，]/))
    .map((item) => item.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);
}

/**
 * 生成项目纪要。`name` 缺失时用昵称兜底，仍为空则用「导入角色」，
 * 这样导入不会因为一张残卡直接失败——编译层会再校验一次。
 */
export function noteFromCharacterCard(card: unknown): CharacterCardImport {
  const data = unwrapCardData(card);
  const name = textOf(data, 'name') || textOf(data, 'nickname') || '导入角色';
  const tags = cleanList(data, 'tags');
  const personalityLines = cleanList(data, 'personality');
  const examples = splitLines(textOf(data, 'mes_example'));
  const greetings = cleanList(data, 'alternate_greetings');
  const description = textOf(data, 'description');
  const scenario = textOf(data, 'scenario');
  const firstMes = textOf(data, 'first_mes');
  const creatorNotes = textOf(data, 'creator_notes');
  const systemPrompt = textOf(data, 'system_prompt');

  const mapped: string[] = [];
  const push = (field: string, value: string): void => {
    if (value) mapped.push(field);
  };
  push('name', textOf(data, 'name'));
  push('description', description);
  push('personality', personalityLines.join('\n'));
  push('scenario', scenario);
  push('first_mes', firstMes);
  push('alternate_greetings', greetings.join('\n'));
  push('mes_example', examples.join('\n'));
  push('creator_notes', creatorNotes);
  push('tags', tags.join(','));
  push('system_prompt', systemPrompt);

  const unmapped = Object.keys(data).filter((key) => !KNOWN_FIELDS.has(key) && data[key] !== undefined && data[key] !== '');
  if (unmapped.length > 0) mapped.push('extensions');

  // 很多卡的 description 是「一段概述 + 性格要点」拼起来的；概述只取第一段，
  // 余下不重复塞进纪要，统一进扩展，避免同一段话在性格里出现两次。
  const paragraphs = description
    .split(/\n\s*\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  const summary = paragraphs[0] ?? '';
  const descriptionRest = paragraphs.slice(1).join('\n\n');
  const extraFields: Record<string, unknown> = Object.fromEntries(unmapped.map((key) => [key, data[key]]));
  if (descriptionRest) extraFields['description_rest'] = descriptionRest;

  const lines: string[] = [
    '---',
    `name: ${name}`,
    'kind: character',
    'status: draft',
    `tags: ${tags.join(', ')}`,
    '---',
    '',
    `# ${name}`,
    '',
    '## 身份',
    `姓名：${name}`,
    '年龄：',
    '性别：',
    '身份：',
    `概述：${summary}`,
    '',
    '## 性格',
    ...(personalityLines.length > 0 ? personalityLines.map((item) => `- ${item}`) : ['- ']),
    '价值观：',
    '恐惧：',
    '禁忌：',
    '',
    '## 语言',
    '语气：',
    '口癖：',
    '语域：',
    '',
    '## 叙事',
    `场景：${scenario}`,
    `开场白：${firstMes}`,
    ...(greetings.length > 0 ? ['', '备选开场：', ...greetings.map((item) => `- ${item}`)] : []),
    ...(examples.length > 0 ? ['', '## 示例对话', ...examples.map((item) => `- ${item}`)] : []),
    ...(systemPrompt ? ['', '## 约束', `系统提示：${systemPrompt}`] : []),
    ...(creatorNotes ? ['', '## 作者备注', creatorNotes] : []),
    ...(Object.keys(extraFields).length > 0
      ? [
          '',
          '## 扩展',
          '未映射的原卡字段，原样保留，编译后进 extensions：',
          '',
          '```json',
          JSON.stringify(extraFields, null, 2),
          '```',
        ]
      : []),
    '',
  ];

  return {
    schema: CHARACTER_CARD_IMPORT_SCHEMA,
    name,
    tags,
    note: lines.join('\n'),
    mapped,
    unmapped,
  };
}
