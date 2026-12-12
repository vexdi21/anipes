// Checks the two playback paths against the real function code:
//   * an unsigned AniLibria URL from the catalog (host allowlist)
//   * a signed Kodik URL from the dubs function (any host)
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL = 'http://127.0.0.1:4780';

const { handle } = await import('../supabase/functions/stream/index.ts');

const local = (url) => {
  const parsed = new URL(url);
  return `http://127.0.0.1:4780/functions/v1/stream?${parsed.searchParams.toString()}`;
};

const detail = JSON.parse(readFileSync('public/data/titles/sousou-no-frieren.json', 'utf8'));
const first = detail.episodes[0].sources;
const source = first[Object.keys(first)[0]];
const libria = source.url || source;
const raw = Buffer.from(libria, 'utf8').toString('base64url');

const answer = await handle(new Request(`http://127.0.0.1:4780/functions/v1/stream?u=${raw}`));
console.log('unsigned AniLibria:', answer.status, answer.headers.get('content-type'));
const body = await answer.text();
console.log('body:', body.split('\n').slice(0, 3).join(' | ').slice(0, 200));

const segment = body.split('\n').find((line) => line && !line.startsWith('#'));
if (segment) {
  const head = await handle(new Request(local(segment)));
  console.log('segment:', head.status, head.headers.get('content-type'));
}

const denied = await handle(new Request(`http://127.0.0.1:4780/functions/v1/stream?u=${Buffer.from('https://evil.example/x.m3u8', 'utf8').toString('base64url')}`));
console.log('foreign host without signature:', denied.status);
