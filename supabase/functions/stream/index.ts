// AniLibria and player stream relay for the static build.
//
// The CDNs answer 503 to any request that carries an Origin header, and some of
// them (Kodik, AniBoom) only answer with their own Referer, which a browser
// cannot set. This function requests the same URLs with the headers they expect
// and rewrites every playlist so the player keeps talking to Supabase instead of
// the CDN.
//
//   https://<project>.supabase.co/functions/v1/stream?u=<base64url(url)>
//   https://<project>.supabase.co/functions/v1/stream?u=<base64url(json)>&s=<hmac>
//
// The json form carries the headers: {"u": url, "r": referer, "o": origin, "a": user-agent}.
// It is signed by the dubs function, so a host that is only known at runtime
// (Kodik and AniBoom serve video from rotating domains) can be relayed too.
//
// Deploy with: supabase functions deploy stream --no-verify-jwt

const ALLOWED_HOSTS = [
  /(^|\.)libria\.fun$/i,
  /(^|\.)anilibria\.tv$/i,
  /(^|\.)anilibria\.top$/i,
];

const STREAM_SECRET = env('ANIPES_STREAM_SECRET') || 'anipes-stream-v1';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'range,content-type',
  'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
  'Access-Control-Expose-Headers': 'content-length,content-range,accept-ranges',
};

const PLAYLIST_TYPE = 'application/vnd.apple.mpegurl';
const DEFAULT_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function env(name: string): string | undefined {
  const holder = globalThis as unknown as { Deno?: { env?: { get(key: string): string | undefined } }; process?: { env?: Record<string, string | undefined> } };
  try {
    const deno = holder.Deno?.env?.get(name);
    if (deno) return deno;
  } catch {
    /* not Deno */
  }
  return holder.process?.env?.[name];
}

const decode = (value: string): string | null => {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    return decoder.decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
};

const encode = (value: string): string => {
  let binary = '';
  encoder.encode(value).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const allowed = (url: URL) => ALLOWED_HOSTS.some((pattern) => pattern.test(url.hostname));

const fail = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });

interface Payload {
  u: string;
  r?: string;
  o?: string;
  a?: string;
}

function readPayload(raw: string): Payload | null {
  const text = decode(raw);
  if (!text) return null;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Partial<Payload>;
      if (typeof parsed.u === 'string' && /^https?:/i.test(parsed.u)) {
        return {
          u: parsed.u,
          ...(typeof parsed.r === 'string' ? { r: parsed.r } : {}),
          ...(typeof parsed.o === 'string' ? { o: parsed.o } : {}),
          ...(typeof parsed.a === 'string' ? { a: parsed.a } : {}),
        };
      }
    } catch {
      /* not json: fall through to the plain url form */
    }
  }
  return { u: text };
}

let signKey: Promise<CryptoKey> | null = null;

function key(): Promise<CryptoKey> {
  if (!signKey) {
    signKey = crypto.subtle.importKey('raw', encoder.encode(STREAM_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }
  return signKey;
}

async function evidence(raw: string): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await key(), encoder.encode(raw));
  let binary = '';
  new Uint8Array(signature).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function equal(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

async function rewritePlaylist(text: string, base: URL, origin: string, headers: Payload): Promise<string> {
  const signed = async (value: string): Promise<string> => {
    try {
      const absolute = new URL(value, base);
      if (absolute.protocol !== 'https:' && absolute.protocol !== 'http:') return value;
      const payload: Payload = { u: absolute.toString() };
      if (headers.r) payload.r = headers.r;
      if (headers.o) payload.o = headers.o;
      if (headers.a) payload.a = headers.a;
      const raw = encode(JSON.stringify(payload));
      return `${origin}?u=${raw}&s=${await evidence(raw)}`;
    } catch {
      return value;
    }
  };

  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) {
      const replaced: string[] = [];
      const pattern = /URI="([^"]+)"/g;
      let index = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(line)) !== null) {
        replaced.push(line.slice(index, match.index), `URI="${await signed(match[1])}"`);
        index = match.index + match[0].length;
      }
      replaced.push(line.slice(index));
      out.push(replaced.join(''));
      continue;
    }
    out.push(await signed(trimmed));
  }
  return out.join('\n');
}

function upstreamHeaders(request: Request, payload: Payload): Record<string, string> {
  const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
  const range = request.headers.get('range');
  if (range) headers.Range = range;
  if (payload.r) headers.Referer = payload.r;
  if (payload.o) headers.Origin = payload.o;
  headers['User-Agent'] = payload.a || DEFAULT_AGENT;
  return headers;
}

export async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Метод не поддерживается');

  const incoming = new URL(request.url);
  const raw = incoming.searchParams.get('u');
  if (!raw) return fail(400, 'Не указан адрес потока');

  const payload = readPayload(raw);
  if (!payload) return fail(400, 'Адрес потока повреждён');

  let target: URL;
  try {
    target = new URL(payload.u);
  } catch {
    return fail(400, 'Адрес потока повреждён');
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return fail(400, 'Недопустимый адрес');

  // Catalog links (AniLibria) are unsigned and limited to their CDN. Anything
  // else has to carry the signature the dubs function issued for this payload.
  const signature = incoming.searchParams.get('s');
  if (signature) {
    if (!equal(signature, await evidence(raw))) return fail(403, 'Подпись потока не совпадает');
  } else if (!allowed(target)) {
    return fail(403, 'Этот источник не разрешён');
  }

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      headers: upstreamHeaders(request, payload),
      redirect: 'follow',
    });
  } catch {
    return fail(502, 'Источник потока недоступен');
  }

  if (!upstream.ok && upstream.status !== 206) {
    return fail(upstream.status === 403 || upstream.status === 503 ? 502 : upstream.status, `Источник ответил ${upstream.status}`);
  }

  const type = (upstream.headers.get('content-type') || '').toLowerCase();
  const isPlaylist = type.includes('mpegurl') || target.pathname.toLowerCase().endsWith('.m3u8');

  if (isPlaylist) {
    const body = await rewritePlaylist(
      await upstream.text(),
      new URL(upstream.url || target.toString()),
      incoming.origin + incoming.pathname,
      payload,
    );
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
}

const runtime = globalThis as unknown as { Deno?: { serve(handler: (request: Request) => Promise<Response>): void } };
if (runtime.Deno) runtime.Deno.serve(handle);
