/**
 * core/hash —— 稳定序列化与指纹
 * 不依赖 node:crypto / WebCrypto，保证浏览器与桌面端结果一致。
 */

/** 键排序后的稳定 JSON；函数与 undefined 被丢弃 */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();

  const walk = (v: unknown): string => {
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'undefined') return 'null';
    if (t === 'number') return Number.isFinite(v as number) ? String(v) : 'null';
    if (t === 'boolean') return String(v);
    if (t === 'string') return JSON.stringify(v);
    if (t === 'bigint') return JSON.stringify(String(v));
    if (t === 'function' || t === 'symbol') return 'null';

    if (typeof v === 'object') {
      const obj = v as object;
      if (seen.has(obj)) return '"[circular]"';
      seen.add(obj);

      if (Array.isArray(obj)) {
        return '[' + obj.map(walk).join(',') + ']';
      }
      if (obj instanceof Map) {
        const entries = [...obj.entries()]
          .map(([k, val]) => [String(k), walk(val)] as const)
          .sort((a, b) => (a[0] < b[0] ? -1 : 1));
        return '{' + entries.map(([k, s]) => JSON.stringify(k) + ':' + s).join(',') + '}';
      }
      if (obj instanceof Set) {
        return '[' + [...obj].map(walk).sort().join(',') + ']';
      }

      const rec = obj as Record<string, unknown>;
      const keys = Object.keys(rec).sort();
      const parts: string[] = [];
      for (const k of keys) {
        const val = rec[k];
        if (typeof val === 'function' || typeof val === 'undefined') continue;
        parts.push(JSON.stringify(k) + ':' + walk(val));
      }
      return '{' + parts.join(',') + '}';
    }

    return 'null';
  };

  return walk(value);
}

/** FNV-1a 双流（32×2），输出 16 位十六进制，足够做内容指纹 */
export function hashOf(value: unknown, size = 16): string {
  const input = typeof value === 'string' ? value : stableStringify(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;

  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }

  const hex = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return hex.slice(0, Math.min(size, 16));
}
