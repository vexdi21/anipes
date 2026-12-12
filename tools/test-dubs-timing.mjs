// Times a cold dubs call: list first, then one dubbing, then the same one again
// (should hit the in-memory cache). Also prints the note when nothing resolves.
import { spawn } from 'node:child_process';

const port = process.argv[2] || '4791';
const relay = spawn(process.execPath, ['tools/relay-local.mjs', port], {
  env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${port}` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
relay.stderr.on('data', (chunk) => process.stderr.write(chunk));
await new Promise((done) => relay.stdout.once('data', done));

const ask = async (label, body) => {
  const started = Date.now();
  const answer = await fetch(`http://127.0.0.1:${port}/functions/v1/dubs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:4174' },
    body: JSON.stringify(body),
  });
  const data = await answer.json();
  const ms = Date.now() - started;
  console.log(
    label.padEnd(10),
    String(ms).padStart(6) + 'ms',
    'dubs=' + (data.dubs || []).length,
    'providers=' + (data.providers || [])
      .map((p) => (typeof p === 'string' ? p : `${p.player}:${p.streams?.length ?? 0}`))
      .join(','),
    'note=' + (data.note || data.error || ''),
  );
  return data;
};

const title = { ru: 'Провожающая в последний путь Фрирен', orig: 'Sousou no Frieren' };
await ask('list', { title, episode: 1 });
await ask('AniDUB', { title, episode: 1, dub: 'AniDUB' });
await ask('AniDUB#2', { title, episode: 1, dub: 'AniDUB' });
await ask('DreamCast', { title, episode: 1, dub: 'Dream Cast' });

relay.kill();
