/**
 * core/bm25 —— 零依赖 BM25 检索
 * 中文按字二元组切词（单字串退化为单字），英文/数字按单词；适合“找上一章提过的名字/地点”。
 */

export interface Bm25Doc {
  id: string;
  text: string;
  meta?: Record<string, unknown>;
}

export interface Bm25Hit {
  id: string;
  score: number;
  text: string;
}

const CJK = /[\u4e00-\u9fff]/;

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  for (const word of lower.match(/[a-z0-9_]+/g) ?? []) tokens.push(word);

  const runs = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of runs) {
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i + 1 < run.length; i += 1) tokens.push(run.slice(i, i + 2));
  }

  return tokens;
}

interface Entry {
  doc: Bm25Doc;
  tf: Map<string, number>;
  length: number;
}

export class Bm25Index {
  private readonly entries: Entry[] = [];
  private readonly df = new Map<string, number>();
  private totalLength = 0;

  constructor(docs: Bm25Doc[] = []) {
    for (const doc of docs) this.add(doc);
  }

  get size(): number {
    return this.entries.length;
  }

  add(doc: Bm25Doc): void {
    const tokens = tokenize(`${doc.id} ${doc.text}`);
    const tf = new Map<string, number>();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);

    for (const token of tf.keys()) this.df.set(token, (this.df.get(token) ?? 0) + 1);

    this.entries.push({ doc, tf, length: tokens.length });
    this.totalLength += tokens.length;
  }

  search(query: string, topK = 3): Bm25Hit[] {
    const queryTokens = [...new Set(tokenize(query))];
    if (queryTokens.length === 0 || this.entries.length === 0) return [];

    const n = this.entries.length;
    const avgdl = this.totalLength / n || 1;
    const k1 = 1.2;
    const b = 0.75;

    const scored: Bm25Hit[] = [];
    for (const entry of this.entries) {
      let score = 0;
      for (const token of queryTokens) {
        const freq = entry.tf.get(token) ?? 0;
        if (freq === 0) continue;
        const df = this.df.get(token) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * entry.length) / avgdl)));
      }
      if (score > 0) scored.push({ id: entry.doc.id, score, text: entry.doc.text });
    }

    return scored.sort((a, b2) => b2.score - a.score || a.id.localeCompare(b2.id)).slice(0, topK);
  }
}

/** 取命中片段，优先截取第一次出现的位置，避免返回整章 */
export function snippetAround(text: string, query: string, radius = 220): string {
  const needle = [...query].find((ch) => CJK.test(ch) && text.includes(ch));
  if (!needle) return text.slice(0, radius * 2);
  const at = text.indexOf(needle);
  const start = Math.max(0, at - radius);
  const end = Math.min(text.length, at + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}
