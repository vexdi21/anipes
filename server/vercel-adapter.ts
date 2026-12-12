// Vercel hands a Node function an IncomingMessage and a ServerResponse. The
// resolver and the relay are written against the Web Request/Response pair so
// the same code runs on Supabase, in tools/test-cloud-play.mjs and here. This
// is the whole bridge: rebuild the request, hand the response back, pipe the
// body so video keeps streaming instead of being buffered.

import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD']);

export async function toWebRequest(request: IncomingMessage): Promise<Request> {
  const host = request.headers.host || 'localhost';
  // Vercel terminates TLS in front of the function, so the socket is plain HTTP
  // while the visitor is on https. The origin built here ends up inside the
  // rewritten playlist, so it has to match what the browser actually asked for.
  const forwarded = request.headers['x-forwarded-proto'];
  const protocol = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()
    || ((request.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http');
  const url = new URL(request.url || '/', `${protocol}://${host}`);

  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(name, value);
    else if (Array.isArray(value)) headers.set(name, value.join(', '));
  }

  let body: Uint8Array | undefined;
  if (!METHODS_WITHOUT_BODY.has((request.method || 'GET').toUpperCase())) {
    const chunks: Uint8Array[] = [];
    for await (const chunk of request) {
      chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    }
    body = chunks.length ? Buffer.concat(chunks) : undefined;
  }

  return new Request(url, { method: request.method || 'GET', headers, body });
}

export async function sendWebResponse(
  response: Response,
  target: ServerResponse,
): Promise<void> {
  target.statusCode = response.status;
  response.headers.forEach((value, name) => {
    try {
      target.setHeader(name, value);
    } catch {
      /* a header Node will not take, drop it rather than fail the response */
    }
  });

  if (!response.body) {
    target.end();
    return;
  }

  await new Promise<void>((resolve) => {
    const stream = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
    stream.on('error', () => {
      target.destroy();
      resolve();
    });
    target.on('close', () => {
      stream.destroy();
      resolve();
    });
    stream.pipe(target);
    target.on('finish', resolve);
  });
}
