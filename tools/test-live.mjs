// Checks a deployed pair of routes, wherever they live: Supabase Edge Functions
// or Vercel /api. Resolves a title, asks for two dubbings that use different
// players, follows the returned stream and reads the first segment.
//
//   node tools/test-live.mjs https://your-project.vercel.app/api
//   node tools/test-live.mjs https://<project>.supabase.co/functions/v1

const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) {
  console.error('usage: node tools/test-live.mjs <base-url>');
  process.exit(2);
}

const title = { ru: 'Провожающая в последний путь Фрирен', orig: 'Sousou no Frieren' };

async function resolve(dub) {
  const started = Date.now();
  const response = await fetch(`${base}/dubs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://vexdi21.github.io' },
    body: JSON.stringify({ title, episode: 1, dub }),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: response.status, ms: Date.now() - started, cors: response.headers.get('access-control-allow-origin'), data, raw: text.slice(0, 200) };
}

const listing = await resolve(undefined);
console.log(`list: ${listing.status} in ${listing.ms} ms, CORS ${listing.cors}`);
if (!listing.data?.dubs?.length) {
  console.log(`  no dubs. note: ${listing.data?.note || listing.data?.error || listing.raw}`);
  process.exitCode = 1;
} else {
  console.log(`  ${listing.data.dubs.length} dubbings: ${listing.data.dubs.map((d) => d.name).join(', ')}`);
}

for (const dub of ['AniDUB', 'Dream Cast']) {
  const answer = await resolve(dub);
  const provider = answer.data?.providers?.[0];
  console.log(`\n== ${dub}: ${answer.status} in ${answer.ms} ms ${answer.data?.note ? `note=${answer.data.note}` : ''}`);
  if (!provider?.streams?.length) {
    console.log(`  nothing to play. providers=${JSON.stringify((answer.data?.providers || []).map((p) => `${p.label}:${p.error || p.streams.length}`))}`);
    process.exitCode = 1;
    continue;
  }

  const stream = provider.streams[0];
  console.log(`  ${provider.label}, ${provider.streams.length} streams, ${stream.kind}`);
  const headers = stream.kind === 'mp4' ? { Range: 'bytes=0-2048' } : {};
  const started = Date.now();
  const media = await fetch(stream.url, { headers, signal: AbortSignal.timeout(60_000) });
  console.log(`  stream -> ${media.status} ${media.headers.get('content-type')} in ${Date.now() - started} ms`);

  if (stream.kind === 'hls') {
    const playlist = await media.text();
    const first = playlist.split('\n').find((line) => line.trim() && !line.startsWith('#'));
    if (!first) {
      console.log('  playlist has no segments');
      process.exitCode = 1;
      continue;
    }
    const segment = await fetch(new URL(first, stream.url), { signal: AbortSignal.timeout(60_000) });
    console.log(`  segment -> ${segment.status} ${segment.headers.get('content-type')}`);
    await segment.arrayBuffer();
  } else {
    await media.arrayBuffer();
  }
}

console.log(process.exitCode ? '\nsome checks failed' : '\nall good');
