import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const CHARS = 'public/media/characters';
const OUT = 'server/data/characters.json';
mkdirSync(CHARS, { recursive: true });

const catalog = JSON.parse(readFileSync('server/data/catalog.json', 'utf8'));
const list = Array.isArray(catalog) ? catalog : catalog.titles;

const malIdOf = (t) => {
  const m = (t.ratings?.mal?.url || '').match(/\/anime\/(\d+)/);
  return m ? Number(m[1]) : null;
};

const pool = list
  .filter((t) => (t.popularity || 0) >= 470)
  .filter((t) => t.year >= 1990)
  .filter((t) => malIdOf(t))
  .sort((a, b) => (b.popularity || 0) - (a.popularity || 0));

console.log('candidate titles', pool.length);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function anilist(query, variables) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429) {
      console.log('429 wait');
      await sleep(25000);
      continue;
    }
    const json = await res.json();
    if (json.errors?.length) throw new Error(json.errors[0].message);
    return json.data;
  }
  throw new Error('rate limited');
}

const byMal = new Map();
for (let i = 0; i < pool.length; i += 15) {
  const batch = pool.slice(i, i + 15);
  const ids = batch.map(malIdOf);
  try {
    const data = await anilist(
      `query($ids:[Int]){Page(perPage:50){media(idMal_in:$ids,type:ANIME){idMal characters(sort:[ROLE,RELEVANCE],perPage:8){edges{role node{id name{full native} image{large}}}}}}}`,
      { ids },
    );
    for (const media of data.Page.media) {
      if (!media.idMal) continue;
      const edges = media.characters?.edges || [];
      const mains = edges.filter((e) => e.role === 'MAIN' && e.node?.image?.large);
      const chosen = mains.length ? mains.slice(0, 2) : edges.filter((e) => e.node?.image?.large).slice(0, 1);
      if (chosen.length) byMal.set(media.idMal, chosen.map((e) => e.node));
    }
  } catch (error) {
    console.log('batch failed', i, error.message);
  }
  await sleep(2500);
}

console.log('titles with characters', byMal.size);

const records = [];
let downloaded = 0;
let skipped = 0;

for (const title of pool) {
  const chars = byMal.get(malIdOf(title));
  if (!chars?.length) continue;
  for (const node of chars) {
    const url = node.image.large;
    const ext = url.split('.').pop().split('?')[0].toLowerCase();
    const file = `${node.id}.${ext}`;
    const dest = join(CHARS, file);
    if (!existsSync(dest)) {
      let ok = false;
      for (let attempt = 0; attempt < 4 && !ok; attempt++) {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 3000) throw new Error('too small');
          writeFileSync(dest, buf);
          downloaded++;
          ok = true;
        } catch (error) {
          if (attempt === 3) console.log('download failed', node.id, error.message);
          await sleep(600 * (attempt + 1));
        }
      }
      await sleep(120);
    } else {
      skipped++;
    }
    if (!existsSync(dest)) continue;
    records.push({
      id: node.id,
      name: node.name.full,
      native: node.name.native || null,
      image: `/media/characters/${file}`,
      anime: {
        slug: title.slug,
        ru: title.ru,
        orig: title.orig,
        english: title.english?.[0] || null,
        year: title.year,
        studio: title.studio,
        genres: title.genres,
        type: title.type,
        episodes: title.episodes,
        poster: title.poster,
      },
    });
  }
}

const byAnime = new Map();
for (const r of records) {
  if (!byAnime.has(r.anime.slug)) byAnime.set(r.anime.slug, []);
  byAnime.get(r.anime.slug).push(r);
}
const uniqueAnime = [...byAnime.values()].filter((group) => group.length >= 1);
const final = [];
for (const group of uniqueAnime) {
  group.sort((a, b) => a.id - b.id);
  final.push(group[0]);
  if (group[1]) final.push(group[1]);
}

final.sort((a, b) => (b.anime.year || 0) - (a.anime.year || 0) || a.id - b.id);
writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), characters: final }, null, 0));
console.log(`saved ${final.length} characters across ${byAnime.size} titles (downloaded ${downloaded}, cached ${skipped})`);
console.log('hash', createHash('md5').update(JSON.stringify(final)).digest('hex'));
