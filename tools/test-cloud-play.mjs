// Checks the cloud playback path end to end without deploying anything:
// the dubs function resolves a stream, the stream function relays it, and the
// playlist it returns must point back at the relay.
//
//   node tools/test-cloud-play.mjs

process.env.SUPABASE_URL = 'http://127.0.0.1:4780';

const { handle: dubs } = await import('../supabase/functions/dubs/index.ts');
const { handle: stream } = await import('../supabase/functions/stream/index.ts');

const call = async (body) => {
  const response = await dubs(new Request('http://localhost/functions/v1/dubs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return response.json();
};

const relay = async (url, extra = {}) => {
  const parsed = new URL(url);
  const local = `http://localhost/functions/v1/stream?${parsed.searchParams.toString()}`;
  return stream(new Request(local, { headers: extra }));
};

const title = { ru: 'Провожающая в последний путь Фрирен', orig: 'Sousou no Frieren' };

for (const dub of ['AniDUB', 'Dream Cast']) {
  const data = await call({ title, episode: 1, dub });
  console.log(`\n== ${dub}: ${data.ok} ${data.note || ''}`);
  for (const provider of data.providers || []) {
    console.log(`  ${provider.label}: ${provider.streams.length} streams ${provider.error || ''}`);
    const first = provider.streams[0];
    if (!first) continue;

    const response = await relay(first.url, first.kind === 'mp4' ? { Range: 'bytes=0-2048' } : {});
    console.log(`   ${first.kind} -> ${response.status} ${response.headers.get('content-type')}`);
    if (first.kind === 'hls') {
      const text = await response.text();
      const lines = text.split('\n');
      console.log('   playlist head:', lines.slice(0, 4).join(' | ').slice(0, 160));
      const segment = lines.find((line) => line && !line.startsWith('#'));
      if (segment) {
        const head = await relay(segment);
        console.log('   segment ->', head.status, head.headers.get('content-type'));
      }
    } else {
      const buffer = await response.arrayBuffer();
      console.log('   bytes:', buffer.byteLength);
    }
    break;
  }
}
