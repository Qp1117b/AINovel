/**
 * core/entities —— 实体档案
 * 只存“稳定事实”（身份、关系、持有物、状态），不存剧情流水；由 LLM 抽取后增量合并。
 */

export interface EntityRecord {
  name: string;
  type: string;
  facts: string[];
}

interface Entry extends EntityRecord {
  updatedAt: number;
}

export class EntityArchive {
  private readonly map = new Map<string, Entry>();

  get size(): number {
    return this.map.size;
  }

  upsert(record: EntityRecord): void {
    const existing = this.map.get(record.name);
    if (!existing) {
      this.map.set(record.name, { ...record, facts: [...record.facts], updatedAt: Date.now() });
      return;
    }
    existing.type = record.type || existing.type;
    for (const fact of record.facts) {
      if (!existing.facts.includes(fact)) existing.facts.push(fact);
    }
    existing.updatedAt = Date.now();
  }

  get(name: string): EntityRecord | null {
    const entry = this.map.get(name);
    return entry ? { name: entry.name, type: entry.type, facts: [...entry.facts] } : null;
  }

  all(): EntityRecord[] {
    return [...this.map.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
      .map((e) => ({ name: e.name, type: e.type, facts: [...e.facts] }));
  }

  /** 渲染成可进上下文的紧凑文本；超过 maxChars 时按实体整体丢弃并标注 */
  render(maxChars = 6000): string {
    const lines: string[] = [];
    let used = 0;
    let omitted = 0;
    for (const entity of this.all()) {
      const line = `- ${entity.name}（${entity.type}）：${entity.facts.join('；')}`;
      if (used + line.length > maxChars) {
        omitted += 1;
        continue;
      }
      lines.push(line);
      used += line.length;
    }
    if (omitted > 0) lines.push(`…另有 ${omitted} 个实体因预算未列入`);
    return lines.join('\n');
  }

  toJSON(): EntityRecord[] {
    return this.all();
  }

  static fromJSON(records: EntityRecord[]): EntityArchive {
    const archive = new EntityArchive();
    for (const record of records) archive.upsert(record);
    return archive;
  }
}
