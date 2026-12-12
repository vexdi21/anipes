// AniLibria stream relay for the static build.
//
// The CDN answers 503 to any request that carries an Origin header, so a page
// on GitHub Pages cannot play a stream directly: the browser always sends one.
// This function requests the same URLs without that header and rewrites every
// playlist so the player keeps talking to Supabase instead of the CDN.
//
//   https://<project>.supabase.co/functions/v1/stream?u=<base64url(url)>
//
// Deploy with: supabase functions deploy stream --no-verify-jwt

const ALLOWED_HOSTS = [
  /(^|\.)libria\.fun$/i,
  /(^|\.)anilibria\.tv$/i,
  /(^|\.)anilibria\.top$/i,
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'range,content-type',
  'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
  'Access-Control-Expose-Headers': 'content-length,content-range,accept-ranges',
};

const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';

const decode = (value: string): string | null => {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    return new TextDecoder().decode(
      Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0)),
    );
  } catch {
    return null;
  }
};

const encode = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const allowed = (url: URL) => ALLOWED_HOSTS.some((pattern) => pattern.test(url.hostname));

const fail = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });

function rewritePlaylist(text: string, base: URL, origin: string): string {
  const proxy = (value: string) => {
    try {
      const absolute = new URL(value, base);
      if (!allowed(absolute)) return value;
      return `${origin}?u=${encode(absolute.toString())}`;
    } catch {
      return value;
    }
  };

  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, value) => `URI="${proxy(value)}"`);
      }
      return proxy(trimmed);
    })
    .join('\n');
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Метод не поддерживается');

  const incoming = new URL(request.url);
  const raw = incoming.searchParams.get('u');
  if (!raw) return fail(400, 'Не указан адрес потока');

  const decoded = decode(raw);
  if (!decoded) return fail(400, 'Адрес потока повреждён');

  let target: URL;
  try {
    target = new URL(decoded);
  } catch {
    return fail(400, 'Адрес потока повреждён');
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return fail(400, 'Недопустимый адрес');
  if (!allowed(target)) return fail(403, 'Этот источник не разрешён');

  const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
  const range = request.headers.get('range');
  if (range) headers.Range = range;

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), { headers, redirect: 'follow' });
  } catch {
    return fail(502, 'Источник потока недоступен');
  }

  if (!upstream.ok && upstream.status !== 206) {
    return fail(upstream.status === 403 || upstream.status === 503 ? 502 : upstream.status, `Источник ответил ${upstream.status}`);
  }

  const type = (upstream.headers.get('content-type') || '').toLowerCase();
  const isPlaylist = type.includes('mpegurl') || target.pathname.toLowerCase().endsWith('.m3u8');

  if (isPlaylist) {
    const body = rewritePlaylist(await upstream.text(), new URL(upstream.url || target.toString()), incoming.origin + incoming.pathname);
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': PLAYLIST_TYPE,
        'Cache-Control': 'no-store',
      },
    });
  }

  const pass: Record<string, string> = {};
  ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'].forEach((name) => {
    const value = upstream.headers.get(name);
    if (value) pass[name] = value;
  });
  if (!pass['content-type']) pass['content-type'] = 'application/octet-stream';

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: { ...CORS, ...pass, 'Cache-Control': 'public, max-age=86400' },
  });
});
