// Dubbing resolver for the static build.
//
// The catalog only carries AniLibria: every other dub lives in the players
// AnimeGO embeds (Kodik and AniBoom). A browser cannot resolve those, and the
// CDNs refuse a request without the player's own Referer, so the work happens
// here and every stream comes back wrapped in the stream relay with a
// signature that lets it skip the relay's host allowlist.
//
//   POST https://<project>.supabase.co/functions/v1/dubs
//   { "title": { "ru": "...", "orig": "..." }, "episode": 1, "dub": "AniDUB" }
//
// Without `dub` the answer only lists the dubbings; with it, streams come too.
// Deploy with: supabase functions deploy dubs --no-verify-jwt

const ANIMEGO = 'https://animego.org';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const STREAM_SECRET = env('ANIPES_STREAM_SECRET') || 'anipes-stream-v1';
const STREAM_BASE =
  env('SUPABASE_URL') || 'https://wfcrovirmariciizosxq.supabase.co';
// Where the relay lives. On Supabase it is the sibling function; on Vercel the
// two entry points sit next to each other under /api, and Vercel publishes its
// own host in the environment, so no domain has to be configured by hand.
const STREAM_ENDPOINT = (() => {
  const explicit = env('STREAM_ENDPOINT');
  if (explicit) return explicit.replace(/\/$/, '');
  const vercel = env('VERCEL_PROJECT_PRODUCTION_URL') || env('VERCEL_URL');
  if (vercel) return `https://${vercel.replace(/\/$/, '')}/api/stream`;
  return `${STREAM_BASE}/functions/v1/stream`;
})();

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
};

const DUBS_TTL = 10 * 60 * 1000;
const RESOLVE_TTL = 10 * 60 * 1000;
// A timeout or an empty answer is often one slow upstream call, not a fact
// about the title. Keep those for half a minute so the retry button means
// something and one bad minute cannot hide every dubbing for the session.
const FAIL_TTL = 30 * 1000;
const TIMEOUT = 18_000;

/* ------------------------------------------------------------------ utils */

function env(name: string): string | undefined {
  const holder = globalThis as unknown as {
    Deno?: { env?: { get(key: string): string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  try {
    if (holder.Deno?.env) return holder.Deno.env.get(name);
  } catch {
    /* Deno without permissions */
  }
  return holder.process?.env?.[name];
}

const encoder = new TextEncoder();

function b64url(value: string): string {
  let binary = '';
  encoder.encode(value).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function norm(value?: string | null): string {
  return (value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^0-9a-zа-я]+/g, '');
}

function similarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const rows = right.length + 1;
  let previous = new Array<number>(rows);
  let current = new Array<number>(rows);
  for (let index = 0; index < rows; index += 1) previous[index] = index;
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

const EXTRA_OK = /^(19|20)\d{2}$|^(tv|ova|ona|movie|film|special|specials|recap)$|^season\d{1,2}$|^\d{1,2}sezon$/;

class Cache {
  private items = new Map<string, { stamp: number; ttl: number; value: unknown }>();
  private ttl: number;

  constructor(ttl: number) {
    this.ttl = ttl;
  }

  get(key: string): unknown {
    const item = this.items.get(key);
    if (!item) return null;
    if (Date.now() - item.stamp > item.ttl) {
      this.items.delete(key);
      return null;
    }
    return item.value;
  }

  set(key: string, value: unknown, ttl = this.ttl): void {
    if (this.items.size > 400) {
      const stale = [...this.items.entries()]
        .sort((a, b) => a[1].stamp - b[1].stamp)
        .slice(0, 100);
      stale.forEach(([name]) => this.items.delete(name));
    }
    this.items.set(key, { stamp: Date.now(), ttl, value });
  }
}

const dubsCache = new Cache(DUBS_TTL);
const resolveCache = new Cache(RESOLVE_TTL);

function failure(message: string): never {
  throw new Error(message);
}

async function request(url: string, init: RequestInit = {}, timeout = TIMEOUT): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const ask = (limit: number) => fetch(url, { ...init, signal: AbortSignal.timeout(limit) });

  try {
    return await ask(timeout);
  } catch (error) {
    // A dropped connection is worth one quick retry. A timeout already ate the
    // whole budget, so retrying it only doubles the wait for the player.
    if (method !== 'GET' || isTimeout(error)) throw error;
    return await ask(Math.round(timeout * 0.75));
  }
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

// Upstream failures used to reach the player as "The operation was aborted due
// to timeout". Say what happened in plain Russian instead.
function friendly(message: string): string {
  return /abort|timeout|fetch failed|network|ECONN|socket/i.test(message)
    ? 'AnimeGO не ответил. Попробуйте ещё раз через минуту.'
    : message;
}

/* --------------------------------------------------------------- signing */

let signKey: Promise<CryptoKey> | null = null;

function key(): Promise<CryptoKey> {
  if (!signKey) {
    signKey = crypto.subtle.importKey(
      'raw',
      encoder.encode(STREAM_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  }
  return signKey;
}

async function evidence(raw: string): Promise<string> {
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await key(), encoder.encode(raw)));
  let binary = '';
  signature.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Wraps a resolved stream in the relay so the browser keeps talking to
// Supabase, and signs it because the CDN host is only known at runtime.
async function relay(url: string, headers: Record<string, string>): Promise<string> {
  const payload: Record<string, string> = { u: url };
  const referer = headers.Referer || headers.referer;
  const origin = headers.Origin || headers.origin;
  const agent = headers['User-Agent'] || headers['user-agent'];
  if (referer) payload.r = referer;
  if (origin) payload.o = origin;
  if (agent) payload.a = agent;

  const raw = b64url(JSON.stringify(payload));
  return `${STREAM_ENDPOINT}?u=${raw}&s=${await evidence(raw)}`;
}

/* --------------------------------------------------------------- AnimeGO */

type AnimeItem = {
  id: string;
  slug: string;
  title: string;
  original?: string | null;
  url: string;
  rating?: string | null;
};

type PlayerLink = {
  player: string;
  label: string;
  embed: string;
  translationId?: string | null;
};

const ITEM_SPLIT = /class="ani-grid__item /;
const ITEM_LINK = /href="(\/anime\/([a-z0-9-]+)-(\d+))"/i;
const ITEM_TITLE = /<a\s+title="([^"]+)"\s+href="\/anime\/[^"]+"/;
const ITEM_IMAGE = /<img[^>]+src="([^"]+)"/;
const ITEM_ORIGINAL = /text-line-clamp"[^>]*>\s*([^<>]{2,120}?)\s*<\/div>/;
const ITEM_RATING = /class="rating-badge[^"]*">\s*([\d.]+)\s*</;
const BUTTON = /<button\b[^>]*>/gi;
const ATTR = /([a-zA-Z0-9-]+)="([^"]*)"/g;
const EPISODE = /data-episode="(\d+)"[^>]*data-episode-number="(\d+)"/gi;
const EPISODE_REVERSED = /data-episode-number="(\d+)"[^>]*data-episode="(\d+)"/gi;

async function search(query: string, limit = 10): Promise<AnimeItem[]> {
  const response = await request(`${ANIMEGO}/search/anime?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
  });
  // AnimeGO answers 5xx to whole address ranges, Supabase among them. That is
  // not a bug in the resolver, so say what actually happened instead of
  // leaking a status code to the player.
  if (response.status >= 500 || response.status === 403) {
    failure('AnimeGO не пускает серверы сайта. Остальные озвучки временно недоступны.');
  }
  if (!response.ok) failure(`Поиск AnimeGO ответил ${response.status}`);
  const body = await response.text();

  const items: AnimeItem[] = [];
  for (const chunk of body.split(ITEM_SPLIT).slice(1)) {
    const link = chunk.match(ITEM_LINK);
    const title = chunk.match(ITEM_TITLE);
    if (!link || !title) continue;
    const original = chunk.match(ITEM_ORIGINAL);
    const image = chunk.match(ITEM_IMAGE);
    const rating = chunk.match(ITEM_RATING);
    items.push({
      id: link[3],
      slug: link[2],
      title: unescapeHtml(title[1]),
      original: original ? unescapeHtml(original[1]) : null,
      url: ANIMEGO + link[1],
      rating: rating ? rating[1] : null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

function score(item: AnimeItem, queries: string[], original?: string | null): number {
  const candidates = [item.title, item.original || '', item.slug.replace(/-/g, ' ')];
  const targets = [...queries, original || ''].filter(Boolean) as string[];
  let best = 0;
  for (const candidate of candidates) {
    const left = norm(candidate);
    for (const target of targets) {
      const right = norm(target);
      if (!left || !right) continue;
      let ratio = similarity(left, right);
      if (left === right) {
        ratio = 1;
      } else if (left.startsWith(right) || right.startsWith(left)) {
        const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
        const extra = longer.slice(shorter.length);
        ratio = EXTRA_OK.test(extra) ? 0.9 : Math.min(ratio, 0.5);
      }
      best = Math.max(best, ratio);
    }
  }
  return Math.round(best * 1000) / 1000;
}

function isPartOf(item: AnimeItem, title: Title): boolean {
  const targets = [norm(title.ru), norm(title.original), norm(title.orig)].filter((value) => value.length >= 4);
  for (const candidate of [norm(item.title), norm(item.original)]) {
    if (candidate.length < 4) continue;
    for (const target of targets) {
      if (candidate !== target && (candidate.startsWith(target) || target.startsWith(candidate))) return true;
    }
  }
  return false;
}

async function findAnime(title: Title): Promise<{ item: AnimeItem | null; note: string | null }> {
  const queries = [...new Set([title.ru, title.original, title.orig].filter(Boolean) as string[])];
  const collected = new Map<string, AnimeItem>();
  let lastError: string | null = null;

  // Three searches one after another used to add up to more than the browser
  // was willing to wait. They are independent, so ask all of them at once.
  const answers = await Promise.allSettled(queries.map((query) => search(query)));
  answers.forEach((answer) => {
    if (answer.status === 'fulfilled') {
      for (const item of answer.value) {
        if (!collected.has(item.id)) collected.set(item.id, item);
      }
    } else {
      lastError = answer.reason instanceof Error ? answer.reason.message : String(answer.reason);
    }
  });

  const ranked = [...collected.values()].sort((a, b) => score(b, queries, title.original) - score(a, queries, title.original));
  if (!ranked.length) return { item: null, note: lastError ? friendly(lastError) : 'Поиск AnimeGO не вернул результатов' };

  const best = ranked[0];
  if (score(best, queries, title.original) < 0.55) {
    const related = ranked.find((item) => isPartOf(item, title));
    return {
      item: null,
      note: related
        ? `AnimeGO знает только другую часть: ${related.title}`
        : 'AnimeGO не нашёл этот тайтл по названию',
    };
  }
  return { item: best, note: null };
}

async function playerHtml(url: string): Promise<string> {
  const response = await request(url, {
    headers: {
      'User-Agent': USER_AGENT,
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${ANIMEGO}/`,
      Accept: 'application/json, text/javascript, */*; q=0.01',
    },
  });
  if (response.status === 403 || response.status === 503) failure(`AnimeGO ответил ${response.status} на запрос плеера`);
  if (response.status === 404) failure('Плеер AnimeGO не найден');
  if (!response.ok) failure(`AnimeGO ответил ${response.status} на запрос плеера`);
  let data: { data?: { content?: string } };
  try {
    data = await response.json();
  } catch {
    failure('AnimeGO вернул не JSON вместо плеера');
  }
  const content = data?.data?.content;
  if (!content) failure('AnimeGO вернул плеер без содержимого');
  return unescapeHtml(content);
}

async function episodeMap(animeId: string): Promise<Map<number, string>> {
  const content = await playerHtml(`${ANIMEGO}/player/${animeId}`);
  const episodes = new Map<number, string>();
  for (const match of content.matchAll(EPISODE)) {
    episodes.set(Number(match[2]), `${ANIMEGO}/player/videos/${match[1]}`);
  }
  for (const match of content.matchAll(EPISODE_REVERSED)) {
    if (!episodes.has(Number(match[1]))) episodes.set(Number(match[1]), `${ANIMEGO}/player/videos/${match[2]}`);
  }
  return episodes;
}

async function players(animeId: string, episode: number): Promise<PlayerLink[]> {
  let url = `${ANIMEGO}/player/${animeId}`;
  if (episode !== 1) {
    const episodes = await episodeMap(animeId);
    const target = episodes.get(episode);
    if (!target) failure(`У AnimeGO нет серии ${episode}`);
    url = target;
  }

  const content = await playerHtml(url);
  const links: PlayerLink[] = [];
  for (const tag of content.match(BUTTON) || []) {
    const attrs: Record<string, string> = {};
    for (const match of tag.matchAll(ATTR)) attrs[match[1]] = match[2];
    let embed = attrs['data-player'];
    const label = attrs['data-translation-title'];
    if (!embed || !label) continue;
    if (embed.startsWith('//')) embed = `https:${embed}`;
    links.push({
      player: attrs['data-provider-title'] || 'unknown',
      label: unescapeHtml(label).replace(' (ошибка)', '').trim(),
      embed: unescapeHtml(embed),
      translationId: attrs['data-ptranslation'] || null,
    });
  }
  if (!links.length) failure(`AnimeGO не отдал плееров для серии ${episode}`);
  return links;
}

/* --------------------------------------------------------------- players */

type Stream = {
  url: string;
  kind: 'hls' | 'mp4';
  quality: number;
  headers: Record<string, string>;
};

type Provider = {
  player: string;
  label: string;
  streams: Stream[];
  error: string | null;
};

const LABELS: Record<string, string> = { kodik: 'Kodik', aniboom: 'AniBoom', cvh: 'CVH' };

function asInt(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
}

function forceHttps(url: string): string {
  return url.startsWith('//') ? `https:${url}` : url;
}

function absolute(base: string, path: string): string {
  const url = new URL(base);
  return `${url.protocol}//${url.host}${path}`;
}

/* -- Kodik ---------------------------------------------------------------- */

const URL_PARAMS = /urlParams\s*=\s*'(\{.*?\})'/s;
const URL_PARAMS_DQ = /urlParams\s*=\s*"(\{.*?\})"/s;
const V_INFO = /\.(type|hash|id)\s*=\s*['"]([^'"]+)['"]/g;
const PLAYER_SCRIPT = /["'](\/assets\/js\/app\.player[^"']+\.js)["']/;
const ANY_SCRIPT = /<script[^>]+src=["'](\/assets\/js\/[^"']+\.js)["']/;
const AJAX_URL = /url:\s*atob\(["']([^"']+)["']\)/;
const MANIFEST_SUFFIX = ':hls:manifest.m3u8';

function caesar(value: string, shift: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return value.replace(/[a-z]/gi, (char) => {
    const upper = char.toUpperCase();
    const index = alphabet.indexOf(upper);
    if (index === -1) return char;
    const moved = alphabet[(index + shift) % 26];
    return char === char.toLowerCase() ? moved.toLowerCase() : moved;
  });
}

function decodeKodikLink(value: string): string {
  for (let shift = 0; shift < 26; shift += 1) {
    try {
      const padded = caesar(value, shift).replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
      if (decoded.startsWith('//') || decoded.startsWith('http')) return decoded;
    } catch {
      /* the wrong shift simply does not decode */
    }
  }
  return value;
}

async function resolveKodik(embed: string): Promise<Stream[]> {
  const url = forceHttps(embed.trim());
  const page = await request(url, { headers: { 'User-Agent': USER_AGENT, Referer: `${ANIMEGO}/` } });
  if (!page.ok) failure(`Kodik ответил ${page.status} на страницу плеера`);
  const text = await page.text();

  const rawParams = (text.match(URL_PARAMS) || text.match(URL_PARAMS_DQ) || [])[1];
  if (!rawParams) failure('Kodik не отдал urlParams');
  let params: Record<string, string>;
  try {
    params = JSON.parse(rawParams);
  } catch {
    failure('Kodik отдал urlParams, которые не разбираются как JSON');
  }

  const video: Record<string, string> = {};
  for (const match of text.matchAll(V_INFO)) {
    if (!(match[1] in video)) video[match[1]] = match[2];
  }
  if (!video.type || !video.hash || !video.id) failure('Kodik не отдал данные видео');

  const scriptPath = (text.match(PLAYER_SCRIPT) || text.match(ANY_SCRIPT) || [])[1];
  if (!scriptPath) failure('Kodik не отдал адрес скрипта плеера');

  const scriptResponse = await request(absolute(url, scriptPath), {
    headers: { 'User-Agent': USER_AGENT, Referer: url },
  });
  if (!scriptResponse.ok) failure(`Kodik ответил ${scriptResponse.status} на скрипт плеера`);
  const encoded = (await scriptResponse.text()).match(AJAX_URL)?.[1];
  if (!encoded) failure('Скрипт Kodik не содержит адрес запроса');
  let postPath = '';
  try {
    postPath = atob(encoded);
  } catch {
    failure('Адрес запроса Kodik не декодируется');
  }
  if (!postPath.startsWith('/')) failure('Адрес запроса Kodik выглядит неожиданно');

  for (const field of ['d', 'd_sign', 'pd', 'pd_sign', 'ref_sign']) {
    if (!params[field]) failure(`Kodik не отдал поле ${field}`);
  }

  const form = new URLSearchParams({
    hash: video.hash,
    id: video.id,
    type: video.type,
    d: params.d,
    d_sign: params.d_sign,
    pd: params.pd,
    pd_sign: params.pd_sign,
    ref: decodeURIComponent(params.ref || ''),
    ref_sign: params.ref_sign,
    bad_user: 'true',
    cdn_is_working: 'true',
  });

  const site = new URL(url);
  const answer = await request(absolute(url, postPath), {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: url,
      Origin: `${site.protocol}//${site.host}`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/javascript, */*; q=0.01',
    },
    body: form.toString(),
  });
  if (!answer.ok) failure(`Kodik ответил ${answer.status} на запрос ссылок`);

  let data: { links?: Record<string, Array<{ src?: string }>>; error?: string };
  try {
    data = await answer.json();
  } catch {
    failure('Kodik вернул не JSON на запрос ссылок');
  }
  if (data?.error) failure(`Kodik вернул ошибку: ${data.error}`);
  const links = data?.links || {};
  const headers = { Referer: 'https://kodikplayer.com/', 'User-Agent': USER_AGENT };
  const streams: Stream[] = [];

  for (const qualityKey of Object.keys(links).sort((a, b) => asInt(a) - asInt(b))) {
    const variant = (links[qualityKey] || []).find((item) => item?.src);
    if (!variant?.src) continue;
    let link = decodeKodikLink(variant.src);
    if (!link.startsWith('http')) link = forceHttps(link);
    streams.push({ url: link, kind: 'hls', quality: asInt(qualityKey), headers });
    if (link.endsWith(MANIFEST_SUFFIX)) {
      streams.push({ url: link.slice(0, -MANIFEST_SUFFIX.length), kind: 'mp4', quality: asInt(qualityKey), headers });
    }
  }

  if (!streams.length) failure('Kodik вернул пустой список ссылок');
  return streams;
}

/* -- AniBoom --------------------------------------------------------------- */

const VIDEO_TAG = /<video[^>]*\bdata-parameters="([^"]+)"/i;

function variantStreams(master: string, base: string, headers: Record<string, string>): Stream[] {
  const variants: Stream[] = [];
  const lines = master.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const uri = (lines[index + 1] || '').trim();
    if (!uri || uri.startsWith('#')) continue;
    const resolution = line.match(/RESOLUTION=(\d+)x(\d+)/);
    const quality = resolution ? asInt(resolution[2]) : 0;
    variants.push({
      url: new URL(uri, base).toString(),
      kind: 'hls',
      quality: quality >= 240 ? quality : 0,
      headers,
    });
  }
  return variants;
}

async function resolveAniBoom(embed: string): Promise<Stream[]> {
  const url = embed.trim();
  const page = await request(url, { headers: { 'User-Agent': USER_AGENT, Referer: `${ANIMEGO}/` } });
  if (!page.ok) failure(`AniBoom ответил ${page.status} на страницу плеера`);
  const body = await page.text();
  const raw = body.match(VIDEO_TAG)?.[1];
  if (!raw) {
    if (body.includes('не доступно') || body.includes('video-error')) failure('AniBoom не отдаёт видео');
    failure('На странице AniBoom нет данных плеера');
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(unescapeHtml(raw));
  } catch {
    failure('AniBoom отдал данные плеера, которые не разбираются как JSON');
  }

  const headers = { Referer: 'https://aniboom.one/', Origin: 'https://aniboom.one', 'User-Agent': USER_AGENT };
  const readSrc = (value: unknown): string | null => {
    if (!value) return null;
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return typeof parsed === 'string' ? parsed : parsed?.src || null;
      } catch {
        return value.startsWith('http') ? value : null;
      }
    }
    if (typeof value === 'object') return (value as { src?: string }).src || null;
    return null;
  };

  const master = readSrc(data.hls) || readSrc(data.fallbackHls);
  if (!master) failure('AniBoom не отдал HLS');
  const streams: Stream[] = [];
  const response = await request(master, { headers });
  if (response.ok) streams.push(...variantStreams(await response.text(), master, headers));
  if (!streams.length) streams.push({ url: master, kind: 'hls', quality: 0, headers });
  return streams;
}

/* ---------------------------------------------------------------- engine */

const PLAYERS = new Map<string, (embed: string) => Promise<Stream[]>>([
  ['Kodik', resolveKodik],
  ['AniBoom', resolveAniBoom],
]);

function groupLinks(links: PlayerLink[]): Array<{ name: string; providers: string[] }> {
  const groups = new Map<string, { name: string; providers: string[] }>();
  for (const link of links) {
    const name = (link.label || 'Без озвучки').trim();
    if (/субтит|subtitle|\bsub\b/i.test(name)) continue;
    const group = groups.get(name) || { name, providers: [] };
    if (!group.providers.includes(link.player)) group.providers.push(link.player);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => {
    const left = a.name.toLowerCase() === 'anilibria' ? 0 : 1;
    const right = b.name.toLowerCase() === 'anilibria' ? 0 : 1;
    return left - right || a.name.localeCompare(b.name, 'ru');
  });
}

function dubKey(value?: string | null): string {
  let text = norm(value);
  for (const suffix of ['tv', 'studio', 'studia', 'official']) {
    if (text.endsWith(suffix)) text = text.slice(0, -suffix.length);
  }
  return text;
}

async function resolveLinks(links: PlayerLink[], dub: string): Promise<Provider[]> {
  const selected = links.filter((link) => dubKey(link.label) === dubKey(dub));
  const usable = selected.filter((link) => PLAYERS.has(link.player));
  const providers: Provider[] = selected
    .filter((link) => !PLAYERS.has(link.player))
    .map((link) => ({
      player: link.player,
      label: LABELS[link.player.toLowerCase()] || link.player,
      streams: [],
      error: 'Этот плеер в облачной версии пока не разбирается',
    }));

  const results = await Promise.allSettled(
    usable.map(async (link) => {
      const streams = await PLAYERS.get(link.player)!(link.embed);
      return {
        player: link.player,
        label: LABELS[link.player.toLowerCase()] || link.player,
        streams,
        error: null,
      } satisfies Provider;
    }),
  );

  results.forEach((result, index) => {
    const link = usable[index];
    if (result.status === 'fulfilled') {
      providers.push(result.value);
    } else {
      providers.push({
        player: link.player,
        label: LABELS[link.player.toLowerCase()] || link.player,
        streams: [],
        error: (result.reason instanceof Error ? result.reason.message : String(result.reason)).slice(0, 180),
      });
    }
  });

  providers.sort((a, b) => Number(!a.streams.length) - Number(!b.streams.length));
  return providers;
}

type Title = { ru?: string; orig?: string; original?: string };

type Payload = { title?: Title; episode?: number; dub?: string };

const inflight = new Map<string, Promise<Record<string, unknown>>>();

async function handleDubs(payload: Payload) {
  const title: Title = {
    ru: payload.title?.ru || '',
    original: payload.title?.original || payload.title?.orig || '',
    orig: payload.title?.orig || '',
  };
  const episode = Math.max(1, asInt(payload.episode) || 1);
  const dub = (payload.dub || '').trim();

  const key = `${dubKey(title.ru)}|${dubKey(title.original)}|${episode}|${dubKey(dub)}`;
  const cached = resolveCache.get(key) || dubsCache.get(key);
  if (cached) return cached as Record<string, unknown>;

  // The player asks for the list and the current dubbing at nearly the same
  // time, and a retry can overlap the first try. Share one resolution instead
  // of hammering AnimeGO twice.
  const pending = inflight.get(key);
  if (pending) return await pending;

  const task = resolveDubs(payload, title, episode, dub, key);
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

async function resolveDubs(
  payload: Payload,
  title: Title,
  episode: number,
  dub: string,
  key: string,
): Promise<Record<string, unknown>> {
  const { item, note } = await findAnime(title);
  if (!item) {
    const result = { ok: true, found: false, episode, match: null, dubs: [], providers: [], note };
    dubsCache.set(key, result, FAIL_TTL);
    return result;
  }

  const match = { id: item.id, slug: item.slug, title: item.title, originalTitle: item.original || null, url: item.url, rating: item.rating || null };

  let links: PlayerLink[];
  try {
    links = await players(item.id, episode);
  } catch (error) {
    // If this title was resolved a few minutes ago, a network blip should not
    // wipe the dubbing list the player already showed.
    const listed = dubsCache.get(`${dubKey(title.ru)}|${dubKey(title.original)}|${episode}|`);
    const dubs = Array.isArray((listed as { dubs?: unknown })?.dubs)
      ? (listed as { dubs: Array<{ name: string; providers: string[] }> }).dubs
      : [];
    const result = {
      ok: true,
      found: true,
      episode,
      match,
      dubs,
      providers: [],
      note: dubs.length
        ? 'AnimeGO отвечает нестабильно, показываю последний удачный список озвучек.'
        : friendly(error instanceof Error ? error.message : 'У AnimeGO нет плееров для этой серии'),
    };
    dubsCache.set(key, result, FAIL_TTL);
    return result;
  }

  const dubs = groupLinks(links);
  if (!dub) {
    const result = { ok: true, found: true, episode, match, dubs, providers: dubs.flatMap((entry) => entry.providers), note: null };
    dubsCache.set(key, result);
    return result;
  }

  if (!dubs.some((entry) => dubKey(entry.name) === dubKey(dub))) {
    const result = { ok: true, found: true, episode, match, dubs, providers: [], note: 'У AnimeGO нет такой озвучки для этой серии' };
    resolveCache.set(key, result);
    return result;
  }

  const providers = await resolveLinks(links, dub);
  const relayed = await Promise.all(
    providers.map(async (provider) => ({
      player: provider.player,
      label: provider.label,
      error: provider.error,
      streams: await Promise.all(
        provider.streams.map(async (stream) => ({
          url: await relay(stream.url, stream.headers),
          kind: stream.kind,
          quality: stream.quality,
        })),
      ),
    })),
  );

  const found = relayed.some((provider) => provider.streams.length);
  const result = {
    ok: true,
    found: true,
    episode,
    match,
    dubs,
    dub,
    providers: relayed,
    note: found ? null : 'Плееры не отдали поток для этой озвучки',
  };
  if (found) resolveCache.set(key, result);
  else resolveCache.set(key, result, FAIL_TTL);
  return result;
}

export async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Метод не поддерживается' }), {
      status: 405,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  let payload: Payload;
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }

  try {
    const result = await handleDubs(payload);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ ok: false, error: message.slice(0, 220) }), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}

const runtime = globalThis as unknown as { Deno?: { serve(handler: (request: Request) => Promise<Response>): void } };
if (runtime.Deno) runtime.Deno.serve(handle);
