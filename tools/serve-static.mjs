// Serves public/ the way GitHub Pages does: everything under a project
// subpath, no /api, 404.html for unknown paths.
//
//   node tools/serve-static.mjs [port] [base]
//   node tools/serve-static.mjs 4174 /anipes/

import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', 'public');
const port = Number(process.argv[2] || 4174);
const base = `/${String(process.argv[3] || '/anipes/').replace(/^\/|\/$/g, '')}/`.replace(/^\/\/$/, '/');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const send = (res, status, body, type = 'text/html; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(body);
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);

  if (base !== '/' && pathname === base.slice(0, -1)) {
    res.writeHead(301, { Location: base });
    return res.end();
  }
  if (base !== '/' && !pathname.startsWith(base)) {
    return send(res, 404, '<h1>404</h1><p>Not under the project path.</p>');
  }

  let relative = base === '/' ? pathname.slice(1) : pathname.slice(base.length);
  if (!relative || relative.endsWith('/')) relative += 'index.html';

  const target = normalize(join(root, relative));
  if (!target.startsWith(root)) return send(res, 403, '<h1>403</h1>');

  if (existsSync(target) && statSync(target).isFile()) {
    const type = types[extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    return createReadStream(target).pipe(res);
  }

  const notFound = join(root, '404.html');
  if (existsSync(notFound)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return createReadStream(notFound).pipe(res);
  }
  return send(res, 404, '<h1>404</h1><p>Страница не найдена.</p>');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`static: http://127.0.0.1:${port}${base}`);
  console.log(`root:   ${root}`);
});
