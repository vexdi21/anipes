import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const ROOT = join(import.meta.dirname, '..');
const PORT = Number(process.env.STREAM_PORT || 4180);
const BASE = `http://127.0.0.1:${PORT}`;
const TTL = 10 * 60 * 1000;
const MAX_ENTRIES = 600;

const cache = new Map();
const registry = new Map();

let child = null;
let spawnBlocked = false;
let checkedAt = 0;
let lastStatus = null;

const pythonPath = () => {
  if (process.env.STREAM_PYTHON) return process.env.STREAM_PYTHON;
  const venv = process.platform === 'win32'
    ? join(ROOT, '.venv', 'Scripts', 'python.exe')
    : join(ROOT, '.venv', 'bin', 'python');
  return existsSync(venv) ? venv : 'python';
};

function remember(key, value) {
  const stamp = Date.now();
  cache.set(key, { stamp, value });
  if (cache.size > 400) {
    const stale = [...cache.entries()]
      .filter(([, item]) => stamp - item.stamp > TTL)
      .slice(0, 100);
    stale.forEach(([k]) => cache.delete(k));
  }
}

function recall(key) {
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() - item.stamp > TTL) {
    cache.delete(key);
    return null;
  }
  return item.value;
}

async function sidecar(pathname, payload, timeoutMs = 45000) {
  let response;
  try {
    response = await fetch(`${BASE}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw Object.assign(new Error('Сервис потоков не отвечает'), { status: 503, cause: error });
  }
  if (!response.ok) {
    throw Object.assign(new Error(`Сервис потоков ответил ${response.status}`), { status: 502 });
  }
  return response.json();
}

export async function sidecarStatus({ force = false } = {}) {
  if (!force && Date.now() - checkedAt < 4000) return lastStatus;
  checkedAt = Date.now();
  try {
    const response = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2500) });
    lastStatus = { ...(await response.json()), running: true };
  } catch {
    lastStatus = { ok: false, running: false, error: 'Сервис потоков не запущен' };
  }
  return lastStatus;
}

export async function ensureSidecar() {
  const status = await sidecarStatus({ force: true });
  if (status.running) return status;
  if (spawnBlocked) return status;

  const python = pythonPath();
  try {
    child = spawn(python, [join(ROOT, 'tools', 'stream-service.py'), '--port', String(PORT)], {
      cwd: ROOT,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout.on('data', (chunk) => process.stdout.write(`[stream] ${chunk}`));
    child.stderr.on('data', (chunk) => process.stderr.write(`[stream] ${chunk}`));
    child.on('error', (error) => {
      spawnBlocked = true;
      console.error(`Сервис потоков не запустился: ${error.message}`);
    });
    child.on('exit', (code) => {
      if (code && code !== 0) console.error(`Сервис потоков завершился с кодом ${code}`);
      child = null;
    });
  } catch (error) {
    spawnBlocked = true;
    return { ok: false, running: false, error: error.message };
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const next = await sidecarStatus({ force: true });
    if (next.running) return next;
  }
  return sidecarStatus({ force: true });
}

export function stopSidecar() {
  if (child) {
    try { child.kill(); } catch { /* ignore */ }
    child = null;
  }
}

const titlePayload = (title) => ({
  ru: title.ru,
  original: title.orig || title.original || null,
});

export async function listDubs(title, episode) {
  const key = `dubs:${title.slug}:${episode}`;
  const cached = recall(key);
  if (cached) return cached;

  await ensureSidecar();
  const data = await sidecar('/dubs', { title: titlePayload(title), episode });
  remember(key, data);
  return data;
}

export async function resolveDub(title, episode, dub) {
  const key = `resolve:${title.slug}:${episode}:${dub}`;
  const cached = recall(key);
  if (cached) return cached;

  await ensureSidecar();
  const data = await sidecar('/resolve', { title: titlePayload(title), episode, dub });

  if (data?.ok && Array.isArray(data.providers)) {
    data.providers = data.providers
      .filter((provider) => provider.streams?.length)
      .map((provider) => ({
        player: provider.player,
        label: provider.label,
        streams: provider.streams.map((stream) => {
          const playable = registerStream(stream);
          return { quality: stream.quality, kind: stream.kind, url: playable.url };
        }),
      }))
      .filter((provider) => provider.streams.length);
  }
  remember(key, data);
  return data;
}

/* ---------------------------------------------------------------- proxy */

function prune() {
  const now = Date.now();
  for (const [id, entry] of registry) {
    if (now > entry.expires) registry.delete(id);
  }
  if (registry.size > MAX_ENTRIES) {
    const oldest = [...registry.entries()].sort((a, b) => a[1].created - b[1].created).slice(0, 80);
    oldest.forEach(([id]) => registry.delete(id));
  }
}

export function registerStream(stream) {
  prune();
  const id = randomUUID().replace(/-/g, '').slice(0, 24);
  registry.set(id, {
    url: stream.url,
    headers: stream.headers || {},
    kind: stream.kind,
    allowed: new Set([stream.url]),
    expires: Date.now() + 45 * 60 * 1000,
    created: Date.now(),
  });
  return { id, url: `/api/play/${id}` };
}

const segmentURL = (id, absolute, entry) => {
  entry.allowed.add(absolute);
  const encoded = Buffer.from(absolute, 'utf8').toString('base64url');
  return `/api/play/${id}/seg?u=${encoded}`;
};

function rewritePlaylist(text, baseURL, id, entry) {
  const absolute = (value) => {
    try {
      return new URL(value, baseURL).toString();
    } catch {
      return null;
    }
  };

  return text.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (match, value) => {
        const resolved = absolute(value);
        return resolved ? `URI="${segmentURL(id, resolved, entry)}"` : match;
      });
    }
    const resolved = absolute(trimmed);
    return resolved ? segmentURL(id, resolved, entry) : line;
  }).join('\n');
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

async function fetchUpstream(entry, url, req) {
  const headers = { ...entry.headers };
  if (req.headers.range) headers.Range = req.headers.range;
  headers['Accept-Encoding'] = 'identity';
  const response = await fetch(url, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(60000),
  });
  entry.allowed.add(response.url);
  return response;
}

async function serveStream(entry, url, req, res, id) {
  const upstream = await fetchUpstream(entry, url, req);
  if (!upstream.ok && upstream.status !== 206) {
    res.writeHead(upstream.status === 403 ? 502 : upstream.status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Источник ответил ${upstream.status}`);
    return;
  }

  const type = (upstream.headers.get('content-type') || '').toLowerCase();
  const isPlaylist = type.includes('mpegurl') || new URL(url).pathname.toLowerCase().endsWith('.m3u8');

  if (isPlaylist) {
    const text = await upstream.text();
    const body = rewritePlaylist(text, upstream.url || url, id, entry);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
    return;
  }

  const headers = {};
  PASS_HEADERS.forEach((name) => {
    const value = upstream.headers.get(name);
    if (value) headers[name.replace(/(^|-)([a-z])/g, (_, dash, letter) => dash + letter.toUpperCase())] = value;
  });
  if (!headers['Content-Type']) headers['Content-Type'] = 'application/octet-stream';
  res.writeHead(upstream.status, headers);
  if (!upstream.body) return res.end();

  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => {
    if (!res.writableEnded) res.destroy();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

export async function proxyPlayable(req, res, id) {
  const entry = registry.get(id);
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Поток не найден или устарел. Перезапустите серию.');
  }
  if (Date.now() > entry.expires) {
    registry.delete(id);
    res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Ссылка на поток устарела. Перезапустите серию.');
  }
  try {
    await serveStream(entry, entry.url, req, res, id);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Источник потока недоступен');
    } else {
      res.end();
    }
  }
}

export async function proxySegment(req, res, id, url) {
  const entry = registry.get(id);
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Поток не найден или устарел.');
  }

  let target;
  try {
    target = Buffer.from(String(url || ''), 'base64url').toString('utf8');
  } catch {
    target = '';
  }
  if (!/^https?:\/\//i.test(target) || !entry.allowed.has(target)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Сегмент не принадлежит этому потоку');
  }

  try {
    await serveStream(entry, target, req, res, id);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Сегмент недоступен');
    } else {
      res.end();
    }
  }
}

export function streamStats() {
  return { registry: registry.size, cache: cache.size };
}
