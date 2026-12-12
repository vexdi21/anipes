// Builds the AniPes catalog from Shikimori and keeps AniLibria as an optional
// stream source. Run: node tools/fetch-data.mjs all
// Stages: list, details, mal, build, all.
// Set LIMIT=20 to work on a small slice while developing.
//
// Shikimori is the catalog foundation: ongoing and finished anime, genres,
// years, studios, posters, descriptions and the Shikimori score. MyAnimeList
// pages add the second real rating. AniLibria is matched by Shikimori id only
// so titles that it actually streams keep working in the player.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const CACHE = join(ROOT, 'tools', 'cache');
const SHIKI_CACHE = join(CACHE, 'shiki');
const ANI_CACHE = join(CACHE, 'ani');
const MAL_CACHE = join(CACHE, 'mal');
const SEASON_CACHE = join(CACHE, 'seasons');
const MEDIA = join(ROOT, 'public', 'media');
const POSTERS = join(MEDIA, 'posters');
const BACKDROPS = join(MEDIA, 'backdrops');
const DATA = join(ROOT, 'server', 'data');

const LIMIT = Number(process.env.LIMIT || 0);
const WANT_MAL = process.env.MAL !== '0';
const UA = 'AniPesDemo/2.0 (local demo; https://localhost)';

for (const dir of [CACHE, SHIKI_CACHE, ANI_CACHE, MAL_CACHE, SEASON_CACHE, POSTERS, BACKDROPS]) {
  mkdirSync(dir, { recursive: true });
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJson = (path, fallback = null) => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
};
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));

function curl(url, extra = []) {
  return execFileSync('curl.exe', [
    '-4', '-g', '-L', '-sS', '--compressed', '-m', '60',
    '-H', `User-Agent: ${UA}`,
    ...extra,
    url,
  ], { encoding: 'utf8', maxBuffer: 80 * 1024 * 1024, timeout: 90000 });
}

function curlAsync(url, extra = []) {
  return new Promise((resolve, reject) => {
    execFile('curl.exe', [
      '-4', '-g', '-L', '-sS', '--compressed', '-m', '60',
      '-H', `User-Agent: ${UA}`,
      ...extra,
      url,
    ], { encoding: 'utf8', maxBuffer: 80 * 1024 * 1024, timeout: 90000 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

function requestJson(url, { retries = 4, label = '' } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const text = curl(url);
      if (!text.trim()) throw new Error('empty body');
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      const code = error.status || error.exitCode || '';
      const wait = attempt * 2500;
      console.log(`  retry ${attempt}/${retries} ${label} ${code} ${String(error.message).slice(0, 90)}`);
      sleep(wait);
    }
  }
  throw lastError;
}

let lastShiki = 0;
function shikiJson(url, label) {
  const wait = 700 - (Date.now() - lastShiki);
  if (wait > 0) sleep(wait);
  try {
    return requestJson(url, { label, retries: 5 });
  } finally {
    lastShiki = Date.now();
  }
}

async function pool(items, size, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

const KIND_OK = new Set(['tv', 'movie', 'ova', 'ona', 'special', 'tv_special']);
const SEASONS = ['winter', 'spring', 'summer', 'fall'];
const CURRENT_YEAR = new Date().getFullYear();
const CURRENT_MONTH = new Date().getMonth() + 1;
const currentSeason = CURRENT_MONTH <= 3 ? 'winter' : CURRENT_MONTH <= 6 ? 'spring' : CURRENT_MONTH <= 9 ? 'summer' : 'fall';

/* ------------------------------------------------------------- candidates */

async function fetchSeason(year, season) {
  const path = join(SEASON_CACHE, `${year}-${season}.json`);
  if (existsSync(path)) return readJson(path, []);
  const url = `https://shikimori.io/api/animes?limit=50&page=1&season=${season}_${year}&order=popularity`;
  let data;
  try {
    data = shikiJson(url, `season ${season} ${year}`);
  } catch (error) {
    console.log(`\nSeason ${season} ${year} failed: ${error.message}`);
    data = [];
  }
  if (!Array.isArray(data)) data = [];
  writeJson(path, data);
  return data;
}

async function fetchOngoing() {
  const path = join(CACHE, 'shikimori-ongoing.json');
  if (existsSync(path)) {
    const cached = readJson(path, []);
    console.log(`Shikimori ongoing cached: ${cached.length}`);
    return cached;
  }
  const out = [];
  const seen = new Set();
  for (let page = 1; page <= 12; page += 1) {
    const url = `https://shikimori.io/api/animes?limit=50&page=${page}&status=ongoing&order=popularity`;
    const data = shikiJson(url, `ongoing ${page}`);
    if (!Array.isArray(data) || !data.length) break;
    for (const item of data) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    process.stdout.write(`\rOngoing: ${out.length}   `);
    sleep(120);
  }
  console.log('');
  writeJson(path, out);
  return out;
}

async function fetchPopular(order, pages) {
  const path = join(CACHE, `shikimori-${order}-full.json`);
  if (existsSync(path)) {
    const cached = readJson(path, []);
    console.log(`Shikimori ${order} cached: ${cached.length}`);
    return cached;
  }
  const out = [];
  for (let page = 1; page <= pages; page += 1) {
    const url = `https://shikimori.io/api/animes?limit=50&page=${page}&order=${order}`;
    const data = shikiJson(url, `shikimori ${order} ${page}`);
    if (!Array.isArray(data) || !data.length) break;
    out.push(...data);
    process.stdout.write(`\rShikimori ${order}: ${out.length}   `);
    sleep(150);
  }
  console.log('');
  writeJson(path, out);
  return out;
}

async function fetchGenres() {
  const path = join(CACHE, 'shikimori-genres.json');
  if (existsSync(path)) return readJson(path, []);
  const data = shikiJson('https://shikimori.io/api/genres', 'genres');
  const list = Array.isArray(data) ? data : [];
  writeJson(path, list);
  return list;
}

async function fetchGenreTop(genreId, genreName) {
  const path = join(SEASON_CACHE, `genre-${genreId}.json`);
  if (existsSync(path)) return readJson(path, []);
  const url = `https://shikimori.io/api/animes?limit=50&page=1&genre=${genreId}&order=popularity`;
  let data;
  try {
    data = shikiJson(url, `genre ${genreName}`);
  } catch {
    data = [];
  }
  if (!Array.isArray(data)) data = [];
  writeJson(path, data);
  return data;
}

function byYear(items) {
  const map = new Map();
  for (const item of items) {
    const year = Number(String(item.aired_on || '').slice(0, 4));
    if (!year) continue;
    const list = map.get(year) || [];
    list.push(item);
    map.set(year, list);
  }
  return map;
}

async function selectTitles() {
  const path = join(CACHE, 'selection.json');
  if (existsSync(path) && process.env.RESELECT !== '1') {
    const cached = readJson(path, []);
    console.log(`Selection cached: ${cached.length}`);
    return cached;
  }

  const poolById = new Map();
  const add = (item, via, position = 0) => {
    if (!item?.id) return;
    const prev = poolById.get(item.id);
    if (prev) {
      prev.via.add(via);
      prev.pop = Math.min(prev.pop ?? position, position);
      return;
    }
    poolById.set(item.id, { ...item, via: new Set([via]), pop: position });
  };

  const [genres, ongoing, popular, ranked] = await Promise.all([
    fetchGenres(),
    fetchOngoing(),
    fetchPopular('popularity', 10),
    fetchPopular('ranked', 4),
  ]);

  ongoing.forEach((item) => add(item, 'ongoing'));
  popular.forEach((item, index) => add(item, 'popular', index));
  ranked.forEach((item, index) => add(item, 'ranked', index));

  // Every season since 1963 gives the catalog years and styles that a pure
  // popularity list never reaches. One page per season is enough: the season
  // endpoint is already ordered by popularity.
  const firstYear = 1963;
  const seasonTotal = (CURRENT_YEAR - firstYear + 1) * 4;
  let seasonDone = 0;
  for (let year = firstYear; year <= CURRENT_YEAR; year += 1) {
    for (const season of SEASONS) {
      if (year === CURRENT_YEAR && SEASONS.indexOf(season) > SEASONS.indexOf(currentSeason)) continue;
      const items = await fetchSeason(year, season);
      items.forEach((item, index) => add(item, `season:${year}`, index));
      seasonDone += 1;
      if (seasonDone % 20 === 0) process.stdout.write(`\rSeasons: ${seasonDone}/${seasonTotal}   `);
    }
  }
  console.log('');

  const genreIds = genres
    .filter((genre) => genre.kind === 'genre' && genre.entry_type === 'Anime')
    .filter((genre) => !['Хентай', 'Эротика'].includes(genre.russian))
    .filter((genre) => ['Сёнен', 'Сэйнэн', 'Сёдзё', 'Дзёсей', 'Комедия', 'Романтика', 'Школа',
      'Экшен', 'Приключения', 'Детектив', 'Драма', 'Фэнтези', 'Ужасы', 'Меха', 'Музыка',
      'Повседневность', 'Спорт', 'Триллер', 'Фантастика', 'Психологическое', 'Исторический',
      'Военное', 'Магия', 'Супер сила'].includes(genre.russian));
  for (const genre of genreIds) {
    const items = await fetchGenreTop(genre.id, genre.russian);
    items.forEach((item, index) => add(item, `genre:${genre.russian}`, index));
  }

  const candidates = [...poolById.values()].filter((item) => {
    if (!KIND_OK.has(item.kind)) return false;
    if (item.rating === 'rx') return false;
    if (!item.aired_on) return false;
    if (Number(item.score || 0) < (item.status === 'ongoing' ? 5.6 : 6.0)) return false;
    return true;
  });

  const picked = new Map();
  const pickedIds = new Set();
  const pick = (item) => {
    if (!item || pickedIds.has(item.id)) return;
    pickedIds.add(item.id);
    picked.set(item.id, item);
  };

  // Ongoing shows first: the schedule and the "сейчас в эфире" rows depend on them.
  candidates.filter((item) => item.status === 'ongoing')
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .forEach(pick);

  // Then a balanced slice of every year: a few hits by score, a few by audience
  // size, so the catalog is not 2020s-only and not only 8.9-rated classics.
  const years = byYear(candidates);
  for (const [year, items] of [...years.entries()].sort((a, b) => b[0] - a[0])) {
    if (year > CURRENT_YEAR) continue;
    const byScore = [...items].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
    const byPop = [...items].sort((a, b) => (a.pop ?? 9999) - (b.pop ?? 9999));
    const take = year >= 1990 ? 10 : 6;
    byScore.slice(0, take).forEach(pick);
    byPop.slice(0, Math.max(4, Math.round(take * 0.6))).forEach(pick);
  }

  candidates.filter((item) => item.via.has('popular')).slice(0, 180).forEach(pick);
  candidates.filter((item) => item.via.has('ranked')).slice(0, 120).forEach(pick);
  for (const genre of genreIds) {
    candidates.filter((item) => item.via.has(`genre:${genre.russian}`))
      .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
      .slice(0, 7)
      .forEach(pick);
  }

  const wanted = LIMIT || 1250;
  const list = [...picked.values()]
    .sort((a, b) => {
      const score = Number(b.score || 0) - Number(a.score || 0);
      if (Math.abs(score) > 0.8) return score;
      return (a.pop ?? 9999) - (b.pop ?? 9999);
    })
    .slice(0, wanted)
    .map(({ via, pop, ...item }) => ({ ...item, shikimoriId: item.id }));

  writeJson(path, list);
  console.log(`Selected ${list.length} of ${candidates.length} candidates (${ongoing.length} ongoing)`);
  return list;
}

/* ---------------------------------------------------------------- details */

function aniCatalogMap() {
  const catalog = readJson(join(CACHE, 'anilibria-catalog.json'), []) || [];
  const map = new Map();
  for (const ani of catalog) {
    const id = Number(ani.shikimori?.id || 0);
    if (!id) continue;
    if (ani.is_blocked_by_copyrights || ani.age_rating?.is_adult) continue;
    if (!ani.episodes_total) continue;
    const prev = map.get(id);
    if (!prev || (ani.added_in_users_favorites || 0) > (prev.added_in_users_favorites || 0)) {
      map.set(id, ani);
    }
  }
  return map;
}

function fetchAniDetail(aniId) {
  const path = join(ANI_CACHE, `${aniId}.json`);
  if (existsSync(path)) return readJson(path);
  try {
    const detail = requestJson(`https://anilibria.top/api/v1/anime/releases/${aniId}`, { label: `ani ${aniId}` });
    writeJson(path, detail);
    sleep(120);
    return detail;
  } catch (error) {
    console.log(`\nAniLibria detail failed ${aniId}: ${error.message}`);
    return null;
  }
}

async function fetchDetails() {
  const selection = readJson(join(CACHE, 'selection.json'));
  if (!selection) throw new Error('Run the list stage first');
  const aniMap = aniCatalogMap();
  let done = 0;
  let fresh = 0;

  for (const item of selection) {
    const sid = item.id;
    const shikiPath = join(SHIKI_CACHE, `${sid}.json`);
    if (!existsSync(shikiPath)) {
      try {
        const detail = shikiJson(`https://shikimori.io/api/animes/${sid}`, `shiki ${sid}`);
        writeJson(shikiPath, detail);
        fresh += 1;
      } catch (error) {
        console.log(`\nShikimori detail failed ${sid}: ${error.message}`);
      }
    }
    const ani = aniMap.get(sid);
    if (ani) fetchAniDetail(ani.id);

    done += 1;
    process.stdout.write(`\rDetails: ${done}/${selection.length} (${fresh} new)   `);
  }
  console.log('');
}

/* -------------------------------------------------------------------- MAL */

function parseMal(html) {
  if (!html || /Just a moment|Enable JavaScript/i.test(html)) return null;
  const pick = (re, index = 1) => {
    const m = html.match(re);
    return m ? m[index].trim() : null;
  };
  const score = Number(pick(/itemprop="ratingValue"[^>]*>([\d.]+)</));
  const votes = Number((pick(/scored by[\s\S]{0,200}?([\d,]{3,})\s*(?:users|<)/) || '').replaceAll(',', ''));
  const members = Number((pick(/>Members:<\/span>\s*([\d,]+)/) || '').replaceAll(',', ''));
  const favorites = Number((pick(/>Favorites:<\/span>\s*([\d,]+)/) || '').replaceAll(',', ''));
  const rank = pick(/>Ranked:<\/span>\s*#([\d,]+)/);
  const studio = pick(/>Studios:<\/span>\s*<a[^>]*>([^<]+)</);
  const source = pick(/>Source:<\/span>\s*<a[^>]*>\s*([^<]+?)\s*</);
  const duration = pick(/>Duration:<\/span>\s*([^<]+)</);
  return score ? {
    score,
    votes: votes || null,
    members: members || null,
    favorites: favorites || null,
    rank: rank ? Number(rank.replaceAll(',', '')) : null,
    studio,
    source,
    duration,
  } : null;
}

async function fetchMal() {
  if (!WANT_MAL) return;
  const selection = readJson(join(CACHE, 'selection.json'));
  if (!selection) throw new Error('Run the details stage first');

  const ids = [];
  for (const item of selection) {
    const detail = readJson(join(SHIKI_CACHE, `${item.id}.json`));
    const malId = Number(detail?.myanimelist_id || 0);
    if (malId) ids.push(malId);
  }
  const todo = [...new Set(ids)].filter((id) => !existsSync(join(MAL_CACHE, `${id}.html`)));
  console.log(`MAL: ${todo.length} new of ${ids.length}`);
  let done = 0;
  await pool(todo, 4, async (malId) => {
    const path = join(MAL_CACHE, `${malId}.html`);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const html = await curlAsync(`https://myanimelist.net/anime/${malId}`, ['-H', 'Accept-Language: en-US,en;q=0.9']);
        if (html && !/Just a moment/i.test(html) && html.length > 10000) {
          writeFileSync(path, html);
          break;
        }
        throw new Error('blocked page');
      } catch (error) {
        if (attempt === 3) console.log(`\nMAL failed ${malId}: ${error.message}`);
        else await delay(attempt * 1800);
      }
    }
    done += 1;
    if (done % 25 === 0) process.stdout.write(`\rMAL: ${done}/${todo.length}   `);
    await delay(180);
  });
  console.log('');
}

/* ------------------------------------------------------------------ build */

function cleanText(input) {
  return String(input || '')
    .replace(/\[spoiler[^\]]*\][\s\S]*?\[\/spoiler\]/gi, '')
    .replace(/\[(character|anime|manga|person|ranobe|studio)=[^\]]*\]([\s\S]*?)\[\/\1\]/gi, '$2')
    .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[img[^\]]*\][\s\S]*?\[\/img\]/gi, '')
    .replace(/\[video[^\]]*\][\s\S]*?\[\/video\]/gi, '')
    .replace(/\[\/?[a-z][^\]]*\]/gi, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function slugify(value) {
  const map = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
    й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
    у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
    э: 'e', ю: 'yu', я: 'ya',
  };
  return String(value || '').toLowerCase()
    .split('').map((c) => map[c] ?? c).join('')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72);
}

function seasonFromDate(date) {
  const month = Number(String(date || '').slice(5, 7));
  if (month >= 1 && month <= 3) return 'winter';
  if (month >= 4 && month <= 6) return 'spring';
  if (month >= 7 && month <= 9) return 'summer';
  if (month >= 10) return 'fall';
  return '';
}

const AGE_LABELS = {
  g: '0+', pg: '6+', pg_13: '13+', r: '16+', r_plus: '17+', rx: '18+',
};
const KIND_MAP = {
  tv: 'tv', movie: 'movie', ova: 'ova', ona: 'ona',
  special: 'special', tv_special: 'special',
};

const DAY = 86400000;
const dateKey = (date) => new Date(date).toISOString().slice(0, 10);
const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY);

function episodeRows({ shiki, ani, total, duration, status, today }) {
  const aniEps = new Map();
  for (const ep of ani?.episodes || []) {
    if (ep?.ordinal) aniEps.set(Number(ep.ordinal), ep);
  }

  const airedOn = shiki.aired_on || shiki.released_on || `${CURRENT_YEAR}-01-01`;
  const nextAt = shiki.next_episode_at ? new Date(shiki.next_episode_at) : null;
  const airedCount = Number(shiki.episodes_aired || 0);
  let anchorNumber = 1;
  let anchorDate = new Date(`${airedOn}T12:00:00Z`);
  if (status === 'ongoing' && nextAt && !Number.isNaN(nextAt.valueOf())) {
    anchorNumber = Math.max(airedCount, 0) + 1;
    anchorDate = nextAt;
  } else if (shiki.released_on && total > 0) {
    anchorNumber = total;
    anchorDate = new Date(`${shiki.released_on}T12:00:00Z`);
  }

  const rows = [];
  const tomorrow = new Date(Date.now() + DAY);
  for (let number = 1; number <= total; number += 1) {
    const fromAni = aniEps.get(number);
    let airedAt;
    if (fromAni?.published_at) {
      airedAt = String(fromAni.published_at).slice(0, 10);
    } else {
      const date = addDays(anchorDate, (number - anchorNumber) * 7);
      airedAt = Number.isNaN(date.valueOf()) ? airedOn : dateKey(date);
    }
    const future = status === 'ongoing'
      ? new Date(`${airedAt}T12:00:00Z`) > tomorrow
      : false;
    const sources = fromAni ? {
      480: fromAni.hls_480 || null,
      720: fromAni.hls_720 || null,
      1080: fromAni.hls_1080 || null,
    } : {};
    const hasSources = Boolean(sources[480] || sources[720] || sources[1080]);
    const opening = fromAni?.opening?.start && fromAni?.opening?.stop
      ? { start: fromAni.opening.start, stop: fromAni.opening.stop }
      : null;
    const ending = fromAni?.ending?.start && fromAni?.ending?.stop
      ? { start: fromAni.ending.start, stop: fromAni.ending.stop }
      : null;

    rows.push({
      number,
      name: fromAni?.name || `Серия ${number}`,
      airedAt,
      duration: Math.max(1, Math.round((fromAni?.duration || duration * 60) / 60)),
      data: {
        sources: hasSources ? sources : {},
        preview: fromAni?.preview?.optimized?.preview
          ? `https://anilibria.top${fromAni.preview.optimized.preview}`
          : fromAni?.preview?.preview
            ? `https://anilibria.top${fromAni.preview.preview}`
            : null,
        opening,
        ending,
        rutube: fromAni?.rutube_id || null,
        youtube: fromAni?.youtube_id || null,
        future,
      },
    });
  }
  return rows;
}

function pickDubbings(_shiki, ani) {
  // Dubbing names are resolved by the player per episode. The catalog only
  // records that AniLibria is available, so Shikimori voice teams never leak
  // into the player UI.
  return ani ? [{ name: 'AniLibria', available: true, source: 'anilibria' }] : [];
}

async function download(url, path) {
  try {
    await curlAsync(url, ['-o', path]);
    return existsSync(path) && statSync(path).size > 2000;
  } catch {
    return false;
  }
}

function existingPoster(sid) {
  for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
    const path = join(POSTERS, `${sid}.${ext}`);
    if (existsSync(path) && statSync(path).size > 2000) return `/media/posters/${sid}.${ext}`;
  }
  return null;
}

async function buildCatalog() {
  const selection = readJson(join(CACHE, 'selection.json'));
  if (!selection) throw new Error('Run list and details stages first');

  const aniMap = aniCatalogMap();
  const records = [];
  const usedSlugs = new Set();
  const today = dateKey(new Date());

  for (const item of selection) {
    const shiki = readJson(join(SHIKI_CACHE, `${item.id}.json`));
    if (!shiki) continue;
    const ani = aniMap.get(item.id) ? readJson(join(ANI_CACHE, `${aniMap.get(item.id).id}.json`)) : null;

    const malId = shiki.myanimelist_id || null;
    const malHtml = malId && existsSync(join(MAL_CACHE, `${malId}.html`))
      ? readFileSync(join(MAL_CACHE, `${malId}.html`), 'utf8')
      : '';
    const mal = parseMal(malHtml) || (ani?.mal ? {
      score: Number(ani.mal.rating),
      votes: Number(ani.mal.votes),
      rank: null,
      members: null,
      favorites: null,
      source: null,
      studio: null,
    } : null);

    const status = shiki.status === 'released' ? 'completed'
      : shiki.status === 'ongoing' ? 'ongoing' : 'announced';
    if (status === 'announced') continue;

    const duration = Number(shiki.duration || ani?.average_duration_of_episode || 24);
    let total = Math.max(
      1,
      Number(shiki.episodes || 0),
      Number(shiki.episodes_aired || 0),
      Number(ani?.episodes_total || 0),
      ani?.episodes?.length || 0
    );
    if (status === 'ongoing' && shiki.next_episode_at) {
      total = Math.max(total, Number(shiki.episodes_aired || 0) + 1, Number(shiki.episodes || 0));
    }
    const episodes = episodeRows({ shiki, ani, total, duration, status, today });
    if (!episodes.length) continue;

    const baseSlug = slugify(shiki.name || ani?.alias || `anime-${shiki.id}`);
    let slug = baseSlug || `anime-${shiki.id}`;
    let n = 2;
    while (usedSlugs.has(slug)) slug = `${baseSlug}-${n++}`;
    usedSlugs.add(slug);

    const aired = episodes.filter((ep) => !ep.data.future);
    const year = Number(String(shiki.aired_on || '').slice(0, 4)) || ani?.year || 0;
    const studios = (shiki.studios || []).map((s) => s.name).filter(Boolean);
    const genres = [...new Set((shiki.genres || []).map((g) => g.russian || g.name).filter(Boolean))];
    const votes = (shiki.rates_scores_stats || []).reduce((sum, r) => sum + Number(r.value || 0), 0);
    const favoured = Number(shiki.favoured || 0) || Number(ani?.added_in_users_favorites || 0);
    const trailer = (shiki.videos || []).find((v) => v.player_url && /youtube/i.test(v.hosting || v.player_url));
    const hasStreams = episodes.some((ep) => Object.values(ep.data.sources).some(Boolean));

    const record = {
      slug,
      shikimoriId: shiki.id,
      anilibriaId: ani?.id || null,
      ru: shiki.russian || ani?.name?.main || shiki.name,
      orig: shiki.name || ani?.name?.english || '',
      ja: shiki.japanese || ani?.name?.original || '',
      english: shiki.english || ani?.name?.english || '',
      year,
      season: seasonFromDate(shiki.aired_on) || ani?.season?.value || '',
      type: KIND_MAP[shiki.kind] || 'tv',
      status,
      episodes: total,
      airedEpisodes: Math.max(aired.length, Number(shiki.episodes_aired || 0)),
      duration,
      score: Number(shiki.score || 0),
      ratings: {
        shikimori: {
          score: Number(shiki.score || 0),
          votes: votes || null,
          url: `https://shikimori.io/animes/${shiki.id}`,
        },
        mal: mal ? {
          score: Number(mal.score || 0),
          votes: Number(mal.votes || 0) || null,
          rank: mal.rank || null,
          members: mal.members || null,
          favorites: mal.favorites || null,
          source: mal.source || null,
          studio: mal.studio || null,
          url: malId ? `https://myanimelist.net/anime/${malId}` : null,
        } : null,
        local: ani?.rating?.average ? {
          score: Number(ani.rating.average),
          votes: Number(ani.rating.votes || 0),
        } : null,
      },
      genres,
      studio: studios.join(', ') || mal?.studio || ani?.team?.name || 'Не указана',
      description: cleanText(shiki.description || ani?.description),
      ageRating: AGE_LABELS[shiki.rating] || ani?.age_rating?.label || '',
      license: shiki.license_name_ru || null,
      popularity: Math.round(
        Math.log10(Math.max(10, favoured)) * 100
        + Math.log10(Math.max(10, votes || mal?.votes || 0)) * 50
        + Number(shiki.score || 0) * 10
      ),
      airedOn: shiki.aired_on || null,
      releasedOn: shiki.released_on || null,
      nextEpisodeAt: shiki.next_episode_at || null,
      dubbings: pickDubbings(shiki, ani),
      fandubbers: shiki.fandubbers || [],
      fansubbers: shiki.fansubbers || [],
      players: [
        ...(hasStreams ? [{ id: 'anilibria', label: 'AniLibria', kind: 'hls', available: true }] : []),
        ...(trailer ? [{ id: 'trailer', label: 'Трейлер', kind: 'youtube', available: true }] : []),
      ],
      trailer: trailer ? {
        name: trailer.name || 'Трейлер',
        url: trailer.player_url || trailer.url || null,
        youtubeId: (trailer.player_url || trailer.url || '').match(/(?:v=|youtu\.be\/|embed\/)([\w-]{6,})/)?.[1] || null,
      } : null,
      external: {
        shikimori: `https://shikimori.io/animes/${shiki.id}`,
        mal: malId ? `https://myanimelist.net/anime/${malId}` : null,
        anilibria: ani ? `https://anilibria.top/anime/releases/release/${ani.id}` : null,
      },
      poster: null,
      backdrop: null,
      featured: false,
      episodesData: episodes,
    };

    records.push(record);
    process.stdout.write(`\rBuilt ${records.length}/${selection.length}   `);
  }
  console.log('');

  records.sort((a, b) => b.popularity - a.popularity);

  // Posters are local: the catalog must render even when Shikimori is slow.
  const missing = records.filter((record) => !existingPoster(record.shikimoriId));
  let posterDone = 0;
  await pool(missing, 4, async (record) => {
    const shiki = readJson(join(SHIKI_CACHE, `${record.shikimoriId}.json`));
    const image = shiki?.image?.preview || shiki?.image?.original;
    if (!image) return;
    const url = image.startsWith('http') ? image : `https://shikimori.io${image}`;
    const path = join(POSTERS, `${record.shikimoriId}.jpg`);
    await download(url, path);
    posterDone += 1;
    if (posterDone % 20 === 0) process.stdout.write(`\rPosters: ${posterDone}/${missing.length}   `);
  });
  console.log('');

  for (const record of records) {
    record.poster = existingPoster(record.shikimoriId);
  }

  // Featured titles get a real 16:9 backdrop from Shikimori screenshots. Scan
  // a little deeper than six so the hero always has five real slides, even if
  // one of the top titles has no screenshot.
  const featured = [];
  for (const record of records.slice(0, 40)) {
    if (featured.length >= 6) break;
    const shiki = readJson(join(SHIKI_CACHE, `${record.shikimoriId}.json`));
    const shot = shiki?.screenshots?.[0]?.original || shiki?.screenshots?.[0]?.preview;
    if (!shot) continue;
    const dest = join(BACKDROPS, `${record.shikimoriId}.jpg`);
    if (!existsSync(dest) || statSync(dest).size < 20000) {
      const source = shot.startsWith('http') ? shot : `https://shikimori.io${shot}`;
      await download(source, dest);
    }
    if (existsSync(dest) && statSync(dest).size > 20000) {
      record.backdrop = `/media/backdrops/${record.shikimoriId}.jpg`;
      featured.push(record);
    }
  }

  const featuredSlugs = new Set(featured.slice(0, 6).map((r) => r.slug));
  for (const record of records) record.featured = featuredSlugs.has(record.slug);

  writeJson(join(DATA, 'catalog.json'), records);
  const size = statSync(join(DATA, 'catalog.json')).size;
  console.log(`Catalog: ${records.length} titles, ${(size / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Episodes: ${records.reduce((sum, r) => sum + r.episodesData.length, 0)}`);
  console.log(`Featured: ${records.filter((r) => r.featured).length}`);
  console.log(`With AniLibria streams: ${records.filter((r) => r.players.some((p) => p.id === 'anilibria')).length}`);
}

const stage = process.argv[2] || 'all';
try {
  if (stage === 'list' || stage === 'all') await selectTitles();
  if (stage === 'details' || stage === 'all') await fetchDetails();
  if (stage === 'mal' || stage === 'all') await fetchMal();
  if (stage === 'build' || stage === 'all') await buildCatalog();
  console.log('Done');
} catch (error) {
  console.error('FETCH FAILED:', error);
  process.exit(1);
}
