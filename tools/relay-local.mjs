// Local stand-in for the two Edge Functions, running the real function code on
// Node so playback can be checked before anything is deployed.
//
//   node tools/relay-local.mjs 4780
//
// Serves both routes:
//   POST /functions/v1/dubs      resolve one dubbing
//   GET  /functions/v1/stream    relay a playlist or segment
//
// Then in the cloud page console:
//   const api = await import('/anipes/assets/js/api.js');
//   api.setStreamProxy('http://127.0.0.1:4780/functions/v1/stream');
//   api.setDubsProxy('http://127.0.0.1:4780/functions/v1/dubs');

import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const PORT = Number(process.argv[2] || 4780);
const BASE = `http://127.0.0.1:${PORT}`;

// The dubs function bakes its own address into every signed link, so it has to
// see the local relay as its project URL.
process.env.SUPABASE_URL = BASE;

const { handle: stream } = await import('../supabase/functions/stream/index.ts');
const { handle: dubs } = await import('../supabase/functions/dubs/index.ts');

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', BASE);
  const body = await new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });

  const relayed = new Request(url.toString(), {
    method: request.method || 'GET',
    headers: Object.entries(request.headers)
      .filter(([, value]) => typeof value === 'string'),
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : body,
  });

  try {
    const answer = url.pathname.endsWith('/dubs') ? await dubs(relayed) : await stream(relayed);
    const headers = {};
    answer.headers.forEach((value, name) => {
      if (name === 'content-length') return;
      headers[name] = value;
    });
    if (url.pathname.endsWith('/dubs') || !answer.body) {
      const payload = Buffer.from(await answer.arrayBuffer());
      headers['content-length'] = String(payload.length);
      response.writeHead(answer.status, headers);
      response.end(payload);
      return;
    }
    response.writeHead(answer.status, headers);
    Readable.fromWeb(answer.body).pipe(response);
  } catch (error) {
    response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(String(error?.message || error));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`relay on ${BASE}/functions/v1/stream and /functions/v1/dubs`);
});
