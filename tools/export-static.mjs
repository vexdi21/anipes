// Builds the static catalog that GitHub Pages serves.
//
// The Node server is the source of truth while the demo runs locally; this
// script asks it for every payload the site needs and writes them into
// public/data, with absolute /media paths turned into relative ones so the
// same files work from the domain root and from /anipes/ on Pages.
//
//   node server.js          (in another terminal)
//   node tools/export-static.mjs

import { mkdir, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'public', 'data');
const BASE = process.env.ANIPES_API || 'http://127.0.0.1:4173';

const rel = (value) => (typeof value === 'string' && value.startsWith('/media/') ? value.slice(1) : value);

const relCard = (card) => ({
  ...card,
  poster: rel(card.poster),
  backdrop: rel(card.backdrop),
  entry: null,
});

async function getJSON(path) {
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
}

async function pool(items, size, worker) {
  let index = 0;
  const runners = Array.from({ length: size }, async () => {
    while (index < items.length) {
      const i = index++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

const started = Date.now();

const first = await getJSON('/api/titles?limit=48&page=1');
const cards = [...first.items];
for (let page = 2; page <= first.pages; page += 1) {
  const next = await getJSON(`/api/titles?limit=48&page=${page}`);
  cards.push(...next.items);
}
console.log(`cards: ${cards.length} (${first.pages} pages)`);

await rm(OUT, { recursive: true, force: true });
await mkdir(join(OUT, 'titles'), { recursive: true });

const catalog = {
  generatedAt: new Date().toISOString(),
  total: first.total,
  facets: first.facets,
  items: cards.map(relCard),
};
await writeFile(join(OUT, 'catalog.json'), JSON.stringify(catalog));
console.log(`catalog.json: ${(JSON.stringify(catalog).length / 1024).toFixed(0)} KB`);

/* ------------------------------------------------------------------- home */

const home = await getJSON('/api/home');
await writeFile(
  join(OUT, 'home.json'),
  JSON.stringify({
    featured: home.featured.map(relCard),
    sections: {
      continueWatching: [],
      watchingNow: home.sections.watchingNow.map(relCard),
      popularWeek: home.sections.popularWeek.map(relCard),
      newEpisodes: home.sections.newEpisodes.map(relCard),
      upcoming: home.sections.upcoming.map(relCard),
    },
    catalog: home.catalog,
  })
);

/* --------------------------------------------------------------- schedule */

// The calendar is computed in the browser from this index, so the exported
// weeks stay correct as time passes instead of freezing at build time. The
// window is wide enough for the +/- 8 weeks the UI can navigate.
const scheduleItems = [];

/* ---------------------------------------------------------------- details */

let failed = 0;
const slugs = [];
const todayKey = new Date().toISOString().slice(0, 10);
const windowStart = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10);
const windowEnd = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10);
await pool(cards, 6, async (card) => {
  try {
    const data = await getJSON(`/api/titles/${encodeURIComponent(card.slug)}`);
    const scheduled = data.title.status === 'ongoing' || data.title.status === 'announced';
    const payload = {
      title: { ...relCard(data.title), description: data.title.description },
      episodes: data.episodes.map((ep) => {
        const at = ep.aired_at;
        if (scheduled && at && at >= windowStart && at <= windowEnd) {
          scheduleItems.push({ slug: card.slug, episode: ep.number, at });
        }
        return {
          number: ep.number,
          name: ep.name,
          aired_at: ep.aired_at,
          duration: ep.duration,
          sources: ep.sources || {},
          preview: ep.preview || null,
          opening: ep.opening || null,
          ending: ep.ending || null,
          rutube: ep.rutube || null,
          youtube: ep.youtube || null,
          future: Boolean(ep.future),
          watched: false,
        };
      }),
      similar: data.similar.map(relCard),
      comments: data.comments || [],
      entry: null,
    };
    await writeFile(join(OUT, 'titles', `${card.slug}.json`), JSON.stringify(payload));
    slugs.push(card.slug);
  } catch (error) {
    failed += 1;
    console.warn(`skip ${card.slug}: ${error.message}`);
  }
});

scheduleItems.sort((a, b) => a.at.localeCompare(b.at) || a.slug.localeCompare(b.slug) || a.episode - b.episode);
await writeFile(
  join(OUT, 'schedule-index.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), today: todayKey, items: scheduleItems })
);
const scheduleDays = new Set(scheduleItems.map((item) => item.at));
console.log(`schedule-index.json: ${scheduleItems.length} episodes across ${scheduleDays.size} days`);

await writeFile(join(OUT, 'slugs.json'), JSON.stringify(slugs.sort()));

/* ------------------------------------------------------------------ bytes */

let bytes = 0;
const walk = async (dir) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else bytes += (await stat(full)).size;
  }
};
await walk(OUT);

const titleFiles = (await readdir(join(OUT, 'titles'))).length;
console.log(`titles written: ${titleFiles}, failed: ${failed}`);
console.log(`data size: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`elapsed: ${((Date.now() - started) / 1000).toFixed(1)}s`);
