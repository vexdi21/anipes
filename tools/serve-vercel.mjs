// Runs the Vercel entry points behind a plain HTTP server, the way Vercel calls
// them: a Node request in, a Node response out. Used to prove the adapter and
// the shared resolver work before anything is deployed.
//
//   node tools/serve-vercel.mjs 4790
//
// Then point the functions at it:
//   STREAM_ENDPOINT=http://127.0.0.1:4790/api/stream node tools/serve-vercel.mjs 4790
//   node tools/test-live.mjs http://127.0.0.1:4790

import { createServer } from 'node:http';

const port = Number(process.argv[2] || 4790);

const routes = {
  '/api/dubs': (await import('../api/dubs.ts')).default,
  '/api/stream': (await import('../api/stream.ts')).default,
};

const server = createServer(async (request, response) => {
  const path = (request.url || '/').split('?')[0].replace(/\/$/, '');
  const handler = routes[path];
  if (!handler) {
    response.statusCode = 404;
    response.end('not found');
    return;
  }
  try {
    await handler(request, response);
  } catch (error) {
    console.error(path, error);
    if (!response.headersSent) {
      response.statusCode = 500;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    response.end(JSON.stringify({ ok: false, error: String(error) }));
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`vercel routes on http://127.0.0.1:${port}/api/{dubs,stream}`);
});
