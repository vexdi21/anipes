import { db } from './db.js';
import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';

const DAY = 86400000;
const catalog = JSON.parse(readFileSync(new URL('./data/catalog.json', import.meta.url), 'utf8'));

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

// The site copy avoids em dashes. Source catalogs use them in titles and
// synopses, so normalize the displayed strings while keeping the facts intact.
const plain = (value) => String(value ?? '').replace(/\s*—\s*/g, ' - ').trim();

/**
 * The catalog is built from Shikimori and AniLibria metadata. Each title keeps
 * its full record in titles.data, while episodes live in their own table so the
 * schedule, progress and notifications can query dates without parsing JSON.
 */
export function seed({ silent = false } = {}) {
  const say = (...args) => { if (!silent) console.log(...args); };
  db.exec('DELETE FROM daily_game; DELETE FROM notification_reads; DELETE FROM comments; DELETE FROM history; DELETE FROM lists; DELETE FROM sessions; DELETE FROM users; DELETE FROM episodes; DELETE FROM titles;');
  db.exec("DELETE FROM sqlite_sequence WHERE name IN ('titles','episodes','users','comments','history');");

  const insertTitle = db.prepare('INSERT INTO titles (slug, data) VALUES (?, ?)');
  const insertEpisode = db.prepare('INSERT INTO episodes (title_id, number, name, aired_at, duration, data) VALUES (?, ?, ?, ?, ?, ?)');
  const idBySlug = new Map();
  const idByShikimori = new Map();

  for (const record of catalog) {
    const { episodesData = [], ...titleData } = record;
    for (const key of ['ru', 'orig', 'ja', 'description', 'studio', 'license', 'ageRating']) {
      if (titleData[key]) titleData[key] = plain(titleData[key]);
    }
    if (Array.isArray(titleData.genres)) titleData.genres = titleData.genres.map(plain);
    const row = insertTitle.run(record.slug, JSON.stringify(titleData));
    const titleId = Number(row.lastInsertRowid);
    idBySlug.set(record.slug, titleId);
    if (record.shikimoriId) idByShikimori.set(record.shikimoriId, titleId);
    for (const episode of episodesData) {
      insertEpisode.run(
        titleId,
        episode.number,
        plain(episode.name) || `Серия ${episode.number}`,
        episode.airedAt,
        episode.duration || record.duration || 24,
        JSON.stringify(episode.data || {})
      );
    }
  }

  const insertUser = db.prepare('INSERT INTO users (email, nickname, password, avatar_hue, created_at) VALUES (?, ?, ?, ?, ?)');
  const demo = insertUser.run('demo@anipes.local', 'kuro_neko', hashPassword('demo1234'), 268, '2025-02-14T10:00:00.000Z');
  const demoId = Number(demo.lastInsertRowid);

  const extra = [
    ['yor.forger@anipes.local', 'yor_forger', 20],
    ['violet.evergard@anipes.local', 'violet', 212],
    ['senpai.noir@anipes.local', 'senpai_noir', 288],
  ];
  const extraIds = extra.map(([email, nickname, hue]) =>
    Number(insertUser.run(email, nickname, hashPassword('demo1234'), hue, '2025-06-01T10:00:00.000Z').lastInsertRowid));

  const insertList = db.prepare('INSERT INTO lists (user_id, title_id, status, score, progress, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insertHistory = db.prepare('INSERT INTO history (user_id, title_id, episode, watched_at) VALUES (?, ?, ?, ?)');
  const insertComment = db.prepare('INSERT INTO comments (title_id, user_id, text, created_at) VALUES (?, ?, ?, ?)');

  // Demo lists point at real Shikimori ids, so they survive catalog rebuilds.
  const wants = [
    [52991, 'watching', 9, 5],
    [59978, 'planned', null, 0],
    [5114, 'completed', 10, 64],
    [9253, 'completed', 10, 24],
    [37521, 'on_hold', 8, 8],
    [49387, 'watching', 8, 5],
    [43608, 'watching', 9, 6],
    [2904, 'planned', null, 0],
    [40748, 'watching', 8, 3],
    [51009, 'watching', 8, 12],
    [63053, 'watching', 8, 3],
    [44511, 'planned', null, 0],
    [30276, 'completed', 8, 12],
  ];

  // The schedule and notifications need at least one show that is airing right
  // now. Pick it from the catalog instead of pinning an id that can go stale.
  const ongoing = catalog
    .filter((t) => t.status === 'ongoing' && idByShikimori.has(t.shikimoriId))
    .map((t) => {
      const eps = (t.episodesData || []).filter((e) => e.airedAt && !e.future);
      const last = eps[eps.length - 1];
      return last ? { t, last } : null;
    })
    .filter((row) => row && (Date.now() - new Date(row.last.airedAt).getTime()) / DAY <= 14)
    .sort((a, b) => (b.t.score || 0) - (a.t.score || 0))[0];
  const ongoingSlot = wants.findIndex(([shikimoriId]) => shikimoriId === 63053);
  if (ongoingSlot !== -1) {
    if (ongoing) wants[ongoingSlot] = [ongoing.t.shikimoriId, 'watching', 8, Math.max(1, ongoing.last.number - 2)];
    else wants.splice(ongoingSlot, 1);
  }

  let listCount = 0;
  for (const [shikimoriId, status, score, progress] of wants) {
    const titleId = idByShikimori.get(shikimoriId);
    if (!titleId) continue;
    const record = catalog.find((t) => t.shikimoriId === shikimoriId);
    const max = Math.max(1, record.episodes || 1);
    const watched = Math.min(progress, max);
    insertList.run(demoId, titleId, status, score, watched, new Date().toISOString());
    for (let ep = 1; ep <= watched; ep += 1) {
      insertHistory.run(demoId, titleId, ep, new Date(Date.now() - (watched - ep) * 2 * DAY - 3600000).toISOString());
    }
    listCount += 1;
  }

  const commentWants = [
    [52991, extraIds[0], 'Тишина в этой истории громче любого саундтрека. Пятая серия до сих пор в голове.'],
    [52991, extraIds[1], 'Смотрю по серии перед сном, как будто читаю книгу. Не хочу, чтобы заканчивалось.'],
    [52991, demoId, 'Фрирен и Химмель, лучшая пара, которой не было. Пересматриваю первый эпизод регулярно.'],
    [40748, extraIds[2], 'Первая серия устроила мне полный слом шаблона. Дальше только лучше.'],
    [40748, extraIds[0], 'Смотрю фоном, но не получается: анимация слишком живая, приходится откладывать дела.'],
    [37521, extraIds[1], 'Винланд хорош не драками, а тем, как персонажи учатся жить после них.'],
    [5114, extraIds[2], 'Братство до сих пор держит планку. Пересматриваю раз в пару лет и нахожу новое.'],
    [9253, extraIds[0], 'После этой истории сложно смотреть что-то про путешествия во времени без сравнений.'],
  ];
  for (const [shikimoriId, userId, text] of commentWants) {
    const titleId = idByShikimori.get(shikimoriId);
    if (!titleId) continue;
    insertComment.run(titleId, userId, text, new Date(Date.now() - Math.random() * 6 * DAY).toISOString());
  }

  const episodeCount = db.prepare('SELECT COUNT(*) AS n FROM episodes').get().n;
  say(`Seeded ${catalog.length} titles, ${episodeCount} episodes, ${listCount} demo list entries.`);
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  seed();
}
