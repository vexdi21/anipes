import { api } from '../api.js?v=20261212-25';
import { openAuth } from '../auth.js?v=20261212-25';
import { entryFor, setEntry, store } from '../store.js?v=20261212-25';
import { posterURI } from '../poster.js?v=20261212-25';
import { bindRowNav, cardHTML, epCardHTML, rowHTML, sectionHTML } from '../components.js?v=20261212-25';
import { esc, formatDate, icon, plural, relativeDay, releaseStatus, seasonLabel, statusLabel, toast, typeLabel } from '../ui.js?v=20261212-25';

function heroCopy(item) {
  const status = releaseStatus[item.status] || releaseStatus.completed;
  const score = item.ratings?.shikimori?.score ?? item.score;
  const mal = item.ratings?.mal?.score ?? null;
  const episodes = item.type === 'movie' ? 'Фильм' : `${item.episodes} ${item.episodes === 1 ? 'серия' : 'серий'}`;
  const next = item.nextEpisode;
  const watchTarget = next ? `#/title/${item.slug}?ep=${next.number}` : `#/title/${item.slug}`;

  return `
    <p class="hero-kicker">
      <span class="live-dot" aria-hidden="true"></span>
      Выбор AniPes
      <span class="sep" aria-hidden="true"></span>
      ${esc(seasonLabel[item.season] || '')} ${item.year}
      <span class="sep" aria-hidden="true"></span>
      ${esc(item.studio)}
    </p>
    <h1>${esc(item.ru)}</h1>
    <p class="hero-orig">${esc(item.orig)} <span aria-hidden="true">·</span> <span lang="ja">${esc(item.ja)}</span></p>
    <div class="hero-meta">
      ${score ? `<span class="rating" title="Shikimori">${icon('star', 14)}${Number(score).toFixed(1)}</span>` : ''}
      ${mal ? `<span class="rating rating--mal" title="MyAnimeList">MAL ${Number(mal).toFixed(1)}</span>` : ''}
      <span>${esc(typeLabel[item.type] || '')}</span>
      <span>${esc(episodes)}</span>
      <span class="badge ${status.cls}">${esc(status.label)}</span>
    </div>
    <div class="hero-genres">
      ${item.genres.map((g) => `<a class="chip" href="#/catalog?genre=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}
    </div>
    <p class="hero-desc">${esc(item.description || '')}</p>
    <div class="hero-actions">
      <a class="btn btn--primary btn--lg" href="${watchTarget}">${icon('play', 16)} ${next ? `Смотреть серию ${next.number}` : 'Смотреть'}</a>
      <button class="btn btn--ghost btn--lg" type="button" data-hero-add="${esc(item.slug)}">
        ${icon('plus', 16)} <span>${entryFor(item.slug) ? statusLabel[entryFor(item.slug).status] : 'В список'}</span>
      </button>
    </div>`;
}

function heroHTML(items) {
  return `
    <section class="hero" data-hero aria-roledescription="карусель" aria-label="Топ сезона">
      <div class="hero-bg ${items[0].backdrop ? '' : 'is-fallback'}" aria-hidden="true">
        <img data-hero-bg src="${posterURI(items[0], 'hero')}" alt="" width="1600" height="900" fetchpriority="high">
      </div>
      <div class="hero-inner">
        <div class="hero-copy" data-hero-copy>${heroCopy(items[0])}</div>
        <a class="hero-poster" data-hero-poster href="#/title/${items[0].slug}" aria-label="Открыть ${esc(items[0].ru)}">
          <img data-hero-poster-img src="${posterURI(items[0])}" alt="" width="400" height="600">
        </a>
      </div>
      <div class="hero-footer">
        <div class="hero-dots" role="tablist" aria-label="Выбор тайтла">
          ${items.map((item, index) => `
            <button class="hero-dot" type="button" role="tab" aria-selected="${index === 0}" aria-current="${index === 0}" aria-label="${esc(item.ru)}" data-hero-dot="${index}"></button>`).join('')}
        </div>
        <span class="hero-meta-count" data-hero-count>01 / ${String(items.length).padStart(2, '0')}</span>
        <div class="hero-nav">
          <button class="icon-btn" type="button" data-hero-prev aria-label="Предыдущий тайтл">${icon('chevron-left', 16)}</button>
          <button class="icon-btn" type="button" data-hero-pause aria-label="Остановить карусель" aria-pressed="false">${icon('pause', 14)}</button>
          <button class="icon-btn" type="button" data-hero-next aria-label="Следующий тайтл">${icon('chevron-right', 16)}</button>
        </div>
      </div>
    </section>`;
}

function homeSkeleton() {
  return `
    <div class="skeleton" style="height:clamp(400px,46vw,540px);border-radius:28px;margin-top:20px"></div>
    <div class="section">
      <div class="skeleton skeleton-line" style="width:220px;height:22px;margin-bottom:18px"></div>
      <div class="row" style="grid-auto-columns:16%">
        ${Array.from({ length: 6 }, () => '<div class="skeleton" style="aspect-ratio:2/3;border-radius:14px"></div>').join('')}
      </div>
    </div>`;
}

export async function renderHome(root) {
  document.title = 'AniPes · анонимный кинотеатр для аниме';
  root.innerHTML = homeSkeleton();
  let data;
  try {
    data = await api.home();
  } catch (error) {
    root.innerHTML = `
      <div class="wrap page" style="padding-top:28px">
        <div class="error-panel">
          <h2>Не удалось загрузить главную</h2>
          <p>${esc(error.message)}</p>
          <button class="btn btn--primary" type="button" data-retry style="margin-top:16px">Попробовать снова</button>
        </div>
      </div>`;
    root.querySelector('[data-retry]')?.addEventListener('click', () => renderHome(root));
    return null;
  }

  const { featured, sections, catalog } = data;
  const continueBlock = sections.continueWatching.length
    ? sectionHTML({
        title: 'Продолжить просмотр',
        note: 'С того места, где остановились',
        link: '#/profile/lists',
        linkLabel: 'Все списки',
        body: `<div class="row-wrap"><div class="row" data-row>${sections.continueWatching
          .map((item) => cardHTML(item, { showEntryNote: true, tag: item.entry && item.entry.progress < item.episodes ? `Серия ${item.entry.progress + 1}` : 'Финал' }))
          .join('')}</div>
          <div class="row-nav" data-row-nav>
            <button class="icon-btn" type="button" data-row-prev aria-label="Прокрутить влево">${icon('chevron-left', 16)}</button>
            <button class="icon-btn" type="button" data-row-next aria-label="Прокрутить вправо">${icon('chevron-right', 16)}</button>
          </div></div>`,
      })
    : '';

  root.innerHTML = `
    <div class="wrap page">
      ${heroHTML(featured)}

      ${continueBlock}

      ${sectionHTML({
        title: 'Сейчас смотрят',
        note: `${catalog.ongoing} ${plural(catalog.ongoing, 'онгоинг', 'онгоинга', 'онгоингов')} в каталоге, ${catalog.total} ${plural(catalog.total, 'тайтл', 'тайтла', 'тайтлов')} всего`,
        link: '#/catalog?status=ongoing',
        linkLabel: 'Все онгоинги',
        body: rowHTML(sections.watchingNow, { tag: null }),
      })}

      ${sectionHTML({
        title: 'Популярное за неделю',
        note: 'Сортировка по популярности в каталоге',
        link: '#/catalog?sort=popularity',
        linkLabel: 'Весь каталог',
        body: rowHTML(sections.popularWeek.slice(0, 8), { numbered: true, tag: null }),
      })}

      ${sectionHTML({
        title: 'Новые эпизоды',
        note: 'Вышли за последние десять дней',
        link: '#/schedule',
        linkLabel: 'Календарь',
        body: `<div class="ep-grid">${sections.newEpisodes.map(epCardHTML).join('')}</div>`,
      })}

      ${sectionHTML({
        title: 'Ближайшие серии',
        note: 'По календарю выхода',
        link: '#/schedule',
        linkLabel: 'Открыть календарь',
        body: rowHTML(sections.upcoming, { tag: 'Скоро' }),
      })}

      <section class="section">
        <div class="empty" style="border-style:solid">
          <div class="empty-icon" aria-hidden="true">${icon('layers', 24)}</div>
          <h3>Каталог продолжается за экраном</h3>
          <p>Жанры, годы, студии и рейтинг: соберите подборку под настроение, а списки сохранят прогресс.</p>
          <a class="btn btn--ghost" href="#/catalog">Открыть каталог</a>
        </div>
      </section>
    </div>`;

  bindRowNav(root);

  /* hero carousel */
  const hero = root.querySelector('[data-hero]');
  let index = 0;
  let paused = false;
  let timer = null;
  const count = featured.length;

  const dotFor = (i) => hero.querySelector(`[data-hero-dot="${i}"]`);
  const countEl = hero.querySelector('[data-hero-count]');

  const setSlide = (next) => {
    index = (next + count) % count;
    const item = featured[index];
    const copy = hero.querySelector('[data-hero-copy]');
    const bg = hero.querySelector('[data-hero-bg]');
    const poster = hero.querySelector('[data-hero-poster]');
    const posterImg = hero.querySelector('[data-hero-poster-img]');

    copy.innerHTML = heroCopy(item);
    bg.src = posterURI(item, 'hero');
    bg.parentElement.classList.toggle('is-fallback', !item.backdrop);
    poster.href = `#/title/${item.slug}`;
    poster.setAttribute('aria-label', `Открыть ${item.ru}`);
    posterImg.src = posterURI(item);
    hero.querySelectorAll('[data-hero-dot]').forEach((dot, i) => {
      dot.setAttribute('aria-selected', String(i === index));
      dot.setAttribute('aria-current', String(i === index));
    });
    if (countEl) countEl.textContent = `${String(index + 1).padStart(2, '0')} / ${String(count).padStart(2, '0')}`;
    hero.classList.remove('is-switching');
    void hero.offsetWidth;
    hero.classList.add('is-switching');
    bindHeroAdd();
    schedule();
  };

  const schedule = () => {
    window.clearInterval(timer);
    if (paused || document.hidden || count < 2) return;
    timer = window.setInterval(() => setSlide(index + 1), 7000);
  };

  const updatePause = () => {
    const btn = hero.querySelector('[data-hero-pause]');
    btn.innerHTML = paused ? icon('play', 14) : icon('pause', 14);
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? 'Запустить карусель' : 'Остановить карусель');
  };

  const bindHeroAdd = () => {
    hero.querySelector('[data-hero-add]')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const item = featured[index];
      if (!store.user) {
        openAuth({ pending: () => addToList(item, button) });
        return;
      }
      addToList(item, button);
    });
  };

  const addToList = async (item, button) => {
    const existing = entryFor(item.slug);
    if (existing) {
      toast(`«${item.ru}» уже в списке: ${statusLabel[existing.status]}`, 'info');
      button.querySelector('span').textContent = statusLabel[existing.status];
      return;
    }
    button.disabled = true;
    try {
      const { entry } = await api.setList(item.slug, { status: 'planned' });
      setEntry(item.slug, entry);
      toast(`«${item.ru}» в планах`);
      button.querySelector('span').textContent = 'В планах';
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  };

  hero.querySelector('[data-hero-prev]')?.addEventListener('click', () => setSlide(index - 1));
  hero.querySelector('[data-hero-next]')?.addEventListener('click', () => setSlide(index + 1));
  hero.querySelectorAll('[data-hero-dot]').forEach((dot) => {
    dot.addEventListener('click', () => setSlide(Number(dot.dataset.heroDot)));
  });
  hero.querySelector('[data-hero-pause]')?.addEventListener('click', () => {
    paused = !paused;
    updatePause();
    schedule();
  });

  hero.addEventListener('pointerenter', () => window.clearInterval(timer));
  hero.addEventListener('pointerleave', schedule);
  hero.addEventListener('focusin', () => window.clearInterval(timer));
  hero.addEventListener('focusout', (event) => {
    if (!hero.contains(event.relatedTarget)) schedule();
  });

  const onVisibility = () => schedule();
  document.addEventListener('visibilitychange', onVisibility);
  bindHeroAdd();
  updatePause();
  schedule();

  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
