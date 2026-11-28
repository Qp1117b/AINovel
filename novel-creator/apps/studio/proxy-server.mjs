/**
 * 本地一体化启动：静态工作台 + 免费模型反代。
 * 浏览器直连 Pollinations 会触发 Turnstile，这里由 Node 服务端转发。
 *
 *   npm run build && npm run serve
 *   $env:PORT=4180; npm run serve
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./dist/', import.meta.url));
const PORT = Number(process.env.PORT ?? '4173');
const UPSTREAM = 'https://text.pollinations.ai';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function proxy(req, res, url) {
  const target = `${UPSTREAM}${url.pathname.replace(/^\/api\/llm/, '')}${url.search}`;
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers: {
        ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}),
        accept: req.headers['accept'] ?? 'application/json',
      },
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await upstream.text();
    send(res, upstream.status, text, upstream.headers.get('content-type') ?? 'application/json; charset=utf-8');
  } catch (e) {
    send(res, 502, JSON.stringify({ error: { message: String(e) } }), 'application/json; charset=utf-8');
  }
}

/** 多模态同源反代：x-upstream 指向真实供应商 URL，支持二进制音频/视频 */
async function mediaProxy(req, res) {
  const target = req.headers['x-upstream'];
  if (typeof target !== 'string' || !/^https?:\/\//.test(target)) {
    send(res, 400, JSON.stringify({ error: { message: '缺少合法的 x-upstream' } }), 'application/json; charset=utf-8');
    return;
  }
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (['host', 'origin', 'referer', 'cookie', 'x-upstream', 'content-length', 'connection'].includes(key)) continue;
    if (typeof value === 'string') headers[key] = value;
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(300_000),
    });
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buffer);
  } catch (e) {
    send(res, 502, JSON.stringify({ error: { message: String(e) } }), 'application/json; charset=utf-8');
  }
}

async function serveStatic(req, res, url) {
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
  if (rel.includes('..')) return send(res, 400, 'bad path');
  let file = join(ROOT, rel || 'index.html');
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    file = join(ROOT, 'index.html');
  }
  try {
    const content = await readFile(file);
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000, immutable' });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    send(res, 404, 'not found');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  if (url.pathname.startsWith('/api/llm')) {
    await proxy(req, res, url);
    return;
  }
  if (url.pathname.startsWith('/api/media')) {
    await mediaProxy(req, res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'method not allowed');
    return;
  }
  await serveStatic(req, res, url);
});

server.listen(PORT, () => {
  console.log(`Novel Studio: http://localhost:${PORT}  (free model proxy: /api/llm)`);
});
