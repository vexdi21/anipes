import { api } from '../api.js?v=20261212-25';
import { cardHTML } from '../components.js?v=20261212-25';
import {
  debounce,
  esc,
  icon,
  plural,
  releaseStatus,
  seasonLabel,
  skeletonGrid,
  typeLabel,
} from '../ui.js?v=20261212-25';

const DEFAULTS = {
  q: '',
  genres: [],
  years: [],
  season: '',
  status: '',
  type: '',
  studio: '',
  minScore: 0,
  sort: 'popularity',
};

function initialState() {
  const hash = location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash.split('?')[1] || '');
  return {
    q: params.get('q') || '',
    genres: (params.get('genre') || '').split(',').filter(Boolean),
    years: (params.get('year') || '').split(',').filter(Boolean).map(Number),
    season: params.get('season') || '',
    status: params.get('status') || '',
    type: params.get('type') || '',
    studio: params.get('studio') || '',
    minScore: Number(params.get('minScore') || 0),
    sort: params.get('sort') || 'popularity',
  };
}

function activeCount(state) {
  return (
    state.genres.length +
    state.years.length +
    (state.season ? 1 : 0) +
    (state.status ? 1 : 0) +
    (state.type ? 1 : 0) +
    (state.studio ? 1 : 0) +
    (state.minScore ? 1 : 0) +
    (state.q ? 1 : 0)
  );
}

function syncURL(state) {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.genres.length) params.set('genre', state.genres.join(','));
  if (state.years.length) params.set('year', state.years.join(','));
  if (state.season) params.set('season', state.season);
  if (state.status) params.set('status', state.status);
  if (state.type) params.set('type', state.type);
  if (state.studio) params.set('studio', state.studio);
  if (state.minScore) params.set('minScore', String(state.minScore));
  if (state.sort && state.sort !== DEFAULTS.sort) params.set('sort', state.sort);
  const query = params.toString();
  history.replaceState(null, '', `#/catalog${query ? `?${query}` : ''}`);
}

function chip(label, pressed, attrs) {
  return `<button class="chip" type="button" aria-pressed="${pressed}" ${attrs}>${esc(label)}</button>`;
}

function filtersHTML(facets, state) {
  const genres = facets.genres || [];
  const years = facets.years || [];
  const studios = facets.studios || [];

  return `
    <div class="filter-group">
      <div class="filter-title">Жанры <span>${state.genres.length || ''}</span></div>
      <div class="filter-chips filter-chips--scroll">
        ${genres.map((g) => chip(g, state.genres.includes(g), `data-genre="${esc(g)}"`)).join('')}
      </div>
    </div>
    <div class="filter-group">
      <div class="filter-title">Год</div>
      <div class="filter-chips">
        ${years.map((y) => chip(String(y), state.years.includes(Number(y)), `data-year="${y}"`)).join('')}
      </div>
    </div>
    <div class="filter-group">
      <div class="filter-title">Сезон</div>
      <div class="filter-chips">
        ${Object.entries(seasonLabel).map(([key, label]) => chip(label, state.season === key, `data-season="${key}"`)).join('')}
      </div>
    </div>
    <div class="filter-group">
      <div class="filter-title">Статус</div>
      <div class="filter-chips">
        ${Object.entries(releaseStatus).map(([key, value]) => chip(value.label, state.status === key, `data-status="${key}"`)).join('')}
      </div>
    </div>
    <div class="filter-group">
      <div class="filter-title">Тип</div>
      <div class="filter-chips">
        ${Object.entries(typeLabel).map(([key, label]) => chip(label, state.type === key, `data-type="${key}"`)).join('')}
      </div>
    </div>
    <div class="filter-group">
      <div class="filter-title">Студия</div>
      <select class="input" data-studio aria-label="Студия">
        <option value="">Все студии</option>
        ${studios.map((s) => `<option value="${esc(s)}" ${state.studio === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
      </select>
    </div>
    <div class="filter-group">
      <div class="filter-title">Рейтинг</div>
      <div class="filter-range">
        <input type="range" min="0" max="9.5" step="0.5" value="${state.minScore}" data-score aria-label="Минимальный рейтинг">
        <output data-score-out>${state.minScore ? `${state.minScore}+` : 'любой'}</output>
      </div>
    </div>
    <div class="filter-actions">
      <button class="btn btn--ghost btn--sm" type="button" data-reset>Сбросить всё</button>
    </div>`;
}

function activeFiltersHTML(state) {
  const chips = [];
  if (state.q) chips.push({ label: `«${state.q}»`, key: 'q' });
  state.genres.forEach((g) => chips.push({ label: g, key: `genre:${g}` }));
  state.years.forEach((y) => chips.push({ label: String(y), key: `year:${y}` }));
  if (state.season) chips.push({ label: seasonLabel[state.season] || state.season, key: 'season' });
  if (state.status) chips.push({ label: releaseStatus[state.status]?.label || state.status, key: 'status' });
  if (state.type) chips.push({ label: typeLabel[state.type] || state.type, key: 'type' });
  if (state.studio) chips.push({ label: state.studio, key: 'studio' });
  if (state.minScore) chips.push({ label: `Рейтинг ${state.minScore}+`, key: 'minScore' });
  if (!chips.length) return '';
  return `
    <div class="active-filters">
      ${chips.map((c) => `
        <span class="active-filter">${esc(c.label)}
          <button type="button" data-remove="${esc(c.key)}" aria-label="Убрать фильтр ${esc(c.label)}">${icon('close', 12)}</button>
        </span>`).join('')}
      <button class="section-link" type="button" data-reset style="min-height:28px">Сбросить</button>
    </div>`;
}

export async function renderCatalog(root) {
  const state = initialState();
  let page = 1;
  let total = 0;
  let hasMore = false;
  let facets = null;
  let seq = 0;
  let loading = false;
  let observer = null;

  document.title = 'Каталог аниме · AniPes';

  root.innerHTML = `
    <div class="wrap page">
      <div class="catalog-head">
        <div>
          <h1 class="page-title">Каталог</h1>
          <p class="page-sub">Всё, что есть в AniPes: сериалы, фильмы и анонсы. Фильтры работают вместе, сортировка сохраняется в адресе страницы.</p>
        </div>
      </div>
      <div class="catalog-layout">
        <div class="filters-backdrop" data-filters-backdrop></div>
        <aside class="filters" data-filters aria-label="Фильтры каталога">
          <div class="filters-head">
            <h2>Фильтры</h2>
            <button class="icon-btn filter-close" type="button" data-filters-close aria-label="Закрыть фильтры">${icon('close', 18)}</button>
          </div>
          <div data-filter-body>
            <div class="skeleton skeleton-line" style="margin:14px 0"></div>
            <div class="skeleton skeleton-line" style="width:70%;margin-bottom:14px"></div>
            <div class="skeleton skeleton-line" style="margin-bottom:14px"></div>
          </div>
        </aside>
        <div class="catalog-main">
          <div class="catalog-toolbar">
            <div class="form-row" style="flex:1;min-width:190px">
              <input class="input" type="search" placeholder="Поиск по названию" value="${esc(state.q)}" data-catalog-search aria-label="Поиск по названию">
            </div>
            <div class="toolbar-right">
              <button class="btn btn--soft btn--sm mobile-filter-btn" type="button" data-filters-open>
                ${icon('filter', 15)} Фильтры <span data-filter-count>${activeCount(state) || ''}</span>
              </button>
              <label class="sr-only" for="catalog-sort">Сортировка</label>
              <select class="sort-select" id="catalog-sort" data-sort>
                <option value="popularity" ${state.sort === 'popularity' ? 'selected' : ''}>По популярности</option>
                <option value="shikimori" ${state.sort === 'shikimori' ? 'selected' : ''}>Рейтинг Shikimori</option>
                <option value="mal" ${state.sort === 'mal' ? 'selected' : ''}>Рейтинг MyAnimeList</option>
                <option value="local" ${state.sort === 'local' ? 'selected' : ''}>Оценка AniLibria</option>
                <option value="date" ${state.sort === 'date' ? 'selected' : ''}>По дате выхода</option>
                <option value="alpha" ${state.sort === 'alpha' ? 'selected' : ''}>По алфавиту</option>
              </select>
            </div>
          </div>
          <div data-active>${activeFiltersHTML(state)}</div>
          <p class="catalog-count" data-count aria-live="polite">Загружаем каталог…</p>
          <div class="grid-cards" data-grid>${skeletonGrid(12)}</div>
          <div class="load-more-wrap" data-more-wrap></div>
        </div>
      </div>
    </div>`;

  const grid = root.querySelector('[data-grid]');
  const countEl = root.querySelector('[data-count]');
  const activeEl = root.querySelector('[data-active]');
  const filterBody = root.querySelector('[data-filter-body]');
  const moreWrap = root.querySelector('[data-more-wrap]');
  const searchInput = root.querySelector('[data-catalog-search]');
  const sortSelect = root.querySelector('[data-sort]');
  const filtersPanel = root.querySelector('[data-filters]');
  const backdrop = root.querySelector('[data-filters-backdrop]');

  const closeFilters = () => {
    filtersPanel.classList.remove('is-open');
    backdrop.classList.remove('is-open');
    document.body.classList.remove('is-locked');
  };
  const openFilters = () => {
    filtersPanel.classList.add('is-open');
    backdrop.classList.add('is-open');
    if (window.matchMedia('(max-width: 980px)').matches) document.body.classList.add('is-locked');
    filtersPanel.querySelector('[data-filters-close]')?.focus();
  };

  const renderFilters = () => {
    if (!facets) return;
    const scroll = filtersPanel.scrollTop;
    filterBody.innerHTML = filtersHTML(facets, state);
    filtersPanel.scrollTop = scroll;
    const count = activeCount(state);
    const badge = root.querySelector('[data-filter-count]');
    if (badge) badge.textContent = count || '';
  };

  const renderMeta = (data) => {
    total = data.total;
    hasMore = data.hasMore;
    facets = data.facets;
    countEl.innerHTML = total
      ? `Найдено <b>${total}</b> ${plural(total, 'тайтл', 'тайтла', 'тайтлов')}`
      : 'Ничего не найдено';
    activeEl.innerHTML = activeFiltersHTML(state);
    renderFilters();

    moreWrap.innerHTML = hasMore
      ? `<button class="btn btn--ghost" type="button" data-more>Показать ещё</button>`
      : '';
    moreWrap.querySelector('[data-more]')?.addEventListener('click', () => load(true));

    observer?.disconnect();
    if (hasMore) {
      const sentinel = document.createElement('div');
      sentinel.className = 'sentinel';
      moreWrap.append(sentinel);
      observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) load(true);
      }, { rootMargin: '300px' });
      observer.observe(sentinel);
    }
  };

  const load = async (append = false) => {
    if (loading) return;
    loading = true;
    const current = ++seq;
    if (!append) {
      grid.innerHTML = skeletonGrid(12);
      countEl.textContent = 'Загружаем каталог…';
    } else {
      const btn = moreWrap.querySelector('[data-more]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Загружаем…';
      }
    }

    try {
      const data = await api.titles({
        q: state.q,
        genres: state.genres,
        year: state.years,
        season: state.season,
        status: state.status,
        type: state.type,
        studio: state.studio,
        minScore: state.minScore,
        sort: state.sort,
        page: append ? page + 1 : 1,
        limit: 24,
      });
      if (current !== seq) return;

      if (append) {
        grid.insertAdjacentHTML('beforeend', data.items.map((item) => cardHTML(item)).join(''));
        page = data.page;
      } else {
        page = 1;
        grid.innerHTML = data.items.length
          ? data.items.map((item) => cardHTML(item)).join('')
          : `<div class="empty" style="grid-column:1/-1">
              <div class="empty-icon" aria-hidden="true">${icon('search', 22)}</div>
              <h3>Под такие фильтры ничего нет</h3>
              <p>Попробуйте убрать один из фильтров или начните с другой жанровой подборки.</p>
              <button class="btn btn--ghost" type="button" data-reset>Сбросить фильтры</button>
            </div>`;
      }
      renderMeta(data);
    } catch (error) {
      if (current !== seq) return;
      grid.innerHTML = `<div class="error-panel" style="grid-column:1/-1">
        <h2>Каталог не загрузился</h2>
        <p>${esc(error.message)}</p>
        <button class="btn btn--primary" type="button" data-retry style="margin-top:14px">Повторить</button>
      </div>`;
      grid.querySelector('[data-retry]')?.addEventListener('click', () => load(false));
    } finally {
      if (current === seq) loading = false;
    }
  };

  const reset = () => {
    Object.assign(state, {
      q: '',
      genres: [],
      years: [],
      season: '',
      status: '',
      type: '',
      studio: '',
      minScore: 0,
      sort: 'popularity',
    });
    searchInput.value = '';
    sortSelect.value = 'popularity';
    syncURL(state);
    closeFilters();
    load(false);
  };

  const toggleIn = (list, value) => {
    const index = list.indexOf(value);
    if (index >= 0) list.splice(index, 1);
    else list.push(value);
  };

  filtersPanel.addEventListener('click', (event) => {
    const target = event.target;
    if (target.closest('[data-filters-close]')) return closeFilters();
    if (target.closest('[data-reset]')) return reset();

    const genre = target.closest('[data-genre]');
    if (genre) {
      toggleIn(state.genres, genre.dataset.genre);
      syncURL(state);
      load(false);
      return;
    }
    const year = target.closest('[data-year]');
    if (year) {
      toggleIn(state.years, Number(year.dataset.year));
      syncURL(state);
      load(false);
      return;
    }
    const season = target.closest('[data-season]');
    if (season) {
      state.season = state.season === season.dataset.season ? '' : season.dataset.season;
      syncURL(state);
      load(false);
      return;
    }
    const status = target.closest('[data-status]');
    if (status) {
      state.status = state.status === status.dataset.status ? '' : status.dataset.status;
      syncURL(state);
      load(false);
      return;
    }
    const type = target.closest('[data-type]');
    if (type) {
      state.type = state.type === type.dataset.type ? '' : type.dataset.type;
      syncURL(state);
      load(false);
    }
  });

  filtersPanel.addEventListener('change', (event) => {
    if (event.target.matches('[data-studio]')) {
      state.studio = event.target.value;
      syncURL(state);
      load(false);
    }
    if (event.target.matches('[data-score]')) {
      state.minScore = Number(event.target.value);
      syncURL(state);
      load(false);
    }
  });

  filtersPanel.addEventListener('input', (event) => {
    if (event.target.matches('[data-score]')) {
      const out = filtersPanel.querySelector('[data-score-out]');
      const value = Number(event.target.value);
      if (out) out.textContent = value ? `${value}+` : 'любой';
    }
  });

  root.querySelector('[data-filters-open]')?.addEventListener('click', openFilters);
  backdrop.addEventListener('click', closeFilters);

  const onKey = (event) => {
    if (event.key === 'Escape' && filtersPanel.classList.contains('is-open')) closeFilters();
  };
  document.addEventListener('keydown', onKey);

  activeEl.addEventListener('click', (event) => {
    if (event.target.closest('[data-reset]')) return reset();
    const remove = event.target.closest('[data-remove]');
    if (!remove) return;
    const key = remove.dataset.remove;
    if (key === 'q') {
      state.q = '';
      searchInput.value = '';
    } else if (key.startsWith('genre:')) {
      state.genres = state.genres.filter((g) => g !== key.slice(6));
    } else if (key.startsWith('year:')) {
      state.years = state.years.filter((y) => String(y) !== key.slice(5));
    } else if (key === 'season') state.season = '';
    else if (key === 'status') state.status = '';
    else if (key === 'type') state.type = '';
    else if (key === 'studio') state.studio = '';
    else if (key === 'minScore') state.minScore = 0;
    syncURL(state);
    load(false);
  });

  sortSelect.addEventListener('change', () => {
    state.sort = sortSelect.value;
    syncURL(state);
    load(false);
  });

  searchInput.addEventListener('input', debounce(() => {
    state.q = searchInput.value.trim();
    syncURL(state);
    load(false);
  }, 340));

  load(false);

  return () => {
    observer?.disconnect();
    document.removeEventListener('keydown', onKey);
    closeFilters();
  };
}
