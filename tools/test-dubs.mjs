// Local harness for supabase/functions/dubs: runs the same TypeScript with Node
// so the resolver can be checked before it is deployed.
//
//   node tools/test-dubs.mjs "Провожающая в последний путь Фрирен" "Sousou no Frieren" 1
//   node tools/test-dubs.mjs "..." "..." 1 AniDUB
//
// Set SUPABASE_URL=http://127.0.0.1:4780 together with tools/relay-local.mjs to
// check that the signed links actually play through the relay.

import { handle } from '../supabase/functions/dubs/index.ts';

const [ru, orig, episodeRaw, dub] = process.argv.slice(2);
const episode = Number(episodeRaw || 1);
const body = { title: { ru, orig }, episode, ...(dub ? { dub } : {}) };

const response = await handle(new Request('http://localhost/functions/v1/dubs', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
}));

const data = await response.json();
console.log('status', response.status, 'ok', data.ok, data.error || data.note || '');
if (data.dubs?.length) {
  console.log('dubs:', data.dubs.map((item) => `${item.name} [${item.providers.join(', ')}]`).join('\n      '));
}

for (const provider of data.providers || []) {
  if (!provider.label) continue;
  console.log(`- ${provider.label}: ${provider.streams?.length || 0} streams ${provider.error || ''}`);
  const first = (provider.streams || [])[0];
  if (!first) continue;
  console.log(`    ${first.kind} ${first.quality} ${String(first.url).slice(0, 96)}`);

  try {
    const answer = await fetch(first.url, { headers: { Range: 'bytes=0-2047' } });
    const buffer = new Uint8Array(await answer.arrayBuffer());
    const head = new TextDecoder().decode(buffer.slice(0, 60)).replace(/\s+/g, ' ');
    console.log(`    fetch ${answer.status} ${answer.headers.get('content-type')} ${buffer.length}b ${head}`);
  } catch (error) {
    console.log(`    fetch failed: ${error?.message || error}`);
  }
}
