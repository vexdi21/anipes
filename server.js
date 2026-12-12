import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { db } from './server/db.js';
import { seed, hashPassword } from './server/seed.js';
import { listDubs, resolveDub, proxyPlayable, proxySegment, ensureSidecar, sidecarStatus, stopSidecar, streamStats } from './server/streams.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT || 4173);

if (db.prepare('SELECT COUNT(*) AS n FROM titles').get().n === 0) {
  seed({ silent: true });
}

/* ------------------------------------------------------------------ utils */

const DAY = 86400000;
const dateKey = (d = new Date()) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const todayKey = () => dateKey(new Date());
const parseDate = (key) => new Date(`${key}T12:00:00`);
const addDaysKey = (key, n) => dateKey(new Date(parseDate(key).getTime() + n * DAY));
const STATUSES = ['watching', 'planned', 'completed', 'on_hold', 'dropped'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function fail(res, status, message) {
  send(res, status, { error: message });
}

async function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 120000) {
        reject(Object.assign(new Error('Слишком большой запрос'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolveBody({});
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Некорректный JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function currentUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  const row = db
    .prepare('SELECT u.id, u.email, u.nickname, u.avatar_hue, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?')
    .get(token);
  return row ? { ...row, token } : null;
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    avatarHue: user.avatar_hue ?? user.avatarHue,
    createdAt: user.created_at ?? user.createdAt,
  };
}

const allTitles = () =>
  db.prepare('SELECT id, slug, data FROM titles ORDER BY id').all().map((row) => ({
    id: row.id,
    ...JSON.parse(row.data),
  }));

const titleBySlug = (slug) => {
  const row = db.prepare('SELECT id, slug, data FROM titles WHERE slug = ?').get(slug);
  return row ? { id: row.id, ...JSON.parse(row.data) } : null;
};

// Typed guesses arrive without a slug, so exact names are matched against the
// catalog in every language the title carries.
const titleByText = (text) => {
  const key = normalizeGuess(text);
  if (key.length < 2) return null;
  return allTitles().find((title) =>
    [title.ru, title.orig, title.english].filter(Boolean).some((name) => normalizeGuess(name) === key)
  ) || null;
};

const episodesFor = (titleId) =>
  db.prepare('SELECT number, name, aired_at, duration, data FROM episodes WHERE title_id = ? ORDER BY number')
    .all(titleId)
    .map((row) => {
      let extra = {};
      try { extra = JSON.parse(row.data || '{}'); } catch { extra = {}; }
      return { ...row, data: extra };
    });

const today = () => todayKey();

function latestAired(title, episodes) {
  const t = today();
  const aired = episodes.filter((e) => e.aired_at <= t);
  return aired.length ? aired[aired.length - 1] : null;
}

function nextEpisode(title, episodes) {
  const t = today();
  return episodes.find((e) => e.aired_at > t) || null;
}

function summary(title, episodes) {
  const last = latestAired(title, episodes);
  const next = nextEpisode(title, episodes);
  const ratings = title.ratings || null;
  const description = String(title.description || '').replace(/\s+/g, ' ').trim();
  return {
    slug: title.slug,
    ru: title.ru,
    orig: title.orig,
    ja: title.ja,
    year: title.year,
    season: title.season,
    type: title.type,
    status: title.status,
    episodes: title.episodes,
    airedEpisodes: title.airedEpisodes ?? title.episodes,
    duration: title.duration,
    score: ratings?.shikimori?.score ?? title.score,
    ratings,
    poster: title.poster || null,
    backdrop: title.backdrop || null,
    ageRating: title.ageRating || '',
    description: description.length > 320 ? `${description.slice(0, 317).replace(/\s+\S*$/, '')}…` : description,
    genres: title.genres,
    studio: title.studio,
    popularity: title.popularity,
    featured: Boolean(title.featured),
    nextEpisodeAt: title.nextEpisodeAt || null,
    external: title.external || null,
    art: title.art,
    latestEpisode: last ? { number: last.number, at: last.aired_at } : null,
    nextEpisode: next ? { number: next.number, at: next.aired_at } : null,
  };
}

function entriesByUser(userId) {
  if (!userId) return new Map();
  const rows = db.prepare('SELECT * FROM lists WHERE user_id = ?').all(userId);
  return new Map(rows.map((r) => [r.title_id, r]));
}

function entryPayload(row, title) {
  if (!row) return null;
  return {
    status: row.status,
    score: row.score,
    progress: row.progress,
    updatedAt: row.updated_at,
    episodes: title.episodes,
  };
}

/* ------------------------------------------------------------------ routes */

const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const regex = new RegExp(
    '^' +
      pattern.replace(/:([a-zA-Z]+)/g, (_, key) => {
        keys.push(key);
        return '([^/]+)';
      }) +
      '$'
  );
  routes.push({ method, regex, keys, handler });
};

function matchRoute(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (!m) continue;
    const params = {};
    r.keys.forEach((key, i) => { params[key] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

route('GET', '/api/health', async (req, res) => send(res, 200, { ok: true }));

route('GET', '/api/streams/status', async (req, res) => {
  let status = await sidecarStatus({ force: true });
  if (!status.running) status = await ensureSidecar();
  send(res, 200, {
    ok: Boolean(status.running && status.ok),
    running: Boolean(status.running),
    library: status.library || null,
    version: status.version || null,
    error: status.error || null,
    cache: streamStats(),
  });
});

route('GET', '/api/titles/:slug/streams', async (req, res, { url, params }) => {
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const episode = Math.max(1, Number(url.searchParams.get('episode') || 1));
  const dub = (url.searchParams.get('dub') || '').trim();

  if (!dub) {
    let data;
    try {
      data = await listDubs(title, episode);
    } catch (error) {
      return send(res, 200, { ok: false, available: false, error: error.message, dubs: [] });
    }
    return send(res, 200, {
      ok: Boolean(data.ok),
      available: Boolean(data.ok && data.found),
      episode,
      match: data.match || null,
      dubs: data.dubs || [],
      providers: data.providers || [],
      note: data.note || data.error || null,
      credit: 'Потоки ищутся через anime-dl-core на AnimeGO и отдаются плеерами AniBoom, Kodik и CVH.',
    });
  }

  let data;
  try {
    data = await resolveDub(title, episode, dub);
  } catch (error) {
    return send(res, 200, { ok: false, available: false, episode, dub, error: error.message, providers: [] });
  }
  send(res, 200, {
    ok: Boolean(data.ok),
    available: Boolean(data.ok && data.found && data.providers?.length),
    episode,
    dub,
    match: data.match || null,
    providers: data.providers || [],
    note: data.note || data.error || null,
    credit: 'Поток разрешён через anime-dl-core и проксируется локально, чтобы плеер получил нужный Referer.',
  });
});

route('GET', '/api/play/:id', async (req, res, { params }) => proxyPlayable(req, res, params.id));

route('GET', '/api/play/:id/seg', async (req, res, { url, params }) => proxySegment(req, res, params.id, url.searchParams.get('u')));

route('GET', '/api/home', async (req, res, { url }) => {
  const user = currentUser(req);
  const list = allTitles();
  const eps = new Map(list.map((t) => [t.id, episodesFor(t.id)]));
  const entries = entriesByUser(user?.id);
  const cards = list.map((t) => ({
    ...summary(t, eps.get(t.id)),
    entry: entryPayload(entries.get(t.id), t),
  }));

  const featured = cards.filter((c) => c.featured).sort((a, b) => b.popularity - a.popularity).slice(0, 5);
  if (featured.length < 3) {
    const extra = [...cards]
      .sort((a, b) => b.popularity - a.popularity)
      .filter((c) => !featured.some((f) => f.slug === c.slug))
      .slice(0, 5 - featured.length);
    featured.push(...extra);
  }
  const popular = [...cards].sort((a, b) => b.popularity - a.popularity).slice(0, 10);
  const watching = [...cards]
    .filter((c) => c.status !== 'announced')
    .sort((a, b) => b.popularity + (b.latestEpisode ? 6 : 0) - (a.popularity + (a.latestEpisode ? 6 : 0)))
    .slice(0, 10);

  const newEpisodes = cards
    .filter((c) => c.latestEpisode)
    .map((c) => ({ ...c, daysAgo: Math.round((parseDate(today()) - parseDate(c.latestEpisode.at)) / DAY) }))
    .filter((c) => c.daysAgo >= 0 && c.daysAgo <= 10)
    .sort((a, b) => (a.latestEpisode.at < b.latestEpisode.at ? 1 : -1))
    .slice(0, 8);

  const upcoming = cards
    .filter((c) => c.nextEpisode)
    .sort((a, b) => (a.nextEpisode?.at || '').localeCompare(b.nextEpisode?.at || ''))
    .slice(0, 6);

  const continueWatching = user
    ? [...entries.values()]
        .filter((e) => e.progress > 0 && e.status !== 'completed')
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
        .slice(0, 6)
        .map((e) => {
          const t = list.find((x) => x.id === e.title_id);
          return { ...summary(t, eps.get(t.id)), entry: entryPayload(e, t) };
        })
    : [];

  send(res, 200, {
    featured,
    sections: {
      continueWatching,
      watchingNow: watching,
      popularWeek: popular,
      newEpisodes,
      upcoming,
    },
    catalog: {
      total: cards.length,
      ongoing: cards.filter((c) => c.status === 'ongoing').length,
      genres: [...new Set(cards.flatMap((c) => c.genres))].length,
    },
    user: user ? publicUser(user) : null,
  });
});

route('GET', '/api/titles', async (req, res, { url }) => {
  const q = url.searchParams;
  const query = (q.get('q') || '').trim().toLowerCase();
  const genres = (q.get('genres') || '').split(',').filter(Boolean);
  const years = (q.get('year') || '').split(',').filter(Boolean).map(Number);
  const season = q.get('season') || '';
  const status = q.get('status') || '';
  const type = q.get('type') || '';
  const studio = q.get('studio') || '';
  const minScore = Number(q.get('minScore') || 0);
  const sort = q.get('sort') || 'popularity';
  const page = Math.max(1, Number(q.get('page') || 1));
  const limit = Math.min(48, Math.max(1, Number(q.get('limit') || 24)));

  const list = allTitles();
  const eps = new Map(list.map((t) => [t.id, episodesFor(t.id)]));
  const entries = entriesByUser(currentUser(req)?.id);
  const facets = {
    genres: [...new Set(list.flatMap((t) => t.genres))].sort((a, b) => a.localeCompare(b, 'ru')),
    years: [...new Set(list.map((t) => t.year))].sort((a, b) => b - a),
    studios: [...new Set(list.map((t) => t.studio))].sort((a, b) => a.localeCompare(b, 'ru')),
  };

  let items = list.filter((t) => {
    if (query) {
      const haystack = `${t.ru} ${t.orig} ${t.ja} ${t.studio}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    if (genres.length && !genres.every((g) => t.genres.includes(g))) return false;
    if (years.length && !years.includes(t.year)) return false;
    if (season && t.season !== season) return false;
    if (status && t.status !== status) return false;
    if (type && t.type !== type) return false;
    if (studio && t.studio !== studio) return false;
    if (minScore && (t.ratings?.shikimori?.score ?? t.score ?? 0) < minScore) return false;
    return true;
  });

  const sorters = {
    rating: (a, b) => (b.ratings?.shikimori?.score || b.score || 0) - (a.ratings?.shikimori?.score || a.score || 0),
    shikimori: (a, b) => (b.ratings?.shikimori?.score || 0) - (a.ratings?.shikimori?.score || 0),
    mal: (a, b) => (b.ratings?.mal?.score || 0) - (a.ratings?.mal?.score || 0),
    local: (a, b) => (b.ratings?.local?.score || 0) - (a.ratings?.local?.score || 0),
    date: (a, b) => b.year - a.year || (b.airedOn || '').localeCompare(a.airedOn || ''),
    alpha: (a, b) => a.ru.localeCompare(b.ru, 'ru'),
    popularity: (a, b) => b.popularity - a.popularity,
  };
  items.sort(sorters[sort] || sorters.popularity);

  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const slice = items.slice((page - 1) * limit, page * limit).map((t) => ({
    ...summary(t, eps.get(t.id)),
    entry: entryPayload(entries.get(t.id), t),
  }));

  send(res, 200, {
    items: slice,
    total,
    page,
    pages,
    hasMore: page < pages,
    facets,
  });
});

route('GET', '/api/search', async (req, res, { url }) => {
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  if (q.length < 2) return send(res, 200, { items: [] });
  const list = allTitles();
  const items = list
    .filter((t) => `${t.ru} ${t.orig} ${t.ja}`.toLowerCase().includes(q))
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, 7)
    .map((t) => summary(t, episodesFor(t.id)));
  send(res, 200, { items });
});

route('GET', '/api/titles/:slug', async (req, res, { params }) => {
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const user = currentUser(req);
  const episodes = episodesFor(title.id);
  const all = allTitles();
  const similar = all
    .filter((t) => t.slug !== title.slug)
    .map((t) => ({ t, shared: t.genres.filter((g) => title.genres.includes(g)).length }))
    .filter((x) => x.shared > 0)
    .sort((a, b) => b.shared - a.shared || b.t.popularity - a.t.popularity)
    .slice(0, 6)
    .map(({ t }) => summary(t, episodesFor(t.id)));

  const comments = db
    .prepare(
      `SELECT c.id, c.text, c.created_at, u.nickname, u.avatar_hue
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.title_id = ? ORDER BY c.created_at DESC`
    )
    .all(title.id)
    .map((c) => ({
      id: c.id,
      text: c.text,
      createdAt: c.created_at,
      author: { nickname: c.nickname, avatarHue: c.avatar_hue },
    }));

  const entry = user
    ? db.prepare('SELECT * FROM lists WHERE user_id = ? AND title_id = ?').get(user.id, title.id)
    : null;

  const watched = user
    ? new Set(db.prepare('SELECT episode FROM history WHERE user_id = ? AND title_id = ?').all(user.id, title.id).map((r) => r.episode))
    : new Set();

  send(res, 200, {
    title: {
      id: title.id,
      ...summary(title, episodes),
      description: title.description,
      startedOn: title.startedOn || title.airedOn,
      airedOn: title.airedOn || null,
      releasedOn: title.releasedOn || null,
      license: title.license || null,
      trailer: title.trailer || null,
    },
    episodes: episodes.map((e) => ({
      ...e,
      sources: e.data?.sources || {},
      preview: e.data?.preview || null,
      opening: e.data?.opening || null,
      ending: e.data?.ending || null,
      rutube: e.data?.rutube || null,
      youtube: e.data?.youtube || null,
      watched: watched.has(e.number),
      future: e.aired_at > today(),
    })),
    similar,
    comments,
    entry: entryPayload(entry, title),
    user: user ? publicUser(user) : null,
  });
});

route('GET', '/api/titles/:slug/comments', async (req, res, { params }) => {
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const comments = db
    .prepare(
      `SELECT c.id, c.text, c.created_at, u.nickname, u.avatar_hue
       FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.title_id = ? ORDER BY c.created_at DESC`
    )
    .all(title.id);
  send(res, 200, {
    items: comments.map((c) => ({
      id: c.id,
      text: c.text,
      createdAt: c.created_at,
      author: { nickname: c.nickname, avatarHue: c.avatar_hue },
    })),
  });
});

const lastComment = new Map();
route('POST', '/api/titles/:slug/comments', async (req, res, { params }) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Войдите, чтобы оставить комментарий');
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const body = await readBody(req);
  const text = String(body.text || '').trim();
  if (text.length < 2) return fail(res, 400, 'Комментарий слишком короткий');
  if (text.length > 1200) return fail(res, 400, 'Комментарий длиннее 1200 символов');
  if (Date.now() - (lastComment.get(user.id) || 0) < 15000) {
    return fail(res, 429, 'Подождите немного перед следующим комментарием');
  }
  lastComment.set(user.id, Date.now());
  const info = db
    .prepare('INSERT INTO comments (title_id, user_id, text, created_at) VALUES (?, ?, ?, ?)')
    .run(title.id, user.id, text, new Date().toISOString());
  send(res, 201, {
    comment: {
      id: Number(info.lastInsertRowid),
      text,
      createdAt: new Date().toISOString(),
      author: { nickname: user.nickname, avatarHue: user.avatar_hue },
    },
  });
});

route('GET', '/api/schedule', async (req, res, { url }) => {
  const offset = Math.max(-8, Math.min(8, Number(url.searchParams.get('offset') || 0)));
  const now = new Date();
  const monday = new Date(now);
  monday.setHours(12, 0, 0, 0);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
  const startKey = dateKey(monday);
  const labels = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
  const short = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const list = allTitles();
  const byId = new Map(list.map((t) => [t.id, t]));
  const days = labels.map((label, index) => ({
    label,
    short: short[index],
    date: addDaysKey(startKey, index),
    items: [],
  }));

  const rows = db
    .prepare(
      `SELECT e.title_id, e.number, e.aired_at, e.duration
       FROM episodes e
       WHERE e.aired_at >= ? AND e.aired_at <= ?
       ORDER BY e.aired_at, e.number`
    )
    .all(addDaysKey(startKey, -1), addDaysKey(startKey, 7));

  for (const row of rows) {
    const title = byId.get(row.title_id);
    if (!title || (title.status !== 'ongoing' && title.status !== 'announced')) continue;
    const dayIndex = Math.round((parseDate(row.aired_at) - parseDate(startKey)) / DAY);
    if (dayIndex < 0 || dayIndex > 6) continue;
    days[dayIndex].items.push({
      slug: title.slug,
      ru: title.ru,
      poster: title.poster || null,
      art: title.art,
      episode: row.number,
      episodes: title.episodes,
      at: row.aired_at,
      future: row.aired_at > today(),
      type: title.type,
      score: title.ratings?.shikimori?.score ?? title.score,
    });
  }

  send(res, 200, {
    offset,
    start: startKey,
    end: addDaysKey(startKey, 6),
    isCurrent: offset === 0,
    days,
  });
});

/* ------------------------------------------------------------------- game */

const GAME_ATTEMPTS = 6;
const GAME_START = '2026-01-01';

let GAME_POOL = [];
try {
  const rawCharacters = JSON.parse(readFileSync(join(ROOT, 'server', 'data', 'characters.json'), 'utf8'));
  const seenImages = new Set();
  GAME_POOL = (rawCharacters.characters || []).filter((entry) => {
    if (!entry?.image || !entry?.anime?.slug || !entry?.anime?.genres?.length) return false;
    // One character can appear in several seasons; keep a single card so the
    // picture never points at two different accepted answers.
    if (seenImages.has(entry.image)) return false;
    seenImages.add(entry.image);
    return true;
  });
} catch (error) {
  console.warn('Game data unavailable:', error.message);
}

const gameNumber = (key) => Math.max(1, Math.round((parseDate(key) - parseDate(GAME_START)) / DAY) + 1);

function puzzleFor(key) {
  if (!GAME_POOL.length) return null;
  let hash = 2166136261;
  const seedText = `anipes-character-${key}`;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return GAME_POOL[(hash >>> 0) % GAME_POOL.length];
}

const normalizeGuess = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'`.,:;!?()[\]{}<>/\\|—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function answerMatches(character, guess) {
  const normalGuess = normalizeGuess(guess);
  if (normalGuess.length < 2) return false;
  const anime = character.anime;
  const names = [anime.ru, anime.orig, anime.english, String(anime.slug || '').replace(/-/g, ' ')]
    .filter(Boolean)
    .map(normalizeGuess);
  return names.some(
    (name) => name === normalGuess || (normalGuess.length >= 10 && name.startsWith(`${normalGuess} `))
  );
}

const publicAnswer = (character) => ({
  character: { name: character.name, native: character.native || null, image: character.image },
  anime: character.anime,
});

const gameHints = (character) => {
  const anime = character.anime;
  const typeText = {
    tv: 'Сериал',
    movie: 'Фильм',
    ova: 'OVA',
    ona: 'ONA',
    special: 'Спешл',
    music: 'Клип',
  }[anime.type] || 'Аниме';
  const episodes = anime.type === 'movie' ? '' : ` · ${anime.episodes} ${anime.episodes === 1 ? 'серия' : 'серий'}`;
  return [
    `Формат: ${typeText}${episodes}`,
    `Жанры: ${anime.genres.join(', ')}`,
    `Студия: ${anime.studio || 'не указана'}`,
  ];
};

function gameStreak(userId, key = todayKey()) {
  if (!userId) return null;
  const rows = db
    .prepare('SELECT date, solved FROM daily_game WHERE user_id = ? ORDER BY date')
    .all(userId);
  if (!rows.length) return { current: 0, best: 0 };
  const solved = new Map(rows.map((row) => [row.date, Boolean(row.solved)]));

  let best = 0;
  let run = 0;
  let previous = null;
  for (const row of rows) {
    if (!row.solved) {
      run = 0;
      previous = row.date;
      continue;
    }
    run = run > 0 && previous && addDaysKey(previous, 1) === row.date ? run + 1 : 1;
    best = Math.max(best, run);
    previous = row.date;
  }

  if (solved.get(key) === false) return { current: 0, best };
  let cursor = solved.get(key) ? key : addDaysKey(key, -1);
  let current = 0;
  while (solved.get(cursor)) {
    current += 1;
    cursor = addDaysKey(cursor, -1);
  }
  return { current, best };
}

function readGameRow(userId, key) {
  if (!userId) return null;
  const row = db
    .prepare('SELECT solved, finished, attempts, guesses FROM daily_game WHERE user_id = ? AND date = ?')
    .get(userId, key);
  if (!row) return null;
  let guesses = [];
  try { guesses = JSON.parse(row.guesses || '[]'); } catch { guesses = []; }
  return { solved: Boolean(row.solved), finished: Boolean(row.finished), attempts: row.attempts, guesses };
}

function saveGameRow(userId, key, payload) {
  db.prepare(
    `INSERT INTO daily_game (user_id, date, solved, finished, attempts, guesses)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET
       solved = excluded.solved,
       finished = excluded.finished,
       attempts = excluded.attempts,
       guesses = excluded.guesses`
  ).run(
    userId,
    key,
    payload.solved ? 1 : 0,
    payload.finished ? 1 : 0,
    payload.attempts,
    JSON.stringify(payload.guesses)
  );
}

route('GET', '/api/game/daily', async (req, res) => {
  const key = todayKey();
  const puzzle = puzzleFor(key);
  if (!puzzle) return fail(res, 503, 'Загадки пока недоступны');
  const user = currentUser(req);
  const row = readGameRow(user?.id, key);
  const state = row || { solved: false, finished: false, attempts: 0, guesses: [] };
  send(res, 200, {
    date: key,
    number: gameNumber(key),
    attempts: GAME_ATTEMPTS,
    image: puzzle.image,
    hints: gameHints(puzzle),
    state,
    streak: gameStreak(user?.id, key),
    answer: state.finished ? publicAnswer(puzzle) : null,
  });
});

route('POST', '/api/game/daily/guess', async (req, res) => {
  const user = currentUser(req);
  if (!rateLimit(`game:${user?.id || req.socket.remoteAddress}`, 40)) {
    return fail(res, 429, 'Слишком много попыток, передохните минуту');
  }
  const key = todayKey();
  const puzzle = puzzleFor(key);
  if (!puzzle) return fail(res, 503, 'Загадки пока недоступны');

  const body = await readBody(req);
  const guess = String(body.title || '').trim().slice(0, 140);
  if (guess.length < 2) return fail(res, 400, 'Введите название аниме');

  const row = readGameRow(user?.id, key);
  const previous = row?.guesses || [];
  if (row?.finished) {
    return send(res, 200, {
      correct: row.solved,
      attempt: row.attempts,
      attemptsLeft: 0,
      finished: true,
      guesses: previous,
      feedback: null,
      answer: publicAnswer(puzzle),
      streak: gameStreak(user?.id, key),
      solved: row.solved,
    });
  }

  // A typed title arrives without a slug. Matching it against the catalog gives
  // the same year and genre feedback as picking a suggestion, and lets the repeat
  // check below see that "Naruto" and "Наруто" are the same guess.
  const guessedTitle = body.slug
    ? titleBySlug(String(body.slug).slice(0, 140))
    : titleByText(guess);

  // Repeating a title already tried would burn one of six attempts for nothing,
  // so it is answered with the unchanged state instead of a new attempt.
  const targetSlug = guessedTitle?.slug || String(body.slug || '').trim();
  // Two catalog records can share a Russian name (a remake, a recap), so when
  // both sides have a slug that is what decides; names only cover typed text.
  const repeated = previous.some((entry) => (
    targetSlug && entry.slug
      ? entry.slug === targetSlug
      : normalizeGuess(entry.title) === normalizeGuess(guess)
  ));
  if (repeated) {
    return send(res, 200, {
      duplicate: true,
      correct: false,
      attempt: previous.length,
      attemptsLeft: Math.max(0, GAME_ATTEMPTS - previous.length),
      finished: false,
      guesses: previous,
      feedback: null,
      answer: null,
      streak: gameStreak(user?.id, key),
      solved: false,
    });
  }

  const correct = answerMatches(puzzle, guess);
  const attempt = (user ? previous.length : Math.max(0, Math.min(GAME_ATTEMPTS - 1, Number(body.attempt) || 0))) + 1;
  const finished = correct || attempt >= GAME_ATTEMPTS;

  const feedback = guessedTitle
    ? {
        year: guessedTitle.year ?? null,
        targetYear: puzzle.anime.year ?? null,
        sharedGenres: guessedTitle.genres.filter((genre) => puzzle.anime.genres.includes(genre)).slice(0, 4),
      }
    : null;

  const guesses = [
    ...previous,
    {
      title: guessedTitle?.ru || guess,
      slug: guessedTitle?.slug || null,
      correct,
      feedback,
    },
  ];

  if (user) {
    saveGameRow(user.id, key, {
      solved: correct,
      finished,
      attempts: guesses.length,
      guesses,
    });
  }

  send(res, 200, {
    correct,
    attempt: guesses.length,
    attemptsLeft: Math.max(0, GAME_ATTEMPTS - guesses.length),
    finished,
    guesses,
    feedback,
    answer: finished ? publicAnswer(puzzle) : null,
    streak: gameStreak(user?.id, key),
    solved: correct,
  });
});

route('POST', '/api/game/daily/giveup', async (req, res) => {
  const user = currentUser(req);
  const key = todayKey();
  const puzzle = puzzleFor(key);
  if (!puzzle) return fail(res, 503, 'Загадки пока недоступны');
  const row = readGameRow(user?.id, key);
  if (user && row && !row.finished) {
    saveGameRow(user.id, key, {
      solved: row.solved,
      finished: true,
      attempts: row.attempts,
      guesses: row.guesses,
    });
  }
  send(res, 200, {
    answer: publicAnswer(puzzle),
    streak: gameStreak(user?.id, key),
    guesses: row?.guesses || [],
  });
});

/* ------------------------------------------------------------------- auth */

const attempts = new Map();
function rateLimit(key, limit = 12, windowMs = 60000) {
  const now = Date.now();
  const entry = attempts.get(key) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + windowMs;
  }
  entry.count += 1;
  attempts.set(key, entry);
  return entry.count <= limit;
}

route('POST', '/api/auth/register', async (req, res) => {
  if (!rateLimit(`reg:${req.socket.remoteAddress}`, 8)) return fail(res, 429, 'Слишком много попыток, попробуйте позже');
  const body = await readBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const nickname = String(body.nickname || '').trim();
  const password = String(body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Введите корректный email');
  if (nickname.length < 2 || nickname.length > 24) return fail(res, 400, 'Никнейм должен быть от 2 до 24 символов');
  if (password.length < 6) return fail(res, 400, 'Пароль должен быть не короче 6 символов');
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) return fail(res, 409, 'Этот email уже зарегистрирован');

  const hue = Math.floor(Math.random() * 360);
  const info = db
    .prepare('INSERT INTO users (email, nickname, password, avatar_hue, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(email, nickname, hashPassword(password), hue, new Date().toISOString());
  const user = { id: Number(info.lastInsertRowid), email, nickname, avatar_hue: hue, created_at: new Date().toISOString() };
  const token = randomUUID();
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, user.id, new Date().toISOString());
  send(res, 201, { token, user: publicUser(user) });
});

route('POST', '/api/auth/login', async (req, res) => {
  if (!rateLimit(`login:${req.socket.remoteAddress}`, 15)) return fail(res, 429, 'Слишком много попыток, попробуйте позже');
  const body = await readBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) return fail(res, 401, 'Неверный email или пароль');
  const [salt, stored] = String(user.password).split(':');
  const { scryptSync } = await import('node:crypto');
  const hash = scryptSync(password, salt, 64).toString('hex');
  if (hash !== stored) return fail(res, 401, 'Неверный email или пароль');
  const token = randomUUID();
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, user.id, new Date().toISOString());
  send(res, 200, { token, user: publicUser(user) });
});

route('POST', '/api/auth/logout', async (req, res) => {
  const user = currentUser(req);
  if (user) db.prepare('DELETE FROM sessions WHERE token = ?').run(user.token);
  send(res, 200, { ok: true });
});

route('GET', '/api/me', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  send(res, 200, { user: publicUser(user) });
});

route('PATCH', '/api/me', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const body = await readBody(req);
  const nickname = body.nickname === undefined ? user.nickname : String(body.nickname).trim();
  const hue = body.avatarHue === undefined ? user.avatar_hue : Math.max(0, Math.min(359, Number(body.avatarHue) || 0));
  if (nickname.length < 2 || nickname.length > 24) return fail(res, 400, 'Никнейм должен быть от 2 до 24 символов');
  db.prepare('UPDATE users SET nickname = ?, avatar_hue = ? WHERE id = ?').run(nickname, hue, user.id);
  send(res, 200, { user: publicUser({ ...user, nickname, avatar_hue: hue }) });
});

/* --------------------------------------------------------------- my lists */

route('GET', '/api/me/lists', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const list = allTitles();
  const byId = new Map(list.map((t) => [t.id, t]));
  const rows = db.prepare('SELECT * FROM lists WHERE user_id = ? ORDER BY updated_at DESC').all(user.id);
  const items = rows
    .map((row) => {
      const title = byId.get(row.title_id);
      if (!title) return null;
      return { ...summary(title, episodesFor(title.id)), entry: entryPayload(row, title) };
    })
    .filter(Boolean);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, items.filter((i) => i.entry.status === s).length]));
  send(res, 200, { items, counts });
});

route('PUT', '/api/me/lists/:slug', async (req, res, { params }) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const body = await readBody(req);
  const existing = db.prepare('SELECT * FROM lists WHERE user_id = ? AND title_id = ?').get(user.id, title.id);

  let status = body.status !== undefined ? String(body.status) : existing?.status;
  if (!STATUSES.includes(status)) return fail(res, 400, 'Неизвестный статус списка');
  let score = body.score !== undefined ? Number(body.score) : existing?.score ?? null;
  if (score !== null && (!Number.isFinite(score) || score < 1 || score > 10)) return fail(res, 400, 'Оценка должна быть от 1 до 10');
  let progress = existing?.progress ?? 0;
  if (body.progress !== undefined) progress = Math.max(0, Math.min(title.episodes, Number(body.progress) || 0));
  if (status === 'completed' && progress === 0 && title.status === 'completed') progress = title.episodes;

  db.prepare(
    `INSERT INTO lists (user_id, title_id, status, score, progress, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, title_id) DO UPDATE SET status = excluded.status, score = excluded.score, progress = excluded.progress, updated_at = excluded.updated_at`
  ).run(user.id, title.id, status, score, progress, new Date().toISOString());

  const row = db.prepare('SELECT * FROM lists WHERE user_id = ? AND title_id = ?').get(user.id, title.id);
  send(res, 200, { entry: entryPayload(row, title) });
});

route('DELETE', '/api/me/lists/:slug', async (req, res, { params }) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  db.prepare('DELETE FROM lists WHERE user_id = ? AND title_id = ?').run(user.id, title.id);
  send(res, 200, { ok: true });
});

route('POST', '/api/me/progress/:slug', async (req, res, { params }) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const title = titleBySlug(params.slug);
  if (!title) return fail(res, 404, 'Тайтл не найден');
  const body = await readBody(req);
  const episode = Number(body.episode);
  const watched = body.watched === undefined ? true : Boolean(body.watched);
  if (!Number.isInteger(episode) || episode < 1 || episode > title.episodes) return fail(res, 400, 'Неверный номер серии');
  const existing = db.prepare('SELECT * FROM lists WHERE user_id = ? AND title_id = ?').get(user.id, title.id);

  if (watched) {
    db.prepare(
      'INSERT OR REPLACE INTO history (user_id, title_id, episode, watched_at) VALUES (?, ?, ?, ?)'
    ).run(user.id, title.id, episode, new Date().toISOString());
  } else {
    db.prepare('DELETE FROM history WHERE user_id = ? AND title_id = ? AND episode = ?').run(user.id, title.id, episode);
  }

  const watchedRows = db
    .prepare('SELECT episode FROM history WHERE user_id = ? AND title_id = ?')
    .all(user.id, title.id);
  const progress = watchedRows.reduce((max, r) => Math.max(max, r.episode), 0);
  const finished = progress >= title.episodes;

  let status = existing?.status || 'planned';
  if (progress > 0 && (status === 'planned' || status === 'watching')) status = 'watching';
  if (finished && status === 'watching') status = 'completed';
  if (!progress && status === 'watching') status = 'planned';

  db.prepare(
    `INSERT INTO lists (user_id, title_id, status, score, progress, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, title_id) DO UPDATE SET status = excluded.status, progress = excluded.progress, updated_at = excluded.updated_at`
  ).run(user.id, title.id, status, existing?.score ?? null, progress, new Date().toISOString());

  const row = db.prepare('SELECT * FROM lists WHERE user_id = ? AND title_id = ?').get(user.id, title.id);
  send(res, 200, { entry: entryPayload(row, title) });
});

route('GET', '/api/me/history', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const rows = db
    .prepare(
      `SELECT h.episode, h.watched_at, e.name, e.duration, t.slug, t.data
       FROM history h
       JOIN episodes e ON e.title_id = h.title_id AND e.number = h.episode
       JOIN titles t ON t.id = h.title_id
       WHERE h.user_id = ?
       ORDER BY h.watched_at DESC LIMIT 40`
    )
    .all(user.id);
  send(res, 200, {
    items: rows.map((r) => {
      const data = JSON.parse(r.data);
      return {
        slug: r.slug,
        ru: data.ru,
        orig: data.orig,
        poster: data.poster || null,
        art: data.art,
        episode: r.episode,
        episodes: data.episodes,
        duration: r.duration,
        watchedAt: r.watched_at,
      };
    }),
  });
});

route('GET', '/api/me/stats', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const list = allTitles();
  const byId = new Map(list.map((t) => [t.id, t]));
  const rows = db.prepare('SELECT * FROM lists WHERE user_id = ?').all(user.id);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  let scored = 0;
  let scoreSum = 0;
  const genreCounts = new Map();
  for (const row of rows) {
    counts[row.status] = (counts[row.status] || 0) + 1;
    if (row.score) {
      scored += 1;
      scoreSum += row.score;
    }
    if (row.status === 'completed' || row.status === 'watching') {
      const t = byId.get(row.title_id);
      t?.genres.forEach((g) => genreCounts.set(g, (genreCounts.get(g) || 0) + 1));
    }
  }
  const history = db
    .prepare(
      `SELECT h.episode, e.duration FROM history h
       JOIN episodes e ON e.title_id = h.title_id AND e.number = h.episode
       WHERE h.user_id = ?`
    )
    .all(user.id);
  const minutes = history.reduce((sum, h) => sum + (h.duration || 24), 0);
  const topGenres = [...genreCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count }));

  send(res, 200, {
    counts,
    totalEpisodes: history.length,
    hours: Math.round(minutes / 60),
    averageScore: scored ? Math.round((scoreSum / scored) * 10) / 10 : null,
    topGenres,
    statusLabels: {
      watching: 'Смотрю',
      planned: 'В планах',
      completed: 'Просмотрено',
      on_hold: 'Отложено',
      dropped: 'Брошено',
    },
  });
});

/* ---------------------------------------------------------- notifications */

function notificationItems(user) {
  const rows = db
    .prepare(
      `SELECT l.title_id, l.progress, t.slug, t.data
       FROM lists l JOIN titles t ON t.id = l.title_id
       WHERE l.user_id = ? AND l.status = 'watching'`
    )
    .all(user.id);
  const reads = new Set(
    db.prepare('SELECT title_id, episode FROM notification_reads WHERE user_id = ?').all(user.id)
      .map((r) => `${r.title_id}:${r.episode}`)
  );
  const items = [];
  for (const row of rows) {
    const data = JSON.parse(row.data);
    const eps = episodesFor(row.title_id);
    const last = latestAired(data, eps);
    if (!last) continue;
    const age = (parseDate(today()) - parseDate(last.aired_at)) / DAY;
    if (age < 0 || age > 21) continue;
    items.push({
      slug: row.slug,
      ru: data.ru,
      poster: data.poster || null,
      art: data.art,
      episode: last.number,
      at: last.aired_at,
      ageDays: Math.round(age),
      read: reads.has(`${row.title_id}:${last.number}`),
    });
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 12);
}

route('GET', '/api/notifications', async (req, res) => {
  const user = currentUser(req);
  if (!user) return send(res, 200, { items: [], unread: 0 });
  const items = notificationItems(user);
  send(res, 200, { items, unread: items.filter((i) => !i.read).length });
});

route('POST', '/api/notifications/read', async (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Требуется вход');
  const items = notificationItems(user);
  const insert = db.prepare('INSERT OR IGNORE INTO notification_reads (user_id, title_id, episode) VALUES (?, ?, ?)');
  for (const item of items) {
    const t = titleBySlug(item.slug);
    if (t) insert.run(user.id, t.id, item.episode);
  }
  send(res, 200, { ok: true });
});

/* ------------------------------------------------------------ static file */

async function serveStatic(req, res, pathname) {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  let filePath = resolve(PUBLIC, clean);
  if (!filePath.startsWith(resolve(PUBLIC) + sep) && filePath !== resolve(PUBLIC)) {
    return fail(res, 403, 'Forbidden');
  }
  try {
    let info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(filePath, 'index.html');
      info = await stat(filePath);
    }
    const ext = extname(filePath).toLowerCase();
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // The demo is edited in place, so every asset must revalidate. A stale
      // 24 hour cache used to keep an old broken bundle running in the browser.
      'Cache-Control': 'no-cache',
      ETag: etag,
      'Last-Modified': info.mtime.toUTCString(),
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
    createReadStream(filePath).pipe(res);
  } catch {
    if (pathname.includes('.')) return fail(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(await readFile(join(PUBLIC, 'index.html')));
  }
}

/* -------------------------------------------------------------------- app */

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) {
    return serveStatic(req, res, pathname);
  }

  const matched = matchRoute(req.method, pathname);
  if (!matched) return fail(res, 404, 'Неизвестный метод API');
  try {
    await matched.handler(req, res, { url, params: matched.params });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) fail(res, error.status || 500, error.status ? error.message : 'Внутренняя ошибка сервера');
  }
});

server.listen(PORT, () => {
  console.log(`AniPes запущен: http://localhost:${PORT}`);
  console.log(`Демо-аккаунт: demo@anipes.local / demo1234`);
  ensureSidecar().catch(() => {});
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopSidecar();
    process.exit(0);
  });
}
process.on('exit', stopSidecar);
