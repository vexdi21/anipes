// Checks the cloud adapter (public/assets/js/api.js) against the real resolver,
// without a browser: the page's fetch/document/localStorage are stubbed, the
// static build is served locally, and both Edge Functions run through
// tools/relay-local.mjs.
//
//   node tools/test-cloud-client.mjs

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

const RELAY = 'http://127.0.0.1:4793';
const SITE = 'http://127.0.0.1:4794';
const BASE = '/anipes/';

process.env.SUPABASE_URL = RELAY;
const { handle: stream } = await import('../supabase/functions/stream/index.ts');
const { handle: dubs } = await import('../supabase/functions/dubs/index.ts');

const relay = createServer(async (request, response) => {
  const url = new URL(request.url || '/', RELAY);
  const body = await new Promise((done) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => done(Buffer.concat(chunks)));
  });
  const relayed = new Request(url.toString(), {
    method: request.method || 'GET',
    headers: Object.entries(request.headers).filter(([, value]) => typeof value === 'string'),
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : body,
  });
  const answer = url.pathname.endsWith('/dubs') ? await dubs(relayed) : await stream(relayed);
  const headers = {};
  answer.headers.forEach((value, name) => { if (name !== 'content-length') headers[name] = value; });
  const payload = Buffer.from(await answer.arrayBuffer());
  headers['content-length'] = String(payload.length);
  response.writeHead(answer.status, headers);
  response.end(payload);
});
await new Promise((done) => relay.listen(4793, '127.0.0.1', done));

const root = resolve('public');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };

const site = createServer(async (request, response) => {
  const url = new URL(request.url || '/', SITE);
  let path = url.pathname;
  if (!path.startsWith(BASE)) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('outside base');
    return;
  }
  path = decodeURIComponent(path.slice(BASE.length)) || 'index.html';
  const file = join(root, path);
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    response.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('missing');
  }
});
await new Promise((done) => site.listen(4794, '127.0.0.1', done));

const store = new Map([['anipes.backend', 'cloud']]);
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};
globalThis.document = { baseURI: `${SITE}${BASE}` };

const module = await import('../public/assets/js/api.js');
const api = module.api;
module.setStreamProxy(`${RELAY}/functions/v1/stream`);
module.setDubsProxy(`${RELAY}/functions/v1/dubs`);

const slug = 'sousou-no-frieren';
const list = await api.streams(slug, { episode: 1 });
console.log('mode:', module.backendMode());
console.log('dubs:', (list.dubs || []).map((dub) => `${dub.name} [${dub.providers.join(', ')}]`).join(' | '));

const chosen = (list.dubs || []).find((dub) => dub.name === 'AniDUB');
if (!chosen) throw new Error('AniDUB missing from the cloud dubbing list');

const resolved = await api.streams(slug, { episode: 1, dub: 'AniDUB' });
console.log('providers:', (resolved.providers || []).map((item) => `${item.label}:${item.streams.length}`).join(' '), resolved.note || '');
const first = resolved.providers?.[0]?.streams?.[0];
if (!first) throw new Error('no stream resolved for AniDUB');

const answer = await fetch(first.url);
const body = await answer.text();
console.log('playlist:', answer.status, answer.headers.get('content-type'), body.split('\n')[0]);

const segment = body.split('\n').find((line) => line && !line.startsWith('#'));
if (segment) {
  const head = await fetch(segment, { headers: { Range: 'bytes=0-1024' } });
  console.log('segment:', head.status, head.headers.get('content-type'));
}

relay.close();
site.close();
relay.closeAllConnections?.();
site.closeAllConnections?.();
process.exit(0);
