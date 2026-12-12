// Local stand-in for supabase/functions/stream, used to check the relay without
// deploying it. Same rules: no Origin header upstream, playlist entries rewritten
// back to this server, host allowlist, range passthrough.
//
//   node tools/relay-local.mjs 4780
//
// Then in the browser console on the preview page (cloud mode):
//   const api = await import('/anipes/assets/js/api.js');
//   api.setStreamProxy('http://127.0.0.1:4780/stream');

import { createServer } from 'node:http';

const PORT = Number(process.argv[2] || 4780);
const ALLOWED = [/(^|\.)libria\.fun$/i, /(^|\.)anilibria\.tv$/i, /(^|\.)anilibria\.top$/i];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'range,content-type',
  'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
  'Access-Control-Expose-Headers': 'content-length,content-range,accept-ranges',
};
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

const allowed = (url) => ALLOWED.some((re) => re.test(url.hostname));

const rewrite = (text, base, self) => text.split(/\r?\n/).map((line) => {
  const trimmed = line.trim();
  if (!trimmed) return line;
  const make = (value) => {
    try {
      const abs = new URL(value, base);
      if (!allowed(abs)) return value;
      return `${self}?u=${Buffer.from(abs.toString(), 'utf8').toString('base64url')}`;
    } catch {
      return value;
    }
  };
  if (trimmed.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, v) => `URI="${make(v)}"`);
  return make(trimmed);
}).join('\n');

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }

  const here = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const raw = here.searchParams.get('u');
  if (!raw) {
    res.writeHead(400, { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Нужен адрес потока');
  }

  let target;
  try {
    target = new URL(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    res.writeHead(400, { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Некорректный адрес');
  }
  if (!allowed(target)) {
    res.writeHead(403, { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Источник не разрешён');
  }

  const headers = { 'Accept-Encoding': 'identity' };
  if (req.headers.range) headers.Range = req.headers.range;

  let upstream;
  try {
    upstream = await fetch(target.toString(), { headers, redirect: 'follow' });
  } catch {
    res.writeHead(502, { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Источник недоступен');
  }

  const type = (upstream.headers.get('content-type') || '').toLowerCase();
  if (type.includes('mpegurl') || target.pathname.toLowerCase().endsWith('.m3u8')) {
    const body = rewrite(await upstream.text(), upstream.url || target.toString(), `http://127.0.0.1:${PORT}/stream`);
    res.writeHead(200, { ...CORS, 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
    return res.end(body);
  }

  const out = { ...CORS };
  PASS.forEach((name) => {
    const value = upstream.headers.get(name);
    if (value) out[name] = value;
  });
  res.writeHead(upstream.status, out);
  if (!upstream.body || req.method === 'HEAD') return res.end();
  for await (const chunk of upstream.body) res.write(chunk);
  res.end();
});

server.listen(PORT, '127.0.0.1', () => console.log(`relay http://127.0.0.1:${PORT}/stream`));
