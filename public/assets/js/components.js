import { api } from './api.js?v=20261212-29';
import { entryFor, logout, currentTheme, toggleTheme, store, progressLabel } from './store.js?v=20261212-29';
import { openAuth } from './auth.js?v=20261212-29';
import { posterURI } from './poster.js?v=20261212-29';
import { avatarHTML, esc, formatDate, icon, relativeDay, releaseStatus, statusLabel, toast, typeLabel, openModal } from './ui.js?v=20261212-29';

/* ------------------------------------------------------------------- logo */

export const logoMark = `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" stroke-width="2" opacity=".28"/>
  <path d="M20 4a16 16 0 0 1 13.9 8" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round"/>
  <path d="M6.2 28a16 16 0 0 0 13.8 8" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round"/>
  <circle cx="20" cy="20" r="4.4" fill="var(--star)"/>
</svg>`;

const navItems = [
  { href: '#/', label: 'Главная', match: (p) => p === '' || p === '/' },
  { href: '#/catalog', label: 'Каталог', match: (p) => p.startsWith('/catalog') },
  { href: '#/schedule', label: 'Календарь', match: (p) => p.startsWith('/schedule') },
  { href: '#/game', label: 'Игра', match: (p) => p.startsWith('/game') },
  { href: '#/profile', label: 'Мои списки', match: (p) => p.startsWith('/profile') },
];

function routePath() {
  const hash = location.hash.replace(/^#/, '');
  return hash.split('?')[0] || '/';
}

/* ------------------------------------------------------------------ cards */

export function cardHTML(item, options = {}) {
  const { rank = null, tag = null, showProgress = true, showEntryNote = false } = options;
  const entry = item.entry ?? entryFor(item.slug);
  const status = releaseStatus[item.status] || releaseStatus.completed;
  const progress = entry && item.episodes > 1
    ? Math.min(100, Math.round(((entry.progress || 0) / item.episodes) * 100))
    : 0;
  const meta = [item.year, typeLabel[item.type]].filter(Boolean).join(' · ');
  const shikiScore = item.ratings?.shikimori?.score ?? item.score;
  const malScore = item.ratings?.mal?.score ?? null;
  const tagText = tag ?? (item.status === 'announced' && item.nextEpisode
    ? `с ${formatDate(item.nextEpisode.at)}`
    : null);

  return `
    <article class="card ${rank ? 'card--chart' : ''}">
      ${rank ? `<span class="rank" aria-label="Место ${rank}">${String(rank).padStart(2, '0')}</span>` : ''}
      <a class="card-art" href="#/title/${esc(item.slug)}" aria-label="Открыть ${esc(item.ru)}">
        <img src="${posterURI(item)}" alt="" width="400" height="600" loading="lazy" decoding="async">
        <span class="card-scores">
          ${shikiScore ? `<span class="card-score" title="Рейтинг Shikimori">${icon('star', 11)}${Number(shikiScore).toFixed(1)}</span>` : ''}
          ${malScore ? `<span class="card-score card-score--mal" title="Рейтинг MyAnimeList">MAL ${Number(malScore).toFixed(1)}</span>` : ''}
        </span>
        ${tagText ? `<span class="card-tag ${item.status === 'announced' ? 'card-tag--soon' : ''}">${esc(tagText)}</span>` : ''}
        <span class="card-play" aria-hidden="true">${icon('play', 20)}</span>
      </a>
      <h3 class="card-title"><a href="#/title/${esc(item.slug)}">${esc(item.ru)}</a></h3>
      <p class="card-sub">${esc(item.orig)}${meta ? ` · ${esc(meta)}` : ''}</p>
      ${item.genres?.length ? `<p class="card-genres">${esc(item.genres.slice(0, 2).join(' · '))}</p>` : ''}
      ${showProgress && progress > 0 && entry?.status !== 'completed' ? `<div class="card-progress" aria-hidden="true"><span style="width:${progress}%"></span></div>` : ''}
      ${showEntryNote && entry ? `<p class="card-note">${esc(progressLabel(entry, item.episodes))}</p>` : ''}
      ${!entry && item.status === 'ongoing' ? `<p class="card-note" style="color:var(--dim)">${esc(status.label)}</p>` : ''}
    </article>`;
}

export function epCardHTML(item) {
  const ep = item.latestEpisode;
  return `
    <article class="epcard">
      <a class="epcard-art" href="#/title/${esc(item.slug)}" aria-label="${esc(item.ru)}, серия ${ep.number}">
        <img src="${posterURI(item, 'ep')}" alt="" width="400" height="600" loading="lazy" decoding="async">
      </a>
      <div class="epcard-body">
        <span class="epcard-label">Серия ${ep.number} · ${esc(relativeDay(ep.at))}</span>
        <h3 class="epcard-title"><a href="#/title/${esc(item.slug)}">${esc(item.ru)}</a></h3>
        <p class="epcard-meta">${esc(item.orig)} · ${esc(typeLabel[item.type] || '')}</p>
        <p class="epcard-meta">${esc(item.genres.slice(0, 2).join(' · '))}</p>
      </div>
    </article>`;
}

/* ---------------------------------------------------------------- sections */

export function sectionHTML({ title, note = '', link = null, linkLabel = 'Смотреть все', tools = '', body, id = '' }) {
  return `
    <section class="section" ${id ? `id="${id}"` : ''}>
      <div class="section-head">
        <div class="section-heading">
          <h2 class="section-title">${esc(title)}</h2>
          ${note ? `<p class="section-note">${esc(note)}</p>` : ''}
        </div>
        <div class="section-tools">
          ${link ? `<a class="section-link" href="${link}">${esc(linkLabel)} ${icon('arrow-right', 14)}</a>` : ''}
          ${tools}
        </div>
      </div>
      ${body}
    </section>`;
}

export function rowHTML(items, options = {}) {
  const cards = items.map((item, index) =>
    cardHTML(item, { ...options, rank: options.numbered ? index + 1 : optionRank(options, index) })).join('');
  return `
    <div class="row-wrap">
      <div class="row" data-row>${cards}</div>
      <div class="row-nav" data-row-nav aria-hidden="false">
        <button class="icon-btn" type="button" data-row-prev aria-label="Прокрутить влево">${icon('chevron-left', 16)}</button>
        <button class="icon-btn" type="button" data-row-next aria-label="Прокрутить вправо">${icon('chevron-right', 16)}</button>
      </div>
    </div>`;
}

function optionRank(options, index) {
  return options.numbered ? index + 1 : (options.ranks ? options.ranks[index] : null);
}

export function bindRowNav(root = document) {
  root.querySelectorAll('[data-row]').forEach((row) => {
    if (row.dataset.bound) return;
    row.dataset.bound = '1';
    const nav = row.parentElement.querySelector('[data-row-nav]');
    const prev = nav?.querySelector('[data-row-prev]');
    const next = nav?.querySelector('[data-row-next]');
    const step = () => Math.max(240, row.clientWidth * 0.82);

    const update = () => {
      const max = row.scrollWidth - row.clientWidth;
      nav?.classList.toggle('is-ready', max > 8);
      if (prev) prev.disabled = row.scrollLeft <= 4;
      if (next) next.disabled = row.scrollLeft >= max - 4;
    };

    prev?.addEventListener('click', () => row.scrollBy({ left: -step(), behavior: 'smooth' }));
    next?.addEventListener('click', () => row.scrollBy({ left: step(), behavior: 'smooth' }));
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    requestAnimationFrame(update);
  });
}

/* ------------------------------------------------------------------ header */

function bellDropdown(user) {
  return `
    <div class="menu-anchor">
      <button class="icon-btn" type="button" data-bell aria-label="Уведомления" aria-expanded="false" aria-haspopup="true">
        ${icon('bell', 19)}
      </button>
      <div class="dropdown dropdown--wide" data-bell-panel hidden>
        <div class="dropdown-head">
          <strong>Новые серии</strong>
          <span class="dim" style="font-size:11px">${esc(user.nickname)}</span>
        </div>
        <div class="dropdown-list" data-bell-list>
          <p class="search-hint" style="padding:14px 10px">Загружаем…</p>
        </div>
      </div>
    </div>`;
}

function avatarMenu(user) {
  return `
    <div class="menu-anchor">
      <button class="avatar-btn" type="button" data-avatar aria-label="Меню профиля ${esc(user.nickname)}" aria-expanded="false" aria-haspopup="true">
        ${avatarHTML(user)}
        <span class="avatar-name">${esc(user.nickname)}</span>
      </button>
      <div class="dropdown" data-avatar-panel hidden>
        <div class="dropdown-head">
          <div>
            <strong>${esc(user.nickname)}</strong>
            <p class="dim" style="font-size:11px;margin-top:2px">${esc(user.email)}</p>
          </div>
        </div>
        <a class="menu-link" href="#/profile/lists">${icon('bookmark', 16)} Мои списки</a>
        <a class="menu-link" href="#/profile/history">${icon('history', 16)} История</a>
        <a class="menu-link" href="#/profile/settings">${icon('settings', 16)} Настройки</a>
        <div class="dropdown-divider"></div>
        <button class="menu-link" type="button" data-logout>${icon('logout', 16)} Выйти</button>
      </div>
    </div>`;
}

export function renderHeader() {
  const header = document.getElementById('site-header');
  if (!header) return;
  const path = routePath();
  const user = store.user;
  const theme = currentTheme();
  const links = navItems
    .map((item) => `<a href="${item.href}" ${item.match(path) ? 'aria-current="page"' : ''}>${item.label}</a>`)
    .join('');

  header.innerHTML = `
    <div class="wrap header-inner">
      <a class="brand" href="#/" aria-label="AniPes, на главную">
        ${logoMark}
        <span class="brand-word">ani<b>pes</b></span>
      </a>
      <nav class="main-nav" aria-label="Основная навигация">${links}</nav>
      <div class="header-spacer"></div>
      <div class="header-actions">
        <button class="header-search" type="button" data-search aria-label="Поиск по каталогу">
          ${icon('search', 17)}<span>Поиск</span><kbd>Ctrl K</kbd>
        </button>
        <button class="icon-btn" type="button" data-theme-toggle aria-label="${theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}">
          ${icon(theme === 'dark' ? 'sun' : 'moon', 18)}
        </button>
        ${user ? bellDropdown(user) : ''}
        ${user
          ? avatarMenu(user)
          : `<button class="login-link" type="button" data-login>Войти</button>`}
        <button class="icon-btn menu-toggle" type="button" data-drawer aria-label="Открыть меню">${icon('menu', 20)}</button>
      </div>
    </div>`;

  bindHeader();
}

function bindHeader() {
  const header = document.getElementById('site-header');

  header.querySelector('[data-search]')?.addEventListener('click', () => openSearch());
  header.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
    toggleTheme();
    renderHeader();
  });
  header.querySelector('[data-login]')?.addEventListener('click', () => openAuth());
  header.querySelector('[data-drawer]')?.addEventListener('click', openDrawer);

  const bell = header.querySelector('[data-bell]');
  const bellPanel = header.querySelector('[data-bell-panel]');
  if (bell && bellPanel) {
    let loaded = false;
    api.notifications().then((data) => {
      if (!bell.isConnected) return;
      bell.classList.toggle('icon-btn--badge', data.unread > 0);
      if (data.unread > 0) bell.setAttribute('aria-label', `Уведомления, новых: ${data.unread}`);
    }).catch(() => {});

    bell.addEventListener('click', async (event) => {
      event.stopPropagation();
      const willOpen = bellPanel.hidden;
      closeAllDropdowns();
      if (!willOpen) return;
      bellPanel.hidden = false;
      bell.setAttribute('aria-expanded', 'true');
      if (loaded) return;
      loaded = true;
      try {
        const data = await api.notifications();
        bellPanel.querySelector('[data-bell-list]').innerHTML = data.items.length
          ? data.items.map((item) => `
              <a class="dropdown-item" href="#/title/${esc(item.slug)}" data-close-dropdowns>
                <img class="mini-poster" src="${posterURI(item)}" alt="" width="34" height="48" loading="lazy">
                <span class="dropdown-item-text">
                  <b>${esc(item.ru)}</b>
                  <span>Серия ${item.episode} · ${esc(relativeDay(item.at))}</span>
                </span>
                ${item.read ? '' : '<span class="live-dot" style="margin-left:auto;margin-top:6px" aria-label="Не прочитано"></span>'}
              </a>`).join('')
          : `<p style="padding:18px 10px;color:var(--dim);font-size:12.5px">Пока тихо. Добавьте онгоинг в «Смотрю», и здесь появятся новые серии.</p>`;
        if (data.unread > 0) {
          await api.readNotifications().catch(() => {});
          bell.classList.remove('icon-btn--badge');
          bell.setAttribute('aria-label', 'Уведомления');
        }
      } catch {
        bellPanel.querySelector('[data-bell-list]').innerHTML = '<p style="padding:16px 10px;color:var(--dim);font-size:12.5px">Не удалось загрузить уведомления.</p>';
      }
    });
  }

  const avatar = header.querySelector('[data-avatar]');
  const avatarPanel = header.querySelector('[data-avatar-panel]');
  if (avatar && avatarPanel) {
    avatar.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = avatarPanel.hidden;
      closeAllDropdowns();
      if (!willOpen) return;
      avatarPanel.hidden = false;
      avatar.setAttribute('aria-expanded', 'true');
    });
  }

  header.querySelector('[data-logout]')?.addEventListener('click', async () => {
    await logout();
    renderHeader();
    toast('Вы вышли из аккаунта', 'info');
    if (location.hash.startsWith('#/profile')) location.hash = '#/';
    else window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

export function closeAllDropdowns() {
  document.querySelectorAll('[data-bell-panel], [data-avatar-panel]').forEach((panel) => {
    panel.hidden = true;
  });
  document.querySelectorAll('[data-bell], [data-avatar]').forEach((btn) => {
    btn.setAttribute('aria-expanded', 'false');
  });
}

document.addEventListener('click', (event) => {
  if (!event.target.closest('.menu-anchor')) closeAllDropdowns();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeAllDropdowns();
});

/* ------------------------------------------------------------------ drawer */

function openDrawer() {
  const user = store.user;
  const theme = currentTheme();
  const path = routePath();
  const links = navItems
    .map((item) => `<a href="${item.href}" ${item.match(path) ? 'aria-current="page"' : ''} data-drawer-link>${item.label}</a>`)
    .join('');

  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.innerHTML = `
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Меню сайта">
      <div class="drawer-head">
        <a class="brand" href="#/" data-drawer-link>${logoMark}<span class="brand-word">ani<b>pes</b></span></a>
        <button class="icon-btn" type="button" data-drawer-close aria-label="Закрыть меню">${icon('close', 20)}</button>
      </div>
      <button class="header-search" type="button" data-drawer-search style="display:inline-flex;width:100%;justify-content:flex-start">
        ${icon('search', 17)} <span>Поиск по каталогу</span>
      </button>
      <nav class="drawer-nav" aria-label="Мобильная навигация">${links}</nav>
      <div class="drawer-foot">
        ${user
          ? `<a class="menu-link" href="#/profile" data-drawer-link>${avatarHTML(user, 'sm')} ${esc(user.nickname)}</a>
             <button class="menu-link" type="button" data-drawer-theme>${icon(theme === 'dark' ? 'sun' : 'moon', 16)} ${theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</button>
             <button class="menu-link" type="button" data-drawer-logout>${icon('logout', 16)} Выйти</button>`
          : `<button class="btn btn--primary btn--block" type="button" data-drawer-login>Войти в аккаунт</button>`}
      </div>
    </aside>`;

  document.getElementById('overlays').append(backdrop);
  document.body.classList.add('is-locked');
  requestAnimationFrame(() => backdrop.classList.add('is-open'));

  const close = () => {
    backdrop.classList.remove('is-open');
    document.body.classList.remove('is-locked');
    document.removeEventListener('keydown', onKey);
    window.setTimeout(() => backdrop.remove(), 280);
  };

  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop || event.target.closest('[data-drawer-close]')) return close();
    if (event.target.closest('[data-drawer-link]')) return close();
    if (event.target.closest('[data-drawer-search]')) {
      close();
      window.setTimeout(() => openSearch(), 50);
      return;
    }
    if (event.target.closest('[data-drawer-login]')) {
      close();
      window.setTimeout(() => openAuth(), 50);
      return;
    }
    if (event.target.closest('[data-drawer-theme]')) {
      toggleTheme();
      renderHeader();
      close();
      return;
    }
    if (event.target.closest('[data-drawer-logout]')) {
      close();
      logout().then(() => {
        renderHeader();
        toast('Вы вышли из аккаунта', 'info');
        if (location.hash.startsWith('#/profile')) location.hash = '#/';
      });
    }
  });

  backdrop.querySelector('[data-drawer-close]')?.focus();
}

/* ------------------------------------------------------------------ search */

let searchOpen = false;

export function openSearch(initial = '') {
  if (searchOpen) return;
  searchOpen = true;
  const previous = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'search-backdrop';
  backdrop.innerHTML = `
    <div class="search-panel" role="dialog" aria-modal="true" aria-label="Поиск по каталогу">
      <div class="search-input-row">
        ${icon('search', 20)}
        <input class="search-input" type="search" placeholder="Название, оригинал или студия" value="${esc(initial)}" aria-label="Поиск аниме" autocomplete="off" spellcheck="false">
        <button class="icon-btn" type="button" data-search-close aria-label="Закрыть поиск">${icon('close', 18)}</button>
      </div>
      <div class="search-results" data-results>
        <p class="search-hint">Начните вводить название. Enter открывает первый результат.</p>
      </div>
      <p class="search-hint">Esc: закрыть · ^ v: выбрать</p>
    </div>`;
  document.getElementById('overlays').append(backdrop);
  document.body.classList.add('is-locked');

  const input = backdrop.querySelector('.search-input');
  const results = backdrop.querySelector('[data-results]');
  let controller = null;
  let timer = null;

  const close = () => {
    backdrop.remove();
    document.body.classList.remove('is-locked');
    searchOpen = false;
    document.removeEventListener('keydown', onKey);
    if (previous?.focus) previous.focus();
  };

  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector('[data-search-close]')?.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  const render = (items, query) => {
    if (!items.length) {
      results.innerHTML = `<div class="search-empty">По запросу «${esc(query)}» ничего не нашлось.<br>Попробуйте другое название или откройте каталог.</div>`;
      return;
    }
    results.innerHTML = items.map((item) => `
      <a class="search-result" href="#/title/${esc(item.slug)}" data-result>
        <img src="${posterURI(item)}" alt="" width="40" height="58" loading="lazy">
        <span>
          <b>${esc(item.ru)}</b>
          <small>${esc(item.orig)} · ${item.year} · ${item.score ? item.score.toFixed(1) : 'анонс'}</small>
        </span>
        <span class="rating">${item.score ? icon('star', 12) + item.score.toFixed(1) : ''}</span>
      </a>`).join('');
  };

  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) {
      results.innerHTML = '<p class="search-hint">Введите минимум два символа.</p>';
      return;
    }
    results.innerHTML = '<p class="search-hint">Ищем…</p>';
    timer = window.setTimeout(async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const data = await api.search(query, controller.signal);
        render(data.items, query);
      } catch (error) {
        if (error.name === 'AbortError') return;
        results.innerHTML = '<p class="search-empty">Поиск недоступен. Проверьте соединение.</p>';
      }
    }, 220);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = results.querySelector('[data-result]');
      if (first) {
        event.preventDefault();
        location.hash = first.getAttribute('href');
        close();
      }
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      results.querySelector('[data-result]')?.focus();
    }
  });

  results.addEventListener('keydown', (event) => {
    const items = [...results.querySelectorAll('[data-result]')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      (items[index + 1] || items[0])?.focus();
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      (items[index - 1] || items[items.length - 1])?.focus();
    }
  });

  results.addEventListener('click', (event) => {
    if (event.target.closest('[data-result]')) close();
  });

  setTimeout(() => input.focus(), 20);
  if (initial) input.dispatchEvent(new Event('input'));
}

/* ------------------------------------------------------------------ footer */

export function renderFooter() {
  const footer = document.getElementById('site-footer');
  if (!footer) return;
  footer.innerHTML = `
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <a class="brand" href="#/">${logoMark}<span class="brand-word">ani<b>pes</b></span></a>
        <p>Ночной кинотеатр для тех, кто смотрит серии подряд. Каталог, расписание и списки в одном месте.</p>
      </div>
      <nav class="footer-links" aria-label="Навигация в подвале">
        <a href="#/">Главная</a>
        <a href="#/catalog">Каталог</a>
        <a href="#/schedule">Календарь</a>
        <a href="#/game">Игра</a>
        <a href="#/profile">Мои списки</a>
      </nav>
      <p class="footer-note">Демо-проект. Каталог и рейтинги собраны из открытых данных <a href="https://shikimori.io" target="_blank" rel="noopener">Shikimori</a> и <a href="https://myanimelist.net" target="_blank" rel="noopener">MyAnimeList</a>, видео и постеры идут с <a href="https://anilibria.top" target="_blank" rel="noopener">AniLibria</a>. Права принадлежат их владельцам.</p>
    </div>`;
}
