// Generates supabase/seed.sql from the local catalog and character pool.
//
//   node tools/make-supabase-seed.mjs
//
// The catalog index is only used by the daily-game RPC to describe a guess
// (year, shared genres); the site itself reads the static JSON.

import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const quote = (value) => (value === null || value === undefined
  ? 'null'
  : `'${String(value).replace(/'/g, "''")}'`);

const relative = (value) => (typeof value === 'string' && value.startsWith('/media/') ? value.slice(1) : value);

const catalog = JSON.parse(await readFile(join(root, 'public', 'data', 'catalog.json'), 'utf8'));
const characters = JSON.parse(await readFile(join(root, 'server', 'data', 'characters.json'), 'utf8'));

const catalogRows = catalog.items.map((item) => {
  const genres = Array.isArray(item.genres) ? item.genres : [];
  const array = genres.length
    ? `array[${genres.map(quote).join(', ')}]::text[]`
    : `'{}'::text[]`;
  return `  (${quote(item.slug)}, ${quote(item.ru)}, ${quote(item.orig)}, ${quote(item.english)}, ${Number(item.year) || 'null'}, ${array})`;
});

const seen = new Set();
const gameRows = (characters.characters || [])
  .filter((entry) => {
    if (!entry?.image || !entry?.anime?.slug || !entry?.anime?.genres?.length) return false;
    if (seen.has(entry.image)) return false;
    seen.add(entry.image);
    return true;
  })
  .map((entry) => {
    const anime = {
      slug: entry.anime.slug,
      ru: entry.anime.ru,
      orig: entry.anime.orig || '',
      english: entry.anime.english || '',
      year: entry.anime.year ?? null,
      studio: entry.anime.studio || '',
      genres: entry.anime.genres || [],
      type: entry.anime.type || 'tv',
      episodes: entry.anime.episodes ?? 0,
      poster: relative(entry.anime.poster || null),
    };
    return `  (${quote(entry.name)}, ${quote(entry.native)}, ${quote(relative(entry.image))}, ${quote(JSON.stringify(anime))}::jsonb)`;
  });

const sql = `-- AniPes · данные для ежедневной игры
-- Сгенерировано tools/make-supabase-seed.mjs. Запускать после schema.sql.
-- Идемпотентно: индекс каталога обновляется, пул загадок пересобирается.

begin;

insert into public.catalog_index (slug, ru, orig, english, year, genres)
values
${catalogRows.join(',\n')}
on conflict (slug) do update set
  ru = excluded.ru,
  orig = excluded.orig,
  english = excluded.english,
  year = excluded.year,
  genres = excluded.genres;

delete from public.game_pool;
alter sequence public.game_pool_id_seq restart with 1;

insert into public.game_pool (character_name, character_native, image, anime)
values
${gameRows.join(',\n')};

commit;

select 'catalog rows' as what, count(*) from public.catalog_index
union all select 'game pool', count(*) from public.game_pool;
`;

await writeFile(join(root, 'supabase', 'seed.sql'), sql);
console.log(`seed.sql: ${catalogRows.length} catalog rows, ${gameRows.length} game rows, ${(Buffer.byteLength(sql) / 1024).toFixed(0)} KB`);
