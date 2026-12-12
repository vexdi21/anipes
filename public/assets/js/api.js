import { STREAM_PROXY, DUBS_PROXY } from './config.js?v=20261212-29';
import * as cloud from './cloud.js?v=20261212-29';

const TOKEN_KEY = 'anipes.token';
const STATUSES = ['watching', 'planned', 'completed', 'on_hold', 'dropped'];
const DAY = 86400000;

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// The Supabase session and the legacy Node token share `anipes.token`, so the
// store can keep using one getter in both modes.
export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};

export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else {
      localStorage.removeItem(TOKEN_KEY);
      cloud.clearSession();
    }
  } catch { /* private mode */ }
};

/* ------------------------------------------------------------------- mode */

// One probe decides where data comes from: the local Node server (catalog,
// streams, SQLite) or the static Pages build (JSON + Supabase). Pages answers
// the probe with its 404 page, so the app quietly switches to "cloud".
let modePromise = null;
let resolvedMode = null;

export function backendMode() {
  return resolvedMode || 'server';
}

export function detectMode() {
  if (!modePromise) {
    modePromise = (async () => {
      try {
        if (localStorage.getItem('anipes.backend') === 'cloud') return (resolvedMode = 'cloud');
      } catch { /* ignore */ }
      try {
        const response = await fetch('api/health', {
          signal: AbortSignal.timeout(1800),
          headers: { Accept: 'application/json' },
        });
        if (response.ok) {
          const data = await response.json();
          if (data?.ok) return (resolvedMode = 'server');
        }
      } catch { /* no local API */ }
      return (resolvedMode = 'cloud');
    })();
  }
  return modePromise;
}

/* ------------------------------------------------------------ local server */

export async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Нет связи с сервером. Проверьте подключение.', 0);
  }

  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) throw new ApiError(payload?.error || 'Запрос не удался', response.status);
  return payload;
}

const query = (params) => {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return;
    search.set(key, Array.isArray(value) ? value.join(',') : value);
  });
  const str = search.toString();
  return str ? `?${str}` : '';
};

/* -------------------------------------------------------------- static data */

const files = new Map();

async function file(path) {
  if (!files.has(path)) {
    const url = new URL(path, document.baseURI).toString();
    const promise = fetch(url, { headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new ApiError(`Не удалось загрузить ${path}`, response.status);
        return response.json();
      })
      .catch((error) => {
        files.delete(path);
        throw error;
      });
    files.set(path, promise);
  }
  return files.get(path);
}

let catalogCache = null;
let catalogIndex = new Map();

async function catalog() {
  if (!catalogCache) {
    catalogCache = file('data/catalog.json').then((data) => {
      catalogIndex = new Map(data.items.map((item) => [item.slug, item]));
      return data;
    });
  }
  return catalogCache;
}

async function cardFor(slug) {
  await catalog();
  return catalogIndex.get(slug) || null;
}

/* ------------------------------------------------------------------ entries */

// The signed-in user's lists, mirrored from Supabase by lists()/setList().
// Home, catalog and title pages read this snapshot instead of asking again.
let entrySource = () => new Map();

export function setEntrySource(fn) {
  entrySource = typeof fn === 'function' ? fn : () => new Map();
}

// Exported catalog paths are already relative; the game RPC returns database
// rows that may still carry an absolute /media prefix.
const relMedia = (value) => (typeof value === 'string' && value.startsWith('/media/') ? value.slice(1) : value);

const entryPayload = (card, row) => (row ? {
  status: row.status,
  score: row.score ?? null,
  progress: row.progress || 0,
  updatedAt: row.updated_at || row.updatedAt || new Date().toISOString(),
  episodes: card?.episodes || 0,
} : null);

const withEntry = (card) => ({ ...card, entry: entrySource().get(card.slug) || null });

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const localKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const parseKey = (key) => new Date(`${key}T12:00:00`);
const addDaysKey = (key, amount) => localKey(new Date(parseKey(key).getTime() + amount * DAY));
const WEEK_LABELS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const WEEK_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/* --------------------------------------------------------------------- sort */

function scoreOf(card) {
  return card.ratings?.shikimori?.score ?? card.score ?? 0;
}

const SORTERS = {
  rating: (a, b) => scoreOf(b) - scoreOf(a),
  shikimori: (a, b) => (b.ratings?.shikimori?.score || 0) - (a.ratings?.shikimori?.score || 0),
  mal: (a, b) => (b.ratings?.mal?.score || 0) - (a.ratings?.mal?.score || 0),
  local: (a, b) => (b.ratings?.local?.score || 0) - (a.ratings?.local?.score || 0),
  date: (a, b) => b.year - a.year || String(b.airedOn || '').localeCompare(String(a.airedOn || '')),
  alpha: (a, b) => a.ru.localeCompare(b.ru, 'ru'),
  popularity: (a, b) => b.popularity - a.popularity,
};

function filterCards(items, params = {}) {
  const text = String(params.q || '').trim().toLowerCase();
  const genres = Array.isArray(params.genres) ? params.genres.filter(Boolean) : String(params.genres || '').split(',').filter(Boolean);
  const years = (Array.isArray(params.year) ? params.year : String(params.year || '').split(','))
    .filter(Boolean).map(Number);
  const season = params.season || '';
  const status = params.status || '';
  const type = params.type || '';
  const studio = params.studio || '';
  const minScore = Number(params.minScore || 0);

  return items.filter((card) => {
    if (text && !`${card.ru} ${card.orig} ${card.ja} ${card.studio}`.toLowerCase().includes(text)) return false;
    if (genres.length && !genres.every((genre) => card.genres.includes(genre))) return false;
    if (years.length && !years.includes(card.year)) return false;
    if (season && card.season !== season) return false;
    if (status && card.status !== status) return false;
    if (type && card.type !== type) return false;
    if (studio && card.studio !== studio) return false;
    if (minScore && scoreOf(card) < minScore) return false;
    return true;
  });
}

/* ----------------------------------------------------------------- comments */

function shapeComment(row) {
  return {
    id: row.id,
    text: row.text,
    createdAt: row.created_at,
    author: {
      nickname: row.profiles?.nickname || row.author?.nickname || 'Зритель',
      avatarHue: row.profiles?.avatar_hue ?? row.author?.avatarHue ?? 0,
    },
  };
}

async function loadComments(slug) {
  if (!cloud.isConfigured()) return [];
  try {
    const rows = await cloud.select(
      'comments',
      `select=id,text,created_at,profiles(nickname,avatar_hue)&slug=eq.${cloud.q(slug)}&order=created_at.desc&limit=60`
    );
    return (rows || []).map(shapeComment);
  } catch {
    return [];
  }
}

/* --------------------------------------------------------------------- user */

let meCache = null;

const currentUserId = () => cloud.readSession()?.user?.id || null;
const authError = () => new ApiError('Требуется вход', 401);

async function loadMe() {
  if (!cloud.isConfigured()) return null;
  const user = await cloud.getUser();
  if (!user) {
    meCache = null;
    return null;
  }
  const row = await cloud.ensureProfile(user);
  meCache = {
    id: user.id,
    email: user.email,
    nickname: row?.nickname || user.user_metadata?.nickname || String(user.email || '').split('@')[0] || 'Зритель',
    avatarHue: row?.avatar_hue ?? Number(user.user_metadata?.avatar_hue || 0),
    createdAt: row?.created_at || user.created_at,
  };
  return meCache;
}

/* ---------------------------------------------------------------- cloud api */

const gameResult = (data) => {
  if (!data) return data;
  const answer = data.answer ? {
    ...data.answer,
    character: data.answer.character
      ? { ...data.answer.character, image: relMedia(data.answer.character.image) }
      : data.answer.character,
    anime: data.answer.anime
      ? { ...data.answer.anime, poster: relMedia(data.answer.anime.poster) }
      : data.answer.anime,
  } : null;
  return { ...data, answer };
};

/* ---------------------------------------------------------- dubbing lookup */

// The dubs function is optional: an older deployment answers 404, and the
// player then keeps working with the catalog's AniLibria alone. One miss per
// session is enough to stop asking.
let dubsReady = null;
const dubsResponses = new Map();
const DUB_CACHE_MS = 5 * 60 * 1000;

// Lets a page point the resolver at a local copy while the deployed function is
// still being set up. Neither the server build nor the catalog uses it.
let dubsProxy = DUBS_PROXY;

export function setDubsProxy(value) {
  dubsProxy = String(value || '').trim();
  dubsReady = null;
  dubsResponses.clear();
}

const dubKey = (value) => String(value || '').trim().toLowerCase().replace(/ё/g, 'е');

// A 404 means this deployment has no resolver function at all; anything else is
// a bad minute upstream and deserves a retry rather than a dead-end message.
const dubsOfflineNote = () => (dubsReady === false
  ? 'Другие озвучки в этой сборке не подключены.'
  : 'Поиск озвучек не ответил. Выберите озвучку ещё раз или нажмите «Повторить».');

async function remoteStreams(payload) {
  if (!dubsProxy || dubsReady === false) return null;

  const key = JSON.stringify(payload);
  const hit = dubsResponses.get(key);
  if (hit && Date.now() - hit.at < DUB_CACHE_MS) return hit.value;

  try {
    const response = await fetch(dubsProxy, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 404) {
      dubsReady = false;
      return null;
    }
    if (!response.ok) throw new Error(`Поиск озвучек ответил ${response.status}`);
    const data = await response.json();
    if (!data || data.ok === false) return null;
    dubsReady = true;
    dubsResponses.set(key, { at: Date.now(), value: data });
    return data;
  } catch {
    return null;
  }
}

// Edge Function `dubs` resolves AnimeGO players into relayed links. It is
// optional: an older deployment answers 404 and the player falls back to the
// catalog's AniLibria only.

const cloudData = {
  async home() {
    const [home, data] = await Promise.all([file('data/home.json'), catalog()]);
    const entries = entrySource();
    if (!entries || !entries.size) return home;

    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    const patch = (card) => ({ ...card, entry: entries.get(card.slug) || null });
    const continueWatching = [...entries.entries()]
      .filter(([, entry]) => entry.progress > 0 && entry.status !== 'completed')
      .sort((a, b) => String(b[1].updatedAt || '').localeCompare(String(a[1].updatedAt || '')))
      .slice(0, 6)
      .map(([slug, entry]) => {
        const card = bySlug.get(slug);
        return card ? { ...card, entry } : null;
      })
      .filter(Boolean);

    return {
      ...home,
      featured: home.featured.map(patch),
      sections: {
        ...home.sections,
        watchingNow: home.sections.watchingNow.map(patch),
        popularWeek: home.sections.popularWeek.map(patch),
        newEpisodes: home.sections.newEpisodes.map(patch),
        upcoming: home.sections.upcoming.map(patch),
        continueWatching,
      },
    };
  },

  async titles(params = {}) {
    const data = await catalog();
    const filtered = filterCards(data.items, params);
    filtered.sort(SORTERS[params.sort] || SORTERS.popularity);
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(48, Math.max(1, Number(params.limit || 24)));
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    return {
      items: filtered.slice((page - 1) * limit, page * limit).map(withEntry),
      total,
      page,
      pages,
      hasMore: page < pages,
      facets: data.facets,
    };
  },

  async search(text, signal) {
    const value = String(text || '').trim().toLowerCase();
    if (value.length < 2) return { items: [] };
    const data = await catalog();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return {
      items: data.items
        .filter((card) => `${card.ru} ${card.orig} ${card.ja}`.toLowerCase().includes(value))
        .sort((a, b) => b.popularity - a.popularity)
        .slice(0, 7)
        .map(withEntry),
    };
  },

  async title(slug) {
    const [payload, comments] = await Promise.all([
      file(`data/titles/${encodeURIComponent(slug)}.json`).catch(() => {
        throw new ApiError('Тайтл не найден', 404);
      }),
      loadComments(slug),
    ]);

    const demo = payload.comments || [];
    const seen = new Set(comments.map((comment) => `${comment.author.nickname}:${comment.text}`));

    let watched = new Set();
    if (currentUserId()) {
      try {
        const rows = await cloud.select('history', `select=episode&slug=eq.${cloud.q(slug)}`);
        watched = new Set((rows || []).map((row) => row.episode));
      } catch { /* history is optional here */ }
    }

    return {
      ...payload,
      title: { ...payload.title, poster: relMedia(payload.title.poster), backdrop: relMedia(payload.title.backdrop) },
      entry: entrySource().get(slug) || null,
      user: meCache,
      comments: [...comments, ...demo.filter((comment) => !seen.has(`${comment.author?.nickname}:${comment.text}`))],
      episodes: payload.episodes.map((episode) => ({ ...episode, watched: watched.has(episode.number) })),
      similar: (payload.similar || []).map(withEntry),
    };
  },

  // AniLibria comes from the exported episode payload; every other dubbing is
  // resolved by the dubs function, which turns AnimeGO players into links that
  // are already wrapped in STREAM_PROXY.
  async streams(slug, params = {}) {
    const episode = Number(params.episode || 1);
    const dub = String(params.dub || '').trim();
    const detail = await file(`data/titles/${encodeURIComponent(slug)}.json`).catch(() => null);
    const found = detail?.episodes?.find((item) => item.number === episode);
    const sources = found?.sources || {};
    const qualities = Object.keys(sources)
      .map(Number)
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => b - a);
    const catalogStreams = qualities.map((quality) => {
      const source = sources[quality];
      return {
        quality,
        kind: source?.kind || 'hls',
        url: proxyStream(source?.url || source),
      };
    });
    const title = detail?.title;

    const dubs = catalogStreams.length
      ? [{ name: 'AniLibria', providers: ['AniLibria'] }]
      : [];

    if (dub && /^anilibria$/i.test(dub)) {
      return {
        ok: true,
        available: Boolean(detail),
        episode,
        dub,
        match: title ? { title: title.ru || slug } : null,
        dubs,
        providers: catalogStreams.length
          ? [{ id: 'anilibria', player: 'anilibria', label: 'AniLibria', streams: catalogStreams }]
          : [],
        note: catalogStreams.length ? null : 'У этой серии нет потока AniLibria.',
      };
    }

    const remote = title
      ? await remoteStreams({
        title: { ru: title.ru || '', orig: title.orig || '' },
        episode,
        ...(dub ? { dub } : {}),
      })
      : null;

    (remote?.dubs || []).forEach((entry) => {
      const known = dubs.find((item) => dubKey(item.name) === dubKey(entry.name));
      if (known) {
        known.providers = [...new Set([...known.providers, ...(entry.providers || [])])];
      } else {
        dubs.push({ name: entry.name, providers: entry.providers || [] });
      }
    });

    if (!dub) {
      return {
        ok: true,
        available: Boolean(detail),
        episode,
        match: remote?.match || (title ? { title: title.ru || slug } : null),
        dubs,
        providers: [],
        note: remote || !title ? null : dubsOfflineNote(),
      };
    }

    const providers = (remote?.providers || []).filter((provider) => provider.streams?.length);
    return {
      ok: true,
      available: Boolean(detail),
      episode,
      dub,
      match: remote?.match || (title ? { title: title.ru || slug } : null),
      dubs,
      providers,
      note: providers.length
        ? null
        : remote?.note || (remote ? 'Для этой озвучки поток не найден.' : dubsOfflineNote()),
    };
  },

  async streamsStatus() {
    return {
      ok: Boolean(streamProxy) && dubsReady !== false,
      running: Boolean(streamProxy) && dubsReady !== false,
      dubs: dubsReady !== false,
      cloud: true,
    };
  },

  async schedule(offset = 0) {
    const [index, data] = await Promise.all([file('data/schedule-index.json'), catalog()]);
    const step = clamp(Math.trunc(Number(offset) || 0), -8, 8);

    // The exported file is a flat list of airing episodes; the week grid is
    // assembled here so the calendar stays correct as the months pass instead
    // of being frozen to the export date.
    const now = parseKey(localKey(new Date()));
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7) + step * 7);
    const start = localKey(monday);
    const end = addDaysKey(start, 6);

    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    const todayKey = localKey(new Date());
    const days = WEEK_LABELS.map((label, index2) => ({
      label,
      short: WEEK_SHORT[index2],
      date: addDaysKey(start, index2),
      items: [],
    }));

    (index.items || []).forEach((row) => {
      if (row.at < start || row.at > end) return;
      const card = bySlug.get(row.slug);
      if (!card) return;
      const slot = days[(new Date(`${row.at}T12:00:00`).getDay() + 6) % 7];
      slot.items.push({
        slug: card.slug,
        ru: card.ru,
        poster: card.poster || null,
        art: card.art,
        episode: row.episode,
        episodes: card.episodes,
        at: row.at,
        future: row.at > todayKey,
        type: card.type,
        score: card.ratings?.shikimori?.score ?? card.score,
      });
    });

    days.forEach((day) => day.items.sort((a, b) => a.episode - b.episode));

    return { offset: step, start, end, isCurrent: step === 0, days };
  },

  /* -------------------------------------------------------------------- game */

  async gameDaily() {
    return gameResult(await cloud.callRpc('game_daily'));
  },

  async gameGuess(payload) {
    return gameResult(await cloud.callRpc('game_guess', {
      p_title: String(payload?.title || ''),
      p_slug: payload?.slug || null,
      p_attempt: Number(payload?.attempt || 0),
    }));
  },

  async gameGiveup() {
    return gameResult(await cloud.callRpc('game_giveup'));
  },

  /* --------------------------------------------------------------- my lists */

  async me() {
    if (!cloud.isConfigured()) throw authError();
    const user = await loadMe();
    if (!user) throw authError();
    return { user };
  },

  async login(email, password) {
    if (!cloud.isConfigured()) throw authError();
    const user = await cloud.signIn(email, password);
    setToken(cloud.readSession()?.access_token || null);
    const row = await cloud.ensureProfile(user);
    meCache = {
      id: user.id,
      email: user.email,
      nickname: row?.nickname || user.user_metadata?.nickname || String(user.email || '').split('@')[0] || 'Зритель',
      avatarHue: row?.avatar_hue ?? Number(user.user_metadata?.avatar_hue || 0),
      createdAt: row?.created_at || user.created_at,
    };
    return { token: cloud.readSession()?.access_token, user: meCache };
  },

  async register(payload) {
    if (!cloud.isConfigured()) throw authError();
    const email = String(payload.email || '').trim().toLowerCase();
    const nickname = String(payload.nickname || '').trim();
    const password = String(payload.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError('Введите корректный email', 400);
    if (nickname.length < 2 || nickname.length > 24) throw new ApiError('Никнейм должен быть от 2 до 24 символов', 400);
    if (password.length < 6) throw new ApiError('Пароль должен быть не короче 6 символов', 400);

    const user = await cloud.signUp(email, password, nickname);
    setToken(cloud.readSession()?.access_token || null);
    const row = await cloud.ensureProfile(user);
    meCache = {
      id: user.id,
      email: user.email,
      nickname: row?.nickname || nickname,
      avatarHue: row?.avatar_hue ?? 0,
      createdAt: row?.created_at || user.created_at,
    };
    return { token: cloud.readSession()?.access_token, user: meCache };
  },

  async logout() {
    await cloud.signOut();
    meCache = null;
  },

  async updateMe(payload) {
    const user = await loadMe();
    if (!user) throw authError();
    const nickname = payload.nickname === undefined ? user.nickname : String(payload.nickname).trim();
    const hue = payload.avatarHue === undefined ? user.avatarHue : clamp(Number(payload.avatarHue) || 0, 0, 359);
    if (nickname.length < 2 || nickname.length > 24) throw new ApiError('Никнейм должен быть от 2 до 24 символов', 400);
    const rows = await cloud.patch('profiles', { id: user.id }, { nickname, avatar_hue: hue });
    meCache = { ...user, nickname: rows?.[0]?.nickname || nickname, avatarHue: rows?.[0]?.avatar_hue ?? hue };
    return { user: meCache };
  },

  async lists() {
    const user = await loadMe();
    if (!user) throw authError();
    const rows = await cloud.select('lists', 'select=slug,status,score,progress,updated_at&order=updated_at.desc');
    const data = await catalog();
    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    const items = (rows || [])
      .map((row) => {
        const card = bySlug.get(row.slug);
        if (!card) return null;
        return { ...card, entry: entryPayload(card, row) };
      })
      .filter(Boolean);
    const counts = Object.fromEntries(
      STATUSES.map((status) => [status, items.filter((item) => item.entry.status === status).length])
    );
    return { items, counts };
  },

  async setList(slug, payload) {
    const user = await loadMe();
    if (!user) throw authError();
    const card = await cardFor(slug);
    if (!card) throw new ApiError('Тайтл не найден', 404);
    const rows = await cloud.select('lists', `select=*&slug=eq.${cloud.q(slug)}&limit=1`);
    const existing = rows?.[0] || null;

    const status = payload.status !== undefined ? String(payload.status) : existing?.status;
    if (!STATUSES.includes(status)) throw new ApiError('Неизвестный статус списка', 400);
    const score = payload.score !== undefined ? Number(payload.score) : existing?.score ?? null;
    if (score !== null && (!Number.isFinite(score) || score < 1 || score > 10)) throw new ApiError('Оценка должна быть от 1 до 10', 400);
    let progress = existing?.progress ?? 0;
    if (payload.progress !== undefined) progress = clamp(Number(payload.progress) || 0, 0, card.episodes);
    if (status === 'completed' && progress === 0 && card.status === 'completed') progress = card.episodes;

    const saved = await cloud.upsert('lists', {
      user_id: user.id,
      slug,
      status,
      score,
      progress,
      updated_at: new Date().toISOString(),
    }, 'user_id,slug');

    return {
      entry: entryPayload(card, saved?.[0] || { status, score, progress, updated_at: new Date().toISOString() }),
    };
  },

  async removeList(slug) {
    const user = await loadMe();
    if (!user) throw authError();
    await cloud.remove('lists', { user_id: user.id, slug });
    return { ok: true };
  },

  async progress(slug, episode, watched = true) {
    const user = await loadMe();
    if (!user) throw authError();
    const card = await cardFor(slug);
    if (!card) throw new ApiError('Тайтл не найден', 404);
    if (!Number.isInteger(episode) || episode < 1 || episode > card.episodes) {
      throw new ApiError('Неверный номер серии', 400);
    }

    const detail = await file(`data/titles/${encodeURIComponent(slug)}.json`).catch(() => null);
    const meta = detail?.episodes?.find((item) => item.number === episode);

    if (watched) {
      await cloud.upsert('history', {
        user_id: user.id,
        slug,
        episode,
        watched_at: new Date().toISOString(),
        duration: meta?.duration || card.duration || 24,
        episode_name: meta?.name || `Серия ${episode}`,
      }, 'user_id,slug,episode');
    } else {
      await cloud.remove('history', { user_id: user.id, slug, episode });
    }

    const rows = await cloud.select('history', `select=episode&slug=eq.${cloud.q(slug)}`);
    const maxEpisode = (rows || []).reduce((max, row) => Math.max(max, row.episode), 0);
    const finished = maxEpisode >= card.episodes;

    const listRows = await cloud.select('lists', `select=*&slug=eq.${cloud.q(slug)}&limit=1`);
    const existing = listRows?.[0] || null;
    let status = existing?.status || 'planned';
    if (maxEpisode > 0 && (status === 'planned' || status === 'watching')) status = 'watching';
    if (finished && status === 'watching') status = 'completed';
    if (!maxEpisode && status === 'watching') status = 'planned';

    const saved = await cloud.upsert('lists', {
      user_id: user.id,
      slug,
      status,
      score: existing?.score ?? null,
      progress: maxEpisode,
      updated_at: new Date().toISOString(),
    }, 'user_id,slug');

    return { entry: entryPayload(card, saved?.[0]) };
  },

  async history() {
    const user = await loadMe();
    if (!user) throw authError();
    const rows = await cloud.select('history', 'select=slug,episode,watched_at,duration,episode_name&order=watched_at.desc&limit=40');
    const data = await catalog();
    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    return {
      items: (rows || []).map((row) => {
        const card = bySlug.get(row.slug) || {};
        return {
          slug: row.slug,
          ru: card.ru || row.slug,
          orig: card.orig || '',
          poster: card.poster || null,
          art: card.art,
          episode: row.episode,
          episodes: card.episodes || 0,
          name: row.episode_name || `Серия ${row.episode}`,
          duration: row.duration || card.duration || 24,
          watchedAt: row.watched_at,
        };
      }),
    };
  },

  async stats() {
    const user = await loadMe();
    if (!user) throw authError();
    const [lists, history, data] = await Promise.all([
      cloud.select('lists', 'select=slug,status,score,progress'),
      cloud.select('history', 'select=slug,episode,duration'),
      catalog(),
    ]);
    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    const counts = Object.fromEntries(STATUSES.map((status) => [status, 0]));
    let scored = 0;
    let scoreSum = 0;
    const genreCounts = new Map();
    for (const row of lists || []) {
      counts[row.status] = (counts[row.status] || 0) + 1;
      if (row.score) {
        scored += 1;
        scoreSum += row.score;
      }
      if (row.status === 'completed' || row.status === 'watching') {
        bySlug.get(row.slug)?.genres?.forEach((genre) => genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1));
      }
    }
    const minutes = (history || []).reduce((sum, row) => sum + (row.duration || 24), 0);
    return {
      counts,
      totalEpisodes: (history || []).length,
      hours: Math.round(minutes / 60),
      averageScore: scored ? Math.round((scoreSum / scored) * 10) / 10 : null,
      topGenres: [...genreCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count })),
      statusLabels: {
        watching: 'Смотрю',
        planned: 'В планах',
        completed: 'Просмотрено',
        on_hold: 'Отложено',
        dropped: 'Брошено',
      },
    };
  },

  /* ---------------------------------------------------------------- comments */

  async comments(slug) {
    return { items: await loadComments(slug) };
  },

  async addComment(slug, text) {
    const user = await loadMe();
    if (!user) throw authError();
    const clean = String(text || '').trim();
    if (clean.length < 2) throw new ApiError('Комментарий слишком короткий', 400);
    if (clean.length > 1200) throw new ApiError('Комментарий длиннее 1200 символов', 400);
    const rows = await cloud.insert('comments', { user_id: user.id, slug, text: clean });
    const row = rows?.[0];
    return {
      comment: {
        id: row?.id || Date.now(),
        text: clean,
        createdAt: row?.created_at || new Date().toISOString(),
        author: { nickname: user.nickname, avatarHue: user.avatarHue },
      },
    };
  },

  /* ----------------------------------------------------------- notifications */

  async notifications() {
    if (!currentUserId()) return { items: [], unread: 0 };
    const [lists, reads, data] = await Promise.all([
      cloud.select('lists', 'select=slug,progress&status=eq.watching'),
      cloud.select('notification_reads', 'select=slug,episode').catch(() => []),
      catalog(),
    ]);
    const bySlug = new Map(data.items.map((card) => [card.slug, card]));
    const read = new Set((reads || []).map((row) => `${row.slug}:${row.episode}`));
    const today = Date.now();
    const items = (lists || [])
      .map((row) => {
        const card = bySlug.get(row.slug);
        if (!card?.latestEpisode) return null;
        const age = Math.round((today - new Date(`${card.latestEpisode.at}T12:00:00`).getTime()) / DAY);
        if (age < 0 || age > 21) return null;
        return {
          slug: row.slug,
          ru: card.ru,
          poster: card.poster || null,
          art: card.art,
          episode: card.latestEpisode.number,
          at: card.latestEpisode.at,
          ageDays: age,
          read: read.has(`${row.slug}:${card.latestEpisode.number}`),
        };
      })
      .filter(Boolean)
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 12);
    return { items, unread: items.filter((item) => !item.read).length };
  },

  async readNotifications() {
    const user = await loadMe();
    if (!user) return { ok: true };
    const { items } = await cloudData.notifications();
    if (items.length) {
      await cloud.upsert(
        'notification_reads',
        items.map((item) => ({ user_id: user.id, slug: item.slug, episode: item.episode })),
        'user_id,slug,episode'
      ).catch(() => null);
    }
    return { ok: true };
  },
};

/* -------------------------------------------------------------- server api */

const serverData = {
  home: () => request('/home'),
  titles: (params) => request(`/titles${query(params)}`),
  search: (text, signal) => request(`/search${query({ q: text })}`, { signal }),
  title: (slug) => request(`/titles/${encodeURIComponent(slug)}`),
  streams: (slug, params) => request(`/titles/${encodeURIComponent(slug)}/streams${query(params)}`),
  streamsStatus: () => request('/streams/status'),
  schedule: (offset = 0) => request(`/schedule${query({ offset })}`),
  gameDaily: () => request('/game/daily'),
  gameGuess: (payload) => request('/game/daily/guess', { method: 'POST', body: payload }),
  gameGiveup: () => request('/game/daily/giveup', { method: 'POST', body: {} }),

  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/me'),
  updateMe: (payload) => request('/me', { method: 'PATCH', body: payload }),

  lists: () => request('/me/lists'),
  setList: (slug, payload) => request(`/me/lists/${encodeURIComponent(slug)}`, { method: 'PUT', body: payload }),
  removeList: (slug) => request(`/me/lists/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  progress: (slug, episode, watched = true) =>
    request(`/me/progress/${encodeURIComponent(slug)}`, { method: 'POST', body: { episode, watched } }),
  history: () => request('/me/history'),
  stats: () => request('/me/stats'),

  comments: (slug) => request(`/titles/${encodeURIComponent(slug)}/comments`),
  addComment: (slug, text) => request(`/titles/${encodeURIComponent(slug)}/comments`, { method: 'POST', body: { text } }),

  notifications: () => request('/notifications'),
  readNotifications: () => request('/notifications/read', { method: 'POST' }),
};

const pick = async (name, ...args) => {
  const mode = await detectMode();
  return (mode === 'server' ? serverData : cloudData)[name](...args);
};

export const api = {
  home: () => pick('home'),
  titles: (params) => pick('titles', params),
  search: (text, signal) => pick('search', text, signal),
  title: (slug) => pick('title', slug),
  streams: (slug, params) => pick('streams', slug, params),
  streamStatus: () => pick('streamsStatus'),
  schedule: (offset = 0) => pick('schedule', offset),
  gameDaily: () => pick('gameDaily'),
  gameGuess: (payload) => pick('gameGuess', payload),
  gameGiveup: () => pick('gameGiveup'),

  login: (email, password) => pick('login', email, password),
  register: (payload) => pick('register', payload),
  logout: () => pick('logout'),
  me: () => pick('me'),
  updateMe: (payload) => pick('updateMe', payload),

  lists: () => pick('lists'),
  setList: (slug, payload) => pick('setList', slug, payload),
  removeList: (slug) => pick('removeList', slug),
  progress: (slug, episode, watched = true) => pick('progress', slug, episode, watched),
  history: () => pick('history'),
  stats: () => pick('stats'),

  comments: (slug) => pick('comments', slug),
  addComment: (slug, text) => pick('addComment', slug, text),

  notifications: () => pick('notifications'),
  readNotifications: () => pick('readNotifications'),
};

// The AniLibria CDN answers 503 to any request that carries an Origin header,
// so a static build relays playlists and segments through a proxy. The local
// server already resolves remote dubbings to its own /api/play routes, so there
// the URL is played as is. Wrapping an already wrapped URL would send the proxy
// looking for itself, so a second pass is a no-op.
let streamProxy = STREAM_PROXY;

// Lets a page point playback at a local relay while the deployed function is
// still being set up. Neither the server build nor the catalog uses it.
export function setStreamProxy(value) {
  streamProxy = String(value || '').trim();
}

export function proxyStream(url) {
  if (!url || !/^https?:/i.test(url)) return url;
  if (backendMode() !== 'cloud') return url;
  if (!streamProxy) return url;
  // The dubs function hands back links that already point at the relay.
  if (
    url.startsWith(streamProxy) ||
    /\/functions\/v1\/stream\?/.test(url) ||
    /\/api\/stream\?/.test(url)
  ) return url;
  const encoded = btoa(unescape(encodeURIComponent(url)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${streamProxy}${streamProxy.includes('?') ? '&' : '?'}u=${encoded}`;
}
