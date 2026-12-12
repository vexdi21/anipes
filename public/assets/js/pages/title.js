import { api, proxyStream, backendMode } from '../api.js?v=20261212-29';
import { openAuth } from '../auth.js?v=20261212-29';
import { entryFor, setEntry, store, progressLabel } from '../store.js?v=20261212-29';
import { posterURI } from '../poster.js?v=20261212-29';
import { bindRowNav, rowHTML } from '../components.js?v=20261212-29';
import { enhancePlayerSelects, syncSelect } from '../dropdown.js?v=20261212-29';
import {
  avatarHTML,
  esc,
  formatDate,
  formatDuration,
  formatTime,
  icon,
  listStatuses,
  plural,
  releaseStatus,
  seasonLabel,
  statusLabel,
  toast,
  typeLabel,
} from '../ui.js?v=20261212-29';

const STAR_COUNT = 10;
const SOURCE_LABELS = {
  shikimori: 'Shikimori',
  mal: 'MyAnimeList',
  local: 'AniLibria',
};

const dubKey = (name) => String(name || '')
  .toLowerCase()
  .replace(/ё/g, 'е')
  .replace(/\s*\([^)]*\)/g, '')
  .replace(/[^0-9a-zа-я]+/g, '')
  .replace(/(tv|official|online)$/, '');

const sameDub = (left, right) => Boolean(dubKey(left)) && dubKey(left) === dubKey(right);

const toSourceMap = (raw) => {
  const map = {};
  Object.entries(raw || {}).forEach(([quality, value]) => {
    if (!value) return;
    map[quality] = typeof value === 'string' ? { url: value, kind: 'hls' } : value;
  });
  return map;
};

const qualityText = (value) => (Number(value) ? `${value}p` : 'авто');

function parseHashQuery() {
  const hash = location.hash.replace(/^#/, '');
  return new URLSearchParams(hash.split('?')[1] || '');
}

function scoreStars(score) {
  return Array.from({ length: STAR_COUNT }, (_, i) => {
    const value = i + 1;
    return `<button class="star-btn ${score && value <= score ? 'is-on' : ''}" type="button" data-score="${value}" aria-label="Оценка ${value} из 10" aria-pressed="${Boolean(score && value === score)}">${icon('star', 18)}</button>`;
  }).join('');
}

function trackHTML(entry, total) {
  if (!entry) return '';
  const progress = Math.min(entry.progress || 0, total);
  const pct = total ? Math.round((progress / total) * 100) : 0;
  const done = progress >= total;
  return `
    <div class="track-strip" data-track>
      <span class="track-label">${esc(statusLabel[entry.status] || '')} <span>· ${progress}/${total} ${plural(total, 'серия', 'серии', 'серий')}</span></span>
      ${entry.status === 'planned' ? '<span class="badge">Без прогресса</span>' : ''}
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${progress}" aria-label="Прогресс просмотра"><span style="width:${pct}%"></span></div>
      ${!done
        ? `<button class="btn btn--primary btn--sm" type="button" data-continue>${icon('play', 14)} Продолжить с ${progress + 1} серии</button>`
        : `<span class="badge badge--done">Просмотрено</span>`}
    </div>`;
}

function ratingPill(title, source) {
  const rating = title.ratings?.[source];
  if (!rating?.score) return '';
  const label = SOURCE_LABELS[source];
  const votes = rating.votes ? `${Number(rating.votes).toLocaleString('ru-RU')} оценок` : 'без числа оценок';
  const href = rating.url || (source === 'shikimori' ? title.external?.shikimori : source === 'mal' ? title.external?.mal : title.external?.anilibria);
  const inner = `<span class="rating-pill-label">${esc(label)}</span><b>${Number(rating.score).toFixed(2)}</b>`;
  return href
    ? `<a class="rating-pill rating-pill--${source}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(`${label}: ${votes}`)}">${inner}</a>`
    : `<span class="rating-pill rating-pill--${source}" title="${esc(`${label}: ${votes}`)}">${inner}</span>`;
}

function ratingPills(title) {
  return ['shikimori', 'mal', 'local'].map((source) => ratingPill(title, source)).filter(Boolean).join('');
}

function factsHTML(title) {
  const status = releaseStatus[title.status] || releaseStatus.completed;
  const mal = title.ratings?.mal;
  const rows = [
    ['Студия', esc(title.studio)],
    ['Год', title.year || ''],
    ['Сезон', esc(seasonLabel[title.season] || '')],
    ['Тип', esc(typeLabel[title.type] || '')],
    ['Серий', title.episodes],
    ['Статус', esc(status.label)],
    ['Длительность', esc(formatDuration(title.duration))],
    ['Жанры', esc(title.genres.join(', '))],
  ];
  if (title.ageRating) rows.push(['Возраст', esc(title.ageRating)]);
  if (mal?.rank) rows.push(['Ранг MAL', `#${Number(mal.rank).toLocaleString('ru-RU')}`]);
  if (mal?.members) rows.push(['Участников MAL', Number(mal.members).toLocaleString('ru-RU')]);
  if (title.license) rows.push(['Лицензия', esc(title.license)]);
  return `
    <dl class="facts">
      ${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}
    </dl>`;
}

function sourceLinksHTML(title) {
  const external = title.external || {};
  const links = [
    ['Shikimori', external.shikimori, title.ratings?.shikimori?.score],
    ['MyAnimeList', external.mal, title.ratings?.mal?.score],
    ['AniLibria', external.anilibria, title.ratings?.local?.score],
  ].filter(([, href]) => href);
  if (!links.length) return '';
  return `
    <div class="source-list">
      ${links.map(([label, href, score]) => `
        <a class="source-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">
          <span>${esc(label)}</span>
          <b>${score ? Number(score).toFixed(2) : 'открыть'} ${icon('arrow-right', 12)}</b>
        </a>`).join('')}
    </div>`;
}

function dubbingNote() {
  return backendMode() === 'cloud'
    ? 'AniLibria идёт из каталога через защищённый прокси. Остальные озвучки ищутся на AnimeGO и играются через Kodik или AniBoom, тоже через прокси.'
    : 'Озвучки и источники приходят из плеера AnimeGO через anime-dl-core по выбранной серии. AniLibria играет напрямую, остальные варианты появляются, только если у плеера есть эта серия.';
}

function detailsSkeleton() {
  return `
    <div class="wrap page">
      <div class="skeleton skeleton-line" style="width:220px;margin:26px 0 16px"></div>
      <div class="skeleton" style="height:clamp(360px,36vw,460px);border-radius:28px"></div>
      <div class="section" style="display:grid;gap:12px">
        <div class="skeleton skeleton-line" style="height:28px;width:280px"></div>
        <div class="skeleton" style="height:420px;border-radius:16px"></div>
      </div>
    </div>`;
}

export async function renderTitle(root, params) {
  const slug = params.slug;
  root.innerHTML = detailsSkeleton();

  let data;
  try {
    data = await api.title(slug);
  } catch (error) {
    document.title = 'Тайтл не найден · AniPes';
    root.innerHTML = `
      <div class="wrap page" style="padding-top:32px">
        <div class="error-panel">
          <h2>Тайтл не открылся</h2>
          <p>${esc(error.message)}</p>
          <a class="btn btn--primary" href="#/catalog" style="margin-top:16px">Вернуться в каталог</a>
        </div>
      </div>`;
    return null;
  }

  const { title, episodes, similar, comments } = data;
  const total = title.episodes;
  let entry = data.entry || entryFor(slug);
  if (entry) setEntry(slug, entry);

  document.title = `${title.ru} · AniPes`;
  document.querySelector('meta[name="description"]')?.setAttribute('content', `${title.ru} (${title.orig}): описание, серии, озвучки, рейтинги Shikimori и MyAnimeList на AniPes.`);

  const aired = episodes.filter((e) => !e.future);
  const query = parseHashQuery();
  const requestedEp = Number(query.get('ep')) || null;
  const stored = readStoredPlayer();
  const progress = entry?.progress || 0;
  let currentEp = requestedEp && episodes.some((e) => e.number === requestedEp && !e.future)
    ? requestedEp
    : progress > 0 && progress < total
      ? progress + 1
      : progress >= total
        ? (aired.at(-1)?.number || total)
        : aired[0]?.number || 1;
  const initialEpisode = episodes.find((e) => e.number === currentEp) || episodes[0] || { sources: {}, duration: title.duration };
  let dubbings = Object.keys(toSourceMap(initialEpisode.sources)).length
    ? [{ name: 'AniLibria', available: true, remote: [] }]
    : [];
  let currentDub = stored.dub || dubbings[0]?.name || 'AniLibria';
  let currentProvider = 'anilibria';
  let remoteError = null;
  let playerOptions = [];
  let streamRequest = 0;
  let dubsRequest = 0;
  let bootstrapped = false;
  let currentSource = 'anilibria';
  let playing = false;
  let watched = new Set(episodes.filter((e) => e.watched).map((e) => e.number));
  const notified = new Set();
  let currentTime = 0;
  let pendingResume = 0;
  let hls = null;
  let saveTick = 0;

  const watchTarget = initialEpisode;
  let activeSources = toSourceMap(watchTarget.sources);
  const availableQualities = () => Object.keys(activeSources)
    .map(Number)
    .filter((q) => q > 0)
    .sort((a, b) => b - a);
  let quality = Number(stored.quality) && availableQualities().includes(Number(stored.quality))
    ? Number(stored.quality)
    : availableQualities().includes(720) ? 720 : availableQualities()[0] || 0;
  let speed = Number(stored.speed) || 1;
  let volume = Math.min(1, Math.max(0, Number(stored.volume ?? 1)));
  let muted = Boolean(stored.muted);
  let autoSkipOp = Boolean(stored.autoOp);
  let autoSkipEd = Boolean(stored.autoEd);
  let duration = (watchTarget.duration || title.duration) * 60;
  let holdTimer = 0;
  let holding = false;
  let suppressClick = false;
  let tapTimer = 0;
  let lastTapAt = 0;
  let lastTapX = 0;
  let controlsTimer = 0;
  let pickerOpen = false;
  let skipMode = null;
  let autoOpDone = false;
  let autoEdDone = false;
  let gestureTimer = 0;
  const status = releaseStatus[title.status] || releaseStatus.completed;
  const hasTrailer = Boolean(title.trailer?.youtubeId || title.trailer?.url);
  const descLong = (title.description || '').length > 260;
  const activeTab = query.get('tab') === 'comments' ? 'comments' : query.get('tab') === 'about' ? 'about' : 'episodes';

  const commentsHTML = (items) => items.length
    ? items.map((comment) => `
        <article class="comment">
          ${avatarHTML({ nickname: comment.author.nickname, avatarHue: comment.author.avatarHue })}
          <div>
            <div class="comment-head">
              <b>${esc(comment.author.nickname)}</b>
              <time datetime="${esc(comment.createdAt)}">${esc(formatDate(comment.createdAt, { year: true }))}</time>
            </div>
            <p>${esc(comment.text)}</p>
          </div>
        </article>`).join('')
    : `<div class="empty">
        <div class="empty-icon" aria-hidden="true">${icon('layers', 22)}</div>
        <h3>Пока без комментариев</h3>
        <p>Начните разговор: что думаете о сериале, какой эпизод зацепил, кому советуете.</p>
      </div>`;

  const qualityOptions = () => {
    const list = availableQualities();
    if (!list.length && activeSources[0]) list.push(0);
    return list
      .map((q) => `<option value="${q}" ${q === quality ? 'selected' : ''}>${qualityText(q)}</option>`)
      .join('') || '<option value="">нет потока</option>';
  };

  const speedOptions = () => [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
    .map((value) => `<option value="${value}" ${Number(value) === speed ? 'selected' : ''}>${value}x</option>`)
    .join('');

  const episodeOptions = () => episodes.map((ep) => (
    `<option value="${ep.number}" ${ep.number === currentEp ? 'selected' : ''} ${ep.future ? 'disabled' : ''}>${ep.number}${ep.future ? ' · скоро' : ''}</option>`
  )).join('');

  playerOptions = Object.keys(activeSources).length
    ? [{ id: 'anilibria', label: 'AniLibria', sources: activeSources }]
    : [];

  const dubAvailable = (dub) => Boolean(dub.available || dub.remote?.length);

  const sourceTabsHTML = () => [
    ...playerOptions.map((provider) => `<button class="player-source" type="button" data-source="${esc(provider.id)}" aria-pressed="${provider.id === currentSource}">${esc(provider.label)}</button>`),
    hasTrailer ? `<button class="player-source" type="button" data-source="trailer" aria-pressed="${currentSource === 'trailer'}">Трейлер</button>` : '',
  ].join('');

  const sourceSelectHTML = () => {
    const options = playerOptions.map((provider) => (
      `<option value="${esc(provider.id)}" ${provider.id === currentSource ? 'selected' : ''}>${esc(provider.label)}</option>`
    ));
    if (hasTrailer) {
      options.push(`<option value="trailer" ${currentSource === 'trailer' ? 'selected' : ''}>Трейлер</option>`);
    }
    return options.join('') || '<option value="">нет источника</option>';
  };

  const dubSelectHTML = () => dubbings.length
    ? dubbings.map((dub) => {
      const available = dubAvailable(dub);
      const providers = (dub.remote?.length ? dub.remote : available ? ['AniLibria'] : []).join(', ');
      return `<option value="${esc(dub.name)}" ${sameDub(dub.name, currentDub) ? 'selected' : ''} ${available ? '' : 'disabled'} title="${esc(`${dub.name}. Потоки: ${providers}`)}">${esc(dub.name)}${available ? '' : ' · нет потока'}</option>`;
    }).join('')
    : '<option value="">ищем озвучки…</option>';

  const dubListHTML = () => dubbings.map((dub) => {
    const available = dubAvailable(dub);
    const providers = (dub.remote?.length ? dub.remote : dub.available ? ['AniLibria'] : []).join(', ');
    return `<button class="dub-chip ${available ? '' : 'is-unavailable'}" type="button" data-dub="${esc(dub.name)}" data-available="${available ? '1' : '0'}" aria-pressed="${sameDub(dub.name, currentDub)}" ${available ? '' : 'disabled'} title="${available ? esc(`${dub.name}. Потоки: ${providers}`) : esc(`${dub.name}: поток не найден`)}"><span class="dub-dot"></span>${esc(dub.name)}</button>`;
  }).join('');

  const aboutDubsHTML = () => dubbings.map((dub) => {
    const available = dubAvailable(dub);
    const providers = dub.remote?.length ? dub.remote.join(', ') : available && !sameDub(dub.name, 'AniLibria') ? 'AniLibria' : '';
    return `<span class="chip chip--static ${available ? '' : 'is-unavailable'}"><span class="dub-dot"></span>${esc(dub.name)}${available && providers ? ` · ${esc(providers)}` : available ? '' : ' · нет потока'}</span>`;
  }).join('');

  root.innerHTML = `
    <div class="wrap page">
      <nav class="breadcrumbs" aria-label="Хлебные крошки">
        <a href="#/">Главная</a> ${icon('chevron-right', 12)}
        <a href="#/catalog">Каталог</a> ${icon('chevron-right', 12)}
        <span aria-current="page">${esc(title.ru)}</span>
      </nav>

      <section class="title-hero" aria-labelledby="title-name">
        <div class="title-hero-bg ${title.backdrop ? '' : 'is-fallback'}" aria-hidden="true">
          <img src="${posterURI(title, 'hero')}" alt="" width="1600" height="900" fetchpriority="high">
        </div>
        <div class="title-poster">
          <img src="${posterURI(title)}" alt="Постер «${esc(title.ru)}»" width="400" height="600">
        </div>
        <div class="title-info">
          <div class="title-kicker">
            <span>${esc(typeLabel[title.type] || '')}</span>
            <span class="sep" aria-hidden="true">·</span>
            <span>${esc(seasonLabel[title.season] || '')} ${title.year}</span>
            <span class="badge ${status.cls}">${esc(status.label)}</span>
          </div>
          <h1 id="title-name">${esc(title.ru)}</h1>
          <p class="title-orig">${esc(title.orig)} <span aria-hidden="true">·</span> <span lang="ja">${esc(title.ja)}</span></p>
          <div class="title-meta">
            ${ratingPills(title)}
            <span>${total} ${plural(total, 'серия', 'серии', 'серий')}</span>
            <span>${esc(formatDuration(title.duration))}</span>
            <span>${esc(title.studio)}</span>
          </div>
          <div class="title-genres">
            ${title.genres.map((g) => `<a class="chip" href="#/catalog?genre=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}
          </div>
          <p class="title-desc" data-desc>${esc(title.description)}</p>
          ${descLong ? `<button class="desc-toggle" type="button" data-desc-toggle>Читать дальше</button>` : ''}
          <div class="title-actions">
            <button class="btn btn--primary" type="button" data-watch>${icon('play', 15)} Смотреть</button>
            <div class="status-picker" role="group" aria-label="Статус просмотра">
              ${listStatuses.map((s) => `<button class="status-btn" type="button" data-status="${s.key}" aria-pressed="${entry?.status === s.key}">${icon(s.icon, 15)} ${s.label}</button>`).join('')}
            </div>
            <div class="score-wrap" data-score-wrap aria-label="Ваша оценка">
              <span class="stars" data-stars>${scoreStars(entry?.score || 0)}</span>
              <span class="score-value" data-score-value>${entry?.score ? `${entry.score} / 10` : 'без оценки'}</span>
            </div>
          </div>
        </div>
      </section>

      <div data-track-host>${trackHTML(entry, total)}</div>

      <div class="title-body">
        <div class="tabs" role="tablist" aria-label="Разделы тайтла">
          <button class="tab" type="button" role="tab" data-tab="episodes" aria-selected="${activeTab === 'episodes'}">Серии <span class="tab-count">${total}</span></button>
          <button class="tab" type="button" role="tab" data-tab="about" aria-selected="${activeTab === 'about'}">О тайтле</button>
          <button class="tab" type="button" role="tab" data-tab="comments" aria-selected="${activeTab === 'comments'}">Комментарии <span class="tab-count" data-comment-count>${comments.length}</span></button>
        </div>

        <section role="tabpanel" data-panel="episodes" ${activeTab === 'episodes' ? '' : 'hidden'}>
          <div class="detail-grid">
            <div class="player-block">
              <div class="player-head">
                <div class="player-caption">
                  <b>${title.type === 'movie' ? 'Фильм' : 'Смотреть онлайн'}</b>
                  <span data-current-label>Серия ${watchTarget.number || 1} · ${esc(currentDub)}</span>
                </div>
                <div class="row-nav is-ready">
                  <button class="icon-btn" type="button" data-prev-ep aria-label="Предыдущая серия">${icon('chevron-left', 16)}</button>
                  <button class="icon-btn" type="button" data-next-ep aria-label="Следующая серия">${icon('chevron-right', 16)}</button>
                </div>
              </div>

              <div class="player-shell" data-player>
                <div class="player-stage" data-stage>
                  <video data-video playsinline preload="metadata" tabindex="0" poster="${esc(watchTarget.preview || posterURI(title, 'hero'))}"></video>
                  <iframe data-trailer hidden title="Трейлер ${esc(title.ru)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"></iframe>
                  <div class="player-message" data-player-message hidden></div>
                  <div class="player-gesture" data-gesture hidden aria-hidden="true"></div>
                  <div class="player-fast" data-fast-badge hidden aria-hidden="true">2x</div>
                  <button class="player-overlay" type="button" data-big-play aria-label="Запустить воспроизведение">
                    ${icon('play', 26)}
                  </button>

                  <div class="player-top" data-topbar>
                    <div class="player-top-left">
                      <label class="pt-select pt-select--ep">
                        <span>Серия</span>
                        <select id="player-ep" name="episode" data-top-ep aria-label="Выбор серии">${episodeOptions()}</select>
                      </label>
                      <label class="pt-select pt-select--dub">
                        <span>Озвучка</span>
                        <select id="player-dub" name="dubbing" data-top-dub aria-label="Выбор озвучки">${dubSelectHTML()}</select>
                      </label>
                      <label class="pt-select pt-select--source">
                        <span>Источник</span>
                        <select id="player-source" name="source" data-top-source aria-label="Выбор источника">${sourceSelectHTML()}</select>
                      </label>
                      <label class="pt-select pt-select--quality">
                        <span>Качество</span>
                        <select id="player-quality" name="quality" data-quality aria-label="Выбор качества">${qualityOptions()}</select>
                      </label>
                      <label class="pt-select pt-select--speed">
                        <span>Скорость</span>
                        <select id="player-speed" name="speed" data-speed aria-label="Скорость воспроизведения">${speedOptions()}</select>
                      </label>
                    </div>
                  </div>

                  <button class="player-back" type="button" data-exit-trailer hidden>${icon('chevron-left', 14)} К серии</button>

                  <div class="player-skip" data-skip hidden>
                    <button class="player-skip-btn" type="button" data-skip-btn>
                      <span data-skip-text>Пропустить опенинг</span>
                      ${icon('skip-forward', 15)}
                    </button>
                  </div>

                  <div class="player-controls" data-controls>
                    <input class="player-seek" type="range" min="0" max="${duration}" value="0" step="1" data-seek aria-label="Перемотка">
                    <div class="player-controls-row">
                      <button class="icon-btn" type="button" data-play aria-label="Воспроизвести">${icon('play', 17)}</button>
                      <div class="volume-group">
                        <button class="icon-btn" type="button" data-mute aria-label="Выключить звук">${icon('volume', 18)}</button>
                        <input class="volume-range" type="range" min="0" max="100" step="1" value="${Math.round((stored.muted ? 0 : Number(stored.volume ?? 1)) * 100)}" data-volume aria-label="Громкость">
                      </div>
                      <span class="player-time" data-time>00:00 / ${formatTime(duration)}</span>
                      <span class="player-state" data-state>пауза</span>
                      <div class="player-controls-right">
                        <button class="icon-btn" type="button" data-settings aria-label="Настройки плеера">${icon('settings', 18)}</button>
                        <button class="icon-btn" type="button" data-fullscreen aria-label="Полный экран">${icon('expand', 17)}</button>
                      </div>
                    </div>
                  </div>

                  <div class="player-picker" data-picker hidden aria-label="Настройки плеера">
                    <div class="picker-head">
                      <div class="picker-title">
                        <b>Плеер</b>
                        <span data-picker-ep>Серия ${watchTarget.number || 1}</span>
                      </div>
                      <button class="icon-btn" type="button" data-picker-close aria-label="Закрыть настройки">${icon('close', 18)}</button>
                    </div>
                    <div class="picker-body">
                      <p class="picker-hint">Серия, озвучка, источник, качество и скорость выбираются в верхней панели плеера. Здесь остаются только автопропуски.</p>
                      <button class="dub-retry" type="button" data-dub-retry hidden>Проверить озвучки ещё раз</button>
                      <div class="picker-toggles">
                        <label class="switch">
                          <input type="checkbox" data-auto-op ${stored.autoOp ? 'checked' : ''}>
                          <span class="switch-ui" aria-hidden="true"></span>
                          <span>Пропускать опенинг</span>
                        </label>
                        <label class="switch">
                          <input type="checkbox" data-auto-ed ${stored.autoEd ? 'checked' : ''}>
                          <span class="switch-ui" aria-hidden="true"></span>
                          <span>Пропускать эндинг</span>
                        </label>
                      </div>
                      <p class="picker-hint" data-skip-hint>Тайминги опенинга и эндинга берутся из AniLibria. Если для серии их нет, кнопка пропуска не появится.</p>
                      <p class="picker-hint">Нажмите и удерживайте видео для ускорения 2x. Двойной тап слева или справа перематывает на 10 секунд.</p>
                    </div>
                  </div>
                </div>
              </div>

              <p class="player-status" data-player-status aria-live="polite"></p>
              <p class="form-hint player-credit" data-credit-note>${esc(dubbingNote())}</p>
            </div>

            <aside class="detail-side">
              <h2 class="side-title">О тайтле</h2>
              ${factsHTML(title)}
              <div class="side-block">
                <p class="side-title" style="font-size:12px">Рейтинги и источники</p>
                ${sourceLinksHTML(title)}
              </div>
              <div class="side-block">
                <p class="side-title" style="font-size:12px">Ваш прогресс</p>
                <p class="form-hint" data-side-progress>${entry ? progressLabel(entry, total) : 'Тайтл ещё не в списке'}</p>
              </div>
            </aside>
          </div>

          <div class="episodes-block">
            <div class="episodes-head">
              <h2>Серии</h2>
              <span>${aired.length} из ${total} доступны · даты выхода по календарю</span>
            </div>
            <div class="ep-list" data-ep-list>
              ${episodes.map((ep) => `
                <div class="ep-row ${watched.has(ep.number) ? 'is-watched' : ''} ${ep.future ? 'is-future' : ''}" data-ep-row="${ep.number}">
                  <span class="ep-num">${String(ep.number).padStart(2, '0')}</span>
                  <span class="ep-info">
                    <b>${esc(ep.name)}</b>
                    <small>${ep.future ? `Выйдет ${esc(formatDate(ep.aired_at))}` : `${esc(formatDate(ep.aired_at))} · ${esc(formatDuration(ep.duration))}`}</small>
                  </span>
                  <button class="ep-icon ep-icon--check" type="button" data-ep-watch="${ep.number}" aria-label="${watched.has(ep.number) ? 'Снять отметку' : 'Отметить просмотренной'} серию ${ep.number}" aria-pressed="${watched.has(ep.number)}" ${ep.future ? 'disabled' : ''}>
                    ${icon('check', 16)}
                  </button>
                  <button class="ep-icon ep-icon--play" type="button" data-ep-play="${ep.number}" aria-label="Смотреть серию ${ep.number}" ${ep.future ? 'disabled' : ''}>
                    ${icon('play', 15)}
                  </button>
                </div>`).join('')}
            </div>
          </div>
        </section>

        <section role="tabpanel" data-panel="about" ${activeTab === 'about' ? '' : 'hidden'}>
          <div class="about-grid">
            <div class="about-copy">
              <p>${esc(title.description)}</p>
              <div class="side-block">
                <p class="side-title" style="font-size:12px">Где смотреть</p>
                <div class="dub-list" data-about-dubs>${aboutDubsHTML()}</div>
                <p class="form-hint" style="margin-top:10px" data-about-note>${esc(dubbingNote(title))}</p>
              </div>
              <div class="side-block">
                <p class="side-title" style="font-size:12px">Данные и рейтинги</p>
                <p class="form-hint">Оценки Shikimori и MyAnimeList взяты из открытых страниц этих сервисов. Оценка AniLibria показывает средний балл зрителей самой платформы. Возрастной рейтинг и описание также приходят из этих каталогов.</p>
                ${sourceLinksHTML(title)}
              </div>
            </div>
            <aside class="detail-side">
              <h2 class="side-title">Детали</h2>
              ${factsHTML(title)}
            </aside>
          </div>
        </section>

        <section role="tabpanel" data-panel="comments" ${activeTab === 'comments' ? '' : 'hidden'}>
          <div class="comments-grid">
            <div>
              ${store.user
                ? `<form class="comment-form" data-comment-form>
                  <label class="sr-only" for="comment-text">Ваш комментарий</label>
                  <textarea id="comment-text" name="text" rows="3" maxlength="1200" placeholder="Что думаете о тайтле?" required></textarea>
                  <div class="comment-form-foot">
                    <span class="form-hint">${avatarHTML(store.user, 'sm')} Пишете как ${esc(store.user.nickname)}</span>
                    <button class="btn btn--primary btn--sm" type="submit">Отправить</button>
                  </div>
                  <p class="form-error" data-comment-error role="alert"></p>
                </form>`
              : `<div class="empty" style="border-style:solid">
                  <h3>Войдите, чтобы комментировать</h3>
                  <p>Аккаунт нужен для комментариев и списков. Это займёт полминуты.</p>
                  <button class="btn btn--primary" type="button" data-comment-login>Войти</button>
                </div>`}
            <div class="comment-list" data-comments>${commentsHTML(comments)}</div>
            <p class="comments-note">Демо-обсуждение. Часть комментариев добавлена для примера.</p>
            </div>
          </div>
        </section>
      </div>

      ${similar.length ? `<section class="section">
        <div class="section-head">
          <div class="section-heading">
            <h2 class="section-title">Похожее</h2>
            <p class="section-note">Совпадения по жанрам</p>
          </div>
          <a class="section-link" href="#/catalog?genre=${encodeURIComponent(title.genres[0] || '')}">Больше ${icon('arrow-right', 14)}</a>
        </div>
        ${rowHTML(similar)}
      </section>` : ''}
    </div>`;

  bindRowNav(root);
  enhancePlayerSelects(root);

  /* ------------------------------------------------------------- helpers */

  const video = root.querySelector('[data-video]');
  const trailerFrame = root.querySelector('[data-trailer]');
  const playerMessage = root.querySelector('[data-player-message]');
  const bigPlay = root.querySelector('[data-big-play]');
  const playButton = root.querySelector('[data-play]');
  const timeEl = root.querySelector('[data-time]');
  const seek = root.querySelector('[data-seek]');
  const qualitySelect = root.querySelector('[data-quality]');
  const speedSelect = root.querySelector('[data-speed]');
  const scoreWrap = root.querySelector('[data-score-wrap]');
  const trackHost = root.querySelector('[data-track-host]');
  const epList = root.querySelector('[data-ep-list]');
  const playerShell = root.querySelector('[data-player]');
  const currentLabel = root.querySelector('[data-current-label]');
  const playerStatus = root.querySelector('[data-player-status]');
  const stage = root.querySelector('[data-stage]');
  const controls = root.querySelector('[data-controls]');
  const picker = root.querySelector('[data-picker]');
  const settingsBtn = root.querySelector('[data-settings]');
  const pickerClose = root.querySelector('[data-picker-close]');
  const muteBtn = root.querySelector('[data-mute]');
  const volumeRange = root.querySelector('[data-volume]');
  const stateEl = root.querySelector('[data-state]');
  const topEpSelect = root.querySelector('[data-top-ep]');
  const topDubSelect = root.querySelector('[data-top-dub]');
  const topSourceSelect = root.querySelector('[data-top-source]');
  const pickerEp = root.querySelector('[data-picker-ep]');
  const skipWrap = root.querySelector('[data-skip]');
  const skipButton = root.querySelector('[data-skip-btn]');
  const skipText = root.querySelector('[data-skip-text]');
  const gesture = root.querySelector('[data-gesture]');
  const fastBadge = root.querySelector('[data-fast-badge]');
  const autoOpInput = root.querySelector('[data-auto-op]');
  const autoEdInput = root.querySelector('[data-auto-ed]');
  const skipHint = root.querySelector('[data-skip-hint]');
  const exitTrailer = root.querySelector('[data-exit-trailer]');

  syncEntryUI();

  function readStoredPlayer() {
    try {
      return JSON.parse(localStorage.getItem(`anipes.player:${slug}`) || '{}') || {};
    } catch {
      return {};
    }
  }

  function savePlayer() {
    try {
      localStorage.setItem(`anipes.player:${slug}`, JSON.stringify({
        dub: currentDub,
        quality,
        speed,
        volume,
        muted,
        autoOp: autoSkipOp,
        autoEd: autoSkipEd,
      }));
    } catch { /* ignore */ }
  }

  const resumeKey = (number) => `anipes.resume:${slug}:${number}`;
  function readResume(number) {
    try {
      const value = Number(localStorage.getItem(resumeKey(number)) || 0);
      return Number.isFinite(value) ? value : 0;
    } catch {
      return 0;
    }
  }
  function writeResume(number, seconds) {
    try {
      if (seconds > 15) localStorage.setItem(resumeKey(number), String(Math.round(seconds)));
      else localStorage.removeItem(resumeKey(number));
    } catch { /* ignore */ }
  }

  function updatePlayUI() {
    playButton.innerHTML = icon(playing ? 'pause' : 'play', 17);
    playButton.setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
    bigPlay.hidden = playing;
    bigPlay.innerHTML = icon('play', 26);
    if (stateEl) stateEl.textContent = playing ? 'смотрю' : 'пауза';
    showControls();
  }

  function updateTime(seconds) {
    currentTime = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    timeEl.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
    if (!seek.matches(':active')) seek.value = String(Math.round(currentTime));
    const total = Math.max(1, Number(seek.max) || duration || 1);
    const pct = Math.min(100, Math.max(0, (currentTime / total) * 100));
    seek.style.setProperty('--fill', `${pct}%`);
    updateSkip();
  }

  function showMessage(text) {
    playerMessage.textContent = text;
    playerMessage.hidden = false;
  }

  function hideMessage() {
    playerMessage.hidden = true;
    playerMessage.textContent = '';
  }

  /* ------------------------------------------------------------ controls */

  function showControls() {
    playerShell.classList.remove('is-controls-hidden');
    window.clearTimeout(controlsTimer);
    if (playing && !pickerOpen) {
      controlsTimer = window.setTimeout(() => {
        if (playing && !pickerOpen && !video.paused) playerShell.classList.add('is-controls-hidden');
      }, 2800);
    }
  }

  function applyVolume() {
    if (!video) return;
    video.volume = Math.min(1, Math.max(0, volume));
    video.muted = muted || volume === 0;
    if (muteBtn) {
      muteBtn.innerHTML = icon(video.muted ? 'volume-x' : 'volume', 18);
      muteBtn.setAttribute('aria-label', video.muted ? 'Включить звук' : 'Выключить звук');
    }
    if (volumeRange) volumeRange.value = String(Math.round((video.muted ? 0 : volume) * 100));
  }

  function setVolume(next, { unmute = true } = {}) {
    volume = Math.min(1, Math.max(0, Number(next) || 0));
    if (unmute && volume > 0) muted = false;
    applyVolume();
    savePlayer();
  }

  function toggleMute() {
    if (volume === 0) {
      volume = 1;
      muted = false;
    } else {
      muted = !muted;
    }
    applyVolume();
    savePlayer();
    showControls();
  }

  function openPicker() {
    pickerOpen = true;
    picker.hidden = false;
    playerShell.classList.add('is-picker-open');
    showControls();
    updatePickerInfo();
    renderSources();
    renderDubs();
    pickerClose?.focus({ preventScroll: true });
  }

  function closePicker() {
    pickerOpen = false;
    picker.hidden = true;
    playerShell.classList.remove('is-picker-open');
    showControls();
  }

  function togglePicker() {
    if (pickerOpen) closePicker();
    else openPicker();
  }

  function updatePickerInfo() {
    if (pickerEp) pickerEp.textContent = `Серия ${currentEp}`;
  }

  function renderEpisodeSelect() {
    if (!topEpSelect) return;
    topEpSelect.innerHTML = episodeOptions();
    topEpSelect.value = String(currentEp);
    syncSelect(topEpSelect);
  }

  function showGesture(text, side = 'left') {
    if (!gesture) return;
    gesture.className = `player-gesture is-on is-${side}`;
    gesture.innerHTML = `<span>${text}</span>`;
    gesture.hidden = false;
    window.clearTimeout(gestureTimer);
    gestureTimer = window.setTimeout(() => {
      gesture.classList.remove('is-on');
      window.setTimeout(() => { gesture.hidden = true; }, 220);
    }, 620);
  }

  function seekBy(delta, side) {
    const max = Number(video.duration) || duration || 0;
    const next = Math.min(max, Math.max(0, (video.currentTime || currentTime) + delta));
    video.currentTime = next;
    updateTime(next);
    showGesture(delta < 0 ? '10 секунд назад' : '10 секунд вперёд', side);
    showControls();
  }

  function beginHold() {
    window.clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => {
      holding = true;
      suppressClick = true;
      video.playbackRate = Math.min(4, speed * 2);
      if (fastBadge) fastBadge.textContent = `${Math.min(4, speed * 2)}x`;
      fastBadge.hidden = false;
      showControls();
    }, 220);
  }

  function endHold() {
    window.clearTimeout(holdTimer);
    if (!holding) return;
    holding = false;
    video.playbackRate = speed;
    fastBadge.hidden = true;
    window.setTimeout(() => { suppressClick = false; }, 80);
  }

  function handleStageTap(event) {
    if (event.target.closest('button, input, select, textarea, .player-picker')) return;
    if (suppressClick) return;
    if (pickerOpen) {
      closePicker();
      return;
    }
    const rect = stage.getBoundingClientRect();
    const x = rect.width ? (event.clientX - rect.left) / rect.width : 0.5;
    const now = Date.now();
    if (now - lastTapAt < 320 && Math.abs(x - lastTapX) < 0.55) {
      window.clearTimeout(tapTimer);
      lastTapAt = 0;
      if (x < 0.36) seekBy(-10, 'left');
      else if (x > 0.64) seekBy(10, 'right');
      else setPlayback(video.paused);
      return;
    }
    lastTapAt = now;
    lastTapX = x;
    window.clearTimeout(tapTimer);
    tapTimer = window.setTimeout(() => {
      if (!holding) setPlayback(video.paused);
      lastTapAt = 0;
    }, 280);
  }

  function rangeOf(value) {
    if (!value) return null;
    const start = Number(value.start);
    const stop = Number(value.stop);
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) return null;
    return { start, stop };
  }

  function updateSkip() {
    if (!skipWrap) return;
    const episode = currentEpisode();
    const opening = rangeOf(episode?.opening);
    const ending = rangeOf(episode?.ending);
    const time = video.currentTime || currentTime || 0;
    if (skipHint) {
      skipHint.textContent = opening || ending
        ? `Тайминги этой серии: ${opening ? `опенинг ${formatTime(opening.start)}–${formatTime(opening.stop)}` : 'опенинг без данных'}${ending ? `, эндинг ${formatTime(ending.start)}–${formatTime(ending.stop)}` : ''}.`
        : 'Для этой серии нет данных о таймингах опенинга и эндинга. Кнопка пропуска не появится.';
    }
    if (pickerOpen) return;
    const inEnding = ending && time >= ending.start && time < ending.stop && !autoEdDone;
    const inOpening = opening && time >= opening.start && time < opening.stop && !autoOpDone;
    if (inEnding && autoSkipEd) {
      video.currentTime = ending.stop;
      autoEdDone = true;
      showGesture('Эндинг пропущен', 'right');
      skipWrap.hidden = true;
      return;
    }
    if (inOpening && autoSkipOp) {
      video.currentTime = opening.stop;
      autoOpDone = true;
      showGesture('Опенинг пропущен', 'left');
      skipWrap.hidden = true;
      return;
    }
    if (inEnding) {
      skipMode = { kind: 'ed', stop: ending.stop };
      skipText.textContent = 'Пропустить эндинг';
      skipButton.dataset.mode = 'ed';
      skipWrap.hidden = false;
      return;
    }
    if (inOpening) {
      skipMode = { kind: 'op', stop: opening.stop };
      skipText.textContent = 'Пропустить опенинг';
      skipButton.dataset.mode = 'op';
      skipWrap.hidden = false;
      return;
    }
    skipWrap.hidden = true;
    skipMode = null;
  }

  function doSkip() {
    if (!skipMode) return;
    video.currentTime = skipMode.stop;
    if (skipMode.kind === 'op') autoOpDone = true;
    else autoEdDone = true;
    skipWrap.hidden = true;
    toast(skipMode.kind === 'op' ? 'Опенинг пропущен' : 'Эндинг пропущен', 'info');
    skipMode = null;
  }

  function destroyHls() {
    if (hls) {
      try { hls.destroy(); } catch { /* ignore */ }
      hls = null;
    }
  }

  function currentEpisode() {
    return episodes.find((e) => e.number === currentEp) || episodes[0];
  }

  function catalogSourceMap() {
    return toSourceMap(currentEpisode()?.sources);
  }

  function sourceEntry(entry) {
    if (!entry) return null;
    return typeof entry === 'string' ? { url: entry, kind: 'hls' } : entry;
  }

  function syncQualityOptions() {
    const options = availableQualities();
    if (!options.length && activeSources[0]) options.push(0);
    if (!options.includes(quality)) quality = options.includes(720) ? 720 : options[0] || 0;
    qualitySelect.innerHTML = options.length
      ? options.map((q) => `<option value="${q}" ${q === quality ? 'selected' : ''}>${qualityText(q)}</option>`).join('')
      : '<option value="">нет потока</option>';
    qualitySelect.value = String(quality);
    syncSelect(qualitySelect);
  }

  function attachEpisodeSource({ resumeAt = 0 } = {}) {
    const entry = sourceEntry(activeSources[quality]) || sourceEntry(activeSources[0]);
    const url = entry?.url ? proxyStream(entry.url) : null;
    const kind = entry?.kind || 'hls';
    destroyHls();
    hideMessage();
    autoOpDone = false;
    autoEdDone = false;
    skipWrap.hidden = true;
    video.hidden = false;
    trailerFrame.hidden = true;
    trailerFrame.removeAttribute('src');
    playerShell.classList.remove('is-trailer');
    if (exitTrailer) exitTrailer.hidden = true;
    video.removeAttribute('src');
    video.load();
    video.playbackRate = speed;
    applyVolume();
    pendingResume = resumeAt;

    if (!url) {
      showMessage(currentEpisode()?.future
        ? 'Серия ещё не вышла. Дата стоит в календаре.'
        : 'У этой серии нет прямого потока. Выберите озвучку в верхней панели плеера.');
      updatePickerInfo();
      return;
    }

    if (kind === 'mp4') {
      video.src = url;
      return;
    }

    if (window.Hls?.isSupported()) {
      hls = new window.Hls({ maxBufferLength: 30, capLevelToPlayerSize: true });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.ERROR, (_event, payload) => {
        if (payload?.fatal) {
          showMessage('Поток не отвечает. Попробуйте другой источник или озвучку.');
          destroyHls();
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
    } else {
      showMessage('Браузер не поддерживает HLS. Попробуйте другой источник.');
    }
  }

  function renderSources() {
    const list = root.querySelector('[data-source-list]');
    if (list) {
      list.innerHTML = sourceTabsHTML();
      const section = list.closest('[data-source-section]');
      if (section) section.hidden = list.children.length === 0;
    }
    if (topSourceSelect) {
      topSourceSelect.innerHTML = sourceSelectHTML();
      const fallback = currentSource === 'trailer' ? 'trailer' : playerOptions[0]?.id || '';
      topSourceSelect.value = playerOptions.some((provider) => provider.id === currentSource)
        ? currentSource
        : fallback;
      syncSelect(topSourceSelect);
    }
    updatePickerInfo();
  }

  function renderDubs() {
    const list = root.querySelector('[data-dub-list]');
    if (list) list.innerHTML = dubbings.length ? dubListHTML() : '';
    const about = root.querySelector('[data-about-dubs]');
    if (about) about.innerHTML = aboutDubsHTML() || '<span class="chip chip--static is-unavailable">Озвучки ещё не загрузились</span>';
    if (topDubSelect) {
      topDubSelect.innerHTML = dubSelectHTML();
      const current = dubbings.find((dub) => sameDub(dub.name, currentDub));
      topDubSelect.value = current?.name || dubbings[0]?.name || '';
      syncSelect(topDubSelect);
    }
    const note = root.querySelector('[data-dub-note]');
    if (note) note.textContent = `${dubbingNote()}${remoteError ? ` ${remoteError}` : ''}`;
    const credit = root.querySelector('[data-credit-note]');
    if (credit) {
      credit.textContent = `${dubbingNote()}${remoteError ? ` ${remoteError}` : ''}`;
    }
    const aboutNote = root.querySelector('[data-about-note]');
    if (aboutNote) aboutNote.textContent = `${dubbingNote()}${remoteError ? ` ${remoteError}` : ''}`;
    const retry = root.querySelector('[data-dub-retry]');
    if (retry) retry.hidden = !remoteError;
    updatePickerInfo();
  }

  function updateLabel() {
    const provider = playerOptions.find((option) => option.id === currentSource);
    const parts = [`Серия ${currentEp}`, currentDub];
    if (currentSource === 'trailer') parts.push('трейлер');
    else if (provider && provider.id !== 'anilibria') parts.push(provider.label);
    if (currentSource !== 'trailer') parts.push(qualityText(quality));
    currentLabel.textContent = parts.join(' · ');
    if (speedSelect) speedSelect.value = String(speed);
    if (qualitySelect) qualitySelect.value = String(quality);
    if (topSourceSelect && currentSource !== 'trailer') topSourceSelect.value = currentSource;
    if (speedSelect) syncSelect(speedSelect);
    if (qualitySelect) syncSelect(qualitySelect);
    if (topSourceSelect) syncSelect(topSourceSelect);
  }

  function applyCatalogSources() {
    playerOptions = Object.keys(catalogSourceMap()).length
      ? [{ id: 'anilibria', label: 'AniLibria', sources: catalogSourceMap() }]
      : [];
    currentSource = 'anilibria';
    activeSources = playerOptions[0]?.sources || {};
    syncQualityOptions();
    renderSources();
    attachEpisodeSource({ resumeAt: readResume(currentEp) });
    updateLabel();
  }

  function pickQuality(sources) {
    const keys = Object.keys(sources).map(Number).filter((q) => q > 0);
    if (!keys.length) return 0;
    if (keys.includes(quality)) return quality;
    if (keys.includes(720)) return 720;
    return keys.sort((a, b) => b - a)[0];
  }

  async function selectDub(name, { silent = false } = {}) {
    const dub = dubbings.find((item) => sameDub(item.name, name));
    if (!dub) return false;
    const previousDub = currentDub;
    currentDub = dub.name;
    savePlayer();
    renderDubs();

    if (sameDub(currentDub, 'AniLibria') && Object.keys(catalogSourceMap()).length) {
      applyCatalogSources();
      closePicker();
      if (!silent) toast(`Озвучка: ${currentDub}`, 'info');
      return true;
    }

    const ticket = ++streamRequest;
    playerStatus.textContent = `Ищем поток для озвучки ${currentDub}. Это занимает несколько секунд.`;
    try {
      const data = await api.streams(slug, { episode: currentEp, dub: currentDub });
      if (ticket !== streamRequest) return false;
      if (!data.available || !data.providers?.length) {
        playerStatus.textContent = '';
        toast(data.note || data.error || 'Для этой озвучки поток не найден', 'error');
        currentDub = previousDub;
        savePlayer();
        renderDubs();
        updateLabel();
        return false;
      }
      playerOptions = data.providers.map((provider) => {
        const sources = {};
        provider.streams.forEach((stream) => {
          const key = stream.quality || 0;
          sources[key] = { url: stream.url, kind: stream.kind };
        });
        return { id: `remote:${provider.player}`, label: provider.label, sources };
      });
      currentSource = playerOptions[0].id;
      dub.remote = playerOptions.map((provider) => provider.label);
      dub.available = true;
      activeSources = playerOptions[0].sources;
      quality = pickQuality(activeSources);
      syncQualityOptions();
      renderSources();
      attachEpisodeSource({ resumeAt: readResume(currentEp) });
      playing = false;
      updatePlayUI();
      bigPlay.hidden = false;
      updateLabel();
      renderDubs();
      playerStatus.textContent = `Источник: ${data.match?.title || 'AnimeGO'}. Плеер: ${playerOptions[0].label}. Нажмите play, чтобы начать.`;
      closePicker();
      if (!silent) toast(`Озвучка: ${currentDub}`, 'info');
      return true;
    } catch (error) {
      if (ticket !== streamRequest) return false;
      playerStatus.textContent = '';
      toast(error.message || 'Сервис потоков недоступен', 'error');
      currentDub = previousDub;
      savePlayer();
      renderDubs();
      updateLabel();
      return false;
    }
  }

  async function loadRemoteDubs({ bootstrap = true, episode = currentEp } = {}) {
    const ticket = ++dubsRequest;
    let data = null;
    let lastError = null;

    // A cold Python sidecar or a slow network should not leave every remote
    // dubbing disabled for the whole session, so ask twice before giving up.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        data = await api.streams(slug, { episode });
        lastError = null;
        if (data.available) break;
      } catch (error) {
        data = null;
        lastError = error;
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (ticket !== dubsRequest || episode !== currentEp) return;

    if (data?.available) {
      remoteError = null;
    } else {
      remoteError = data?.note || data?.error
        || (lastError ? `Поиск потоков недоступен: ${lastError.message}` : 'AnimeGO не нашёл этот тайтл.');
    }

    const catalogHasStream = Object.keys(catalogSourceMap()).length > 0;
    const merged = [];
    if (catalogHasStream) {
      merged.push({ name: 'AniLibria', available: true, remote: [] });
    }
    (data?.dubs || []).forEach((remote) => {
      const providers = remote.providers || [];
      const found = merged.find((dub) => sameDub(dub.name, remote.name));
      if (found) {
        found.remote = providers;
        found.available = Boolean(found.available || providers.length);
      } else {
        merged.push({ name: remote.name, available: providers.length > 0, remote: providers });
      }
    });
    dubbings = merged;
    renderDubs();

    const current = dubbings.find((dub) => sameDub(dub.name, currentDub));
    if (!current || !dubAvailable(current)) {
      const fallback = (stored.dub && dubbings.find((dub) => sameDub(dub.name, stored.dub) && dubAvailable(dub)))
        || dubbings.find((dub) => sameDub(dub.name, 'AniLibria') && dubAvailable(dub))
        || dubbings.find((dub) => dubAvailable(dub));
      if (fallback && !sameDub(fallback.name, currentDub)) {
        currentDub = fallback.name;
        savePlayer();
        renderDubs();
        await selectDub(currentDub, { silent: true });
      }
    }
    if (!playerOptions.length && dubbings.some((dub) => dubAvailable(dub))) {
      playerStatus.textContent = 'Прямого потока нет. Выберите озвучку в верхней панели плеера.';
    }

    const storedRemote = bootstrap
      && stored.dub
      && !sameDub(stored.dub, 'AniLibria')
      && dubbings.some((dub) => sameDub(dub.name, stored.dub) && dubAvailable(dub));
    if (storedRemote && !bootstrapped) {
      bootstrapped = true;
      await selectDub(stored.dub, { silent: true });
    } else if (!playerOptions.length) {
      const firstAvailable = dubbings.find((dub) => dubAvailable(dub));
      if (firstAvailable && !sameDub(firstAvailable.name, currentDub)) {
        bootstrapped = true;
        await selectDub(firstAvailable.name, { silent: true });
      }
    }
  }

  function noteWatched() {
    if (!store.user || notified.has(currentEp)) return;
    notified.add(currentEp);
    markEpisode(currentEp);
  }

  function startPlayback() {
    if (currentSource === 'trailer') {
      trailerFrame.src = trailerURL();
      return;
    }
    video.play().then(() => {
      playing = true;
      updatePlayUI();
      noteWatched();
      if (playerStatus.textContent.includes('Нажмите play')) playerStatus.textContent = '';
    }).catch(() => {
      playing = false;
      updatePlayUI();
      toast('Нажмите ещё раз, чтобы запустить видео', 'info');
    });
  }

  function setSource(next) {
    if (next === 'trailer') {
      currentSource = 'trailer';
      renderSources();
      video.pause();
      playerShell.classList.add('is-trailer');
      video.hidden = true;
      trailerFrame.hidden = false;
      trailerFrame.src = trailerURL();
      playerStatus.textContent = 'Трейлер на YouTube. Видео с озвучкой остаётся на соседней вкладке.';
      updateLabel();
      if (exitTrailer) exitTrailer.hidden = !playerOptions.length;
      closePicker();
      return;
    }

    const provider = playerOptions.find((option) => option.id === next);
    if (!provider) return;
    currentSource = provider.id;
    activeSources = provider.sources;
    quality = pickQuality(activeSources);
    renderSources();
    syncQualityOptions();
    trailerFrame.hidden = true;
    trailerFrame.removeAttribute('src');
    playerShell.classList.remove('is-trailer');
    video.hidden = false;
    if (exitTrailer) exitTrailer.hidden = true;
    attachEpisodeSource({ resumeAt: readResume(currentEp) });
    playerStatus.textContent = provider.id === 'anilibria'
      ? ''
      : `Поток плеера ${provider.label} идёт через локальный прокси.`;
    updateTime(0);
    updateLabel();
    closePicker();
    if (playing) startPlayback();
  }

  function trailerURL() {
    const id = title.trailer?.youtubeId
      || (title.trailer?.url || '').match(/(?:youtu\.be\/|v=|embed\/)([\w-]{6,})/)?.[1];
    return id ? `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` : '';
  }

  function syncEntryUI() {
    trackHost.innerHTML = trackHTML(entry, total);
    root.querySelectorAll('[data-status]').forEach((button) => {
      button.setAttribute('aria-pressed', String(entry?.status === button.dataset.status));
    });
    const sideProgress = root.querySelector('[data-side-progress]');
    if (sideProgress) sideProgress.textContent = entry ? progressLabel(entry, total) : 'Тайтл ещё не в списке';
    updateStars(entry?.score || 0);
    trackHost.querySelector('[data-continue]')?.addEventListener('click', () => {
      const next = Math.min(total, (entry?.progress || 0) + 1);
      loadEpisode(next, true);
      scrollToPlayer();
    });
    markRows();
  }

  function updateStars(score, preview = 0) {
    const active = preview || score;
    scoreWrap.querySelectorAll('[data-score]').forEach((star) => {
      star.classList.toggle('is-on', Number(star.dataset.score) <= active);
    });
    const value = scoreWrap.querySelector('[data-score-value]');
    value.textContent = score ? `${score} / 10` : 'без оценки';
    document.querySelectorAll('[data-stars] [data-score]').forEach((star) => {
      star.setAttribute('aria-pressed', String(Number(star.dataset.score) === score));
    });
  }

  function applyEntry(next) {
    if (!next) return;
    entry = next;
    setEntry(slug, next);
    watched = new Set([...watched]);
    syncEntryUI();
  }

  async function requireAuth(action) {
    if (store.user) return action();
    return openAuth({ pending: action, note: 'Списки, оценки и прогресс сохраняются в аккаунте.' });
  }

  async function changeStatus(nextStatus) {
    return requireAuth(async () => {
      try {
        const payload = { status: nextStatus };
        if (nextStatus === 'completed') payload.progress = total;
        const res = await api.setList(slug, payload);
        applyEntry(res.entry);
        markRows();
        toast(`Статус: ${statusLabel[nextStatus]}`);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  async function changeScore(score) {
    return requireAuth(async () => {
      try {
        const res = await api.setList(slug, {
          status: entry?.status || 'planned',
          score: entry?.score === score ? 0 : score,
        });
        applyEntry(res.entry);
        toast(res.entry.score ? `Оценка ${res.entry.score} из 10` : 'Оценка сброшена', 'info');
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  async function markEpisode(number, value = true) {
    if (!store.user) {
      openAuth({ pending: () => markEpisode(number, value) });
      return;
    }
    try {
      const res = await api.progress(slug, number, value);
      if (value) watched.add(number);
      else watched.delete(number);
      entry = res.entry;
      setEntry(slug, entry);
      syncEntryUI();
      markRows();
      if (value) toast(`Серия ${number} отмечена`);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function markRows() {
    epList.querySelectorAll('[data-ep-row]').forEach((row) => {
      const number = Number(row.dataset.epRow);
      const on = watched.has(number)
        || (entry?.status === 'completed' && number <= (entry?.progress || 0));
      row.classList.toggle('is-watched', on);
      const button = row.querySelector('[data-ep-watch]');
      if (button) {
        button.setAttribute('aria-pressed', String(on));
        button.setAttribute('aria-label', `${on ? 'Снять отметку с' : 'Отметить просмотренной'} серию ${number}`);
      }
    });
  }

  function scrollToPlayer() {
    playerShell.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function loadEpisode(number, autoplay = false) {
    const ep = episodes.find((e) => e.number === number);
    if (!ep || ep.future) return;
    if (currentEp !== number) writeResume(currentEp, video.currentTime || currentTime);
    currentEp = number;
    duration = ep.duration * 60;
    currentTime = 0;
    playing = false;
    bigPlay.hidden = false;
    autoOpDone = false;
    autoEdDone = false;
    skipWrap.hidden = true;
    seek.max = String(Math.round(duration));
    video.poster = ep.preview || posterURI(title, 'hero');
    renderEpisodeSelect();
    renderDubs();
    updateTime(0);
    updatePlayUI();
    updateLabel();
    updatePickerInfo();
    playerStatus.textContent = readResume(number) > 15 ? 'Продолжаем с сохранённого места.' : '';

    if (currentSource.startsWith('remote:') && !sameDub(currentDub, 'AniLibria')) {
      selectDub(currentDub, { silent: true }).then((ok) => {
        if (!ok) applyCatalogSources();
        if (ok && autoplay) startPlayback();
        loadRemoteDubs({ bootstrap: false, episode: number });
      });
      updateLabel();
      return;
    }

    applyCatalogSources();
    if (autoplay) startPlayback();
    loadRemoteDubs({ bootstrap: false, episode: number });
  }

  function setPlayback(next) {
    if (next) startPlayback();
    else video.pause();
  }

  function toggleTab(name) {
    root.querySelectorAll('[data-tab]').forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.tab === name)));
    root.querySelectorAll('[data-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== name;
    });
  }

  /* ------------------------------------------------------------- bindings */

  root.querySelectorAll('[data-status]').forEach((button) => {
    button.addEventListener('click', () => changeStatus(button.dataset.status));
  });

  scoreWrap.addEventListener('click', (event) => {
    const star = event.target.closest('[data-score]');
    if (star) changeScore(Number(star.dataset.score));
  });
  scoreWrap.addEventListener('pointerover', (event) => {
    const star = event.target.closest('[data-score]');
    if (star) updateStars(entry?.score || 0, Number(star.dataset.score));
  });
  scoreWrap.addEventListener('pointerleave', () => updateStars(entry?.score || 0));
  scoreWrap.addEventListener('focusin', (event) => {
    const star = event.target.closest('[data-score]');
    if (star) updateStars(entry?.score || 0, Number(star.dataset.score));
  });
  scoreWrap.addEventListener('focusout', () => updateStars(entry?.score || 0));

  root.querySelector('[data-desc-toggle]')?.addEventListener('click', (event) => {
    const desc = root.querySelector('[data-desc]');
    const open = desc.classList.toggle('is-open');
    event.currentTarget.textContent = open ? 'Свернуть' : 'Читать дальше';
  });

  root.querySelectorAll('[data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => toggleTab(tab.dataset.tab));
  });

  root.querySelector('[data-watch]')?.addEventListener('click', () => {
    toggleTab('episodes');
    scrollToPlayer();
    startPlayback();
  });

  root.querySelector('[data-comment-login]')?.addEventListener('click', () => openAuth());

  playButton.addEventListener('click', () => setPlayback(video.paused));
  bigPlay.addEventListener('click', () => startPlayback());

  stage.addEventListener('click', handleStageTap);
  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button, input, select, textarea, .player-picker')) return;
    beginHold();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((name) => {
    stage.addEventListener(name, endHold);
  });
  stage.addEventListener('pointermove', showControls);
  stage.addEventListener('touchstart', showControls, { passive: true });

  video.addEventListener('keydown', (event) => {
    const tag = event.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (event.key === ' ' || event.key === 'Enter' || event.key.toLowerCase() === 'k') {
      event.preventDefault();
      setPlayback(video.paused);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekBy(-10, 'left');
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekBy(10, 'right');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setVolume(volume + 0.05);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setVolume(volume - 0.05);
    } else if (event.key.toLowerCase() === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      root.querySelector('[data-fullscreen]')?.click();
    }
  });

  seek.addEventListener('input', () => {
    video.currentTime = Number(seek.value);
    updateTime(Number(seek.value));
  });

  volumeRange?.addEventListener('input', () => {
    setVolume(Number(volumeRange.value) / 100);
  });

  muteBtn?.addEventListener('click', toggleMute);

  root.querySelector('[data-settings]')?.addEventListener('click', togglePicker);
  topEpSelect?.addEventListener('change', () => {
    const next = Number(topEpSelect.value);
    if (next && next !== currentEp) loadEpisode(next, playing);
  });
  topDubSelect?.addEventListener('change', () => {
    if (topDubSelect.value) selectDub(topDubSelect.value);
  });
  topSourceSelect?.addEventListener('change', () => {
    if (topSourceSelect.value) setSource(topSourceSelect.value);
  });
  exitTrailer?.addEventListener('click', () => {
    const target = playerOptions[0]?.id || 'anilibria';
    setSource(target);
  });
  pickerClose?.addEventListener('click', closePicker);

  autoOpInput?.addEventListener('change', () => {
    autoSkipOp = autoOpInput.checked;
    savePlayer();
    updateSkip();
  });
  autoEdInput?.addEventListener('change', () => {
    autoSkipEd = autoEdInput.checked;
    savePlayer();
    updateSkip();
  });

  skipButton?.addEventListener('click', doSkip);

  qualitySelect.addEventListener('change', () => {
    const next = Number(qualitySelect.value);
    const at = video.currentTime || currentTime;
    quality = next;
    attachEpisodeSource({ resumeAt: at });
    updateLabel();
    savePlayer();
    if (playing) startPlayback();
    toast(`Качество: ${qualityText(quality)}`, 'info');
  });

  speedSelect.addEventListener('change', () => {
    speed = Number(speedSelect.value) || 1;
    video.playbackRate = speed;
    updateLabel();
    savePlayer();
  });

  root.querySelector('[data-fullscreen]')?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else playerShell.requestFullscreen?.().catch(() => toast('Полноэкранный режим недоступен', 'error'));
  });

  const onFullscreen = () => {
    const button = root.querySelector('[data-fullscreen]');
    if (button) {
      button.innerHTML = icon(document.fullscreenElement ? 'compress' : 'expand', 17);
      button.setAttribute('aria-label', document.fullscreenElement ? 'Выйти из полного экрана' : 'Полный экран');
    }
    showControls();
  };
  document.addEventListener('fullscreenchange', onFullscreen);

  const onDocumentKey = (event) => {
    if (event.key === 'Escape' && pickerOpen) {
      event.preventDefault();
      closePicker();
      return;
    }
    if (event.target.closest?.('input, select, textarea')) return;
    if (event.key === ' ' && event.target === document.body) {
      event.preventDefault();
      setPlayback(video.paused);
    }
  };
  document.addEventListener('keydown', onDocumentKey);

  root.querySelector('[data-source-list]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-source]');
    if (button) setSource(button.dataset.source);
  });

  root.querySelector('[data-dub-list]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-dub]');
    if (!button) return;
    if (button.dataset.available !== '1') {
      toast('Для этой озвучки поток не найден', 'info');
      return;
    }
    selectDub(button.dataset.dub);
  });

  root.querySelector('[data-dub-retry]')?.addEventListener('click', () => {
    remoteError = null;
    renderDubs();
    loadRemoteDubs();
  });

  root.querySelector('[data-prev-ep]')?.addEventListener('click', () => {
    if (currentEp > 1) loadEpisode(currentEp - 1, playing);
  });
  root.querySelector('[data-next-ep]')?.addEventListener('click', () => {
    if (currentEp < total) loadEpisode(currentEp + 1, playing);
  });

  epList.addEventListener('click', (event) => {
    const play = event.target.closest('[data-ep-play]');
    if (play) {
      loadEpisode(Number(play.dataset.epPlay), true);
      scrollToPlayer();
      return;
    }
    const watch = event.target.closest('[data-ep-watch]');
    if (watch) {
      const number = Number(watch.dataset.epWatch);
      markEpisode(number, !watched.has(number));
    }
  });

  video.addEventListener('play', () => {
    playing = true;
    updatePlayUI();
    noteWatched();
  });

  video.addEventListener('pause', () => {
    playing = false;
    updatePlayUI();
  });
  video.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      duration = video.duration;
      seek.max = String(Math.round(duration));
    }
    if (pendingResume > 15 && pendingResume < duration - 20) {
      video.currentTime = pendingResume;
      playerStatus.textContent = 'Продолжаем с сохранённого места.';
    }
    pendingResume = 0;
    updateTime(video.currentTime);
  });
  video.addEventListener('timeupdate', () => {
    updateTime(video.currentTime);
    if (Date.now() - saveTick > 5000) {
      saveTick = Date.now();
      writeResume(currentEp, video.currentTime);
    }
  });
  video.addEventListener('ended', () => {
    writeResume(currentEp, 0);
    if (store.user) markEpisode(currentEp);
    const next = episodes.find((e) => e.number === currentEp + 1 && !e.future);
    if (next && currentEp < total) {
      playerStatus.textContent = `Серия ${currentEp} закончилась. Запускаем следующую.`;
      window.setTimeout(() => loadEpisode(next.number, true), 1200);
    } else {
      playerStatus.textContent = 'Это была последняя доступная серия.';
    }
  });
  video.addEventListener('error', () => {
    if (video.currentSrc) {
      const provider = playerOptions.find((option) => option.id === currentSource);
      showMessage(`Видео не загрузилось. Попробуйте другой источник${provider && provider.id !== 'anilibria' ? ' или озвучку' : ''}.`);
    }
  });

  function saveOnLeave() {
    writeResume(currentEp, video.currentTime || currentTime);
  }
  window.addEventListener('pagehide', saveOnLeave);

  qualitySelect.value = String(quality);
  speedSelect.value = String(speed);
  syncSelect(qualitySelect);
  syncSelect(speedSelect);
  renderEpisodeSelect();
  renderSources();
  renderDubs();
  applyVolume();
  updatePlayUI();
  updateTime(0);
  syncQualityOptions();
  attachEpisodeSource({ resumeAt: readResume(currentEp) });
  updateLabel();
  updatePickerInfo();
  showControls();
  loadRemoteDubs();
  if (requestedEp) window.setTimeout(scrollToPlayer, 120);

  /* comments */
  const form = root.querySelector('[data-comment-form]');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const textarea = form.querySelector('textarea');
    const error = form.querySelector('[data-comment-error]');
    const submit = form.querySelector('button[type="submit"]');
    const text = textarea.value.trim();
    if (text.length < 2) {
      error.textContent = 'Напишите хотя бы пару слов';
      return;
    }
    submit.disabled = true;
    try {
      const { comment } = await api.addComment(slug, text);
      const list = root.querySelector('[data-comments]');
      if (list.querySelector('.empty')) list.innerHTML = '';
      list.insertAdjacentHTML('afterbegin', `
        <article class="comment">
          ${avatarHTML({ nickname: comment.author.nickname, avatarHue: comment.author.avatarHue })}
          <div>
            <div class="comment-head">
              <b>${esc(comment.author.nickname)}</b>
              <time datetime="${esc(comment.createdAt)}">${esc(formatDate(comment.createdAt))}</time>
            </div>
            <p>${esc(comment.text)}</p>
          </div>
        </article>`);
      textarea.value = '';
      const counter = root.querySelector('[data-comment-count]');
      counter.textContent = String(Number(counter.textContent) + 1);
      toast('Комментарий опубликован');
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  return () => {
    saveOnLeave();
    destroyHls();
    window.removeEventListener('pagehide', saveOnLeave);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('keydown', onDocumentKey);
    window.clearTimeout(holdTimer);
    window.clearTimeout(tapTimer);
    window.clearTimeout(controlsTimer);
    window.clearTimeout(gestureTimer);
  };
}
