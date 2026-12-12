import { initSession, onState, store, authFlow } from './store.js?v=20261212-28';
import { closeAllDropdowns, openSearch, renderFooter, renderHeader } from './components.js?v=20261212-28';
import { renderHome } from './pages/home.js?v=20261212-28';
import { renderCatalog } from './pages/catalog.js?v=20261212-28';
import { renderTitle } from './pages/title.js?v=20261212-28';
import { renderProfile } from './pages/profile.js?v=20261212-28';
import { renderSchedule } from './pages/schedule.js?v=20261212-28';
import { renderGame } from './pages/game.js?v=20261212-28';
import { posterURI } from './poster.js?v=20261212-28';

// A missing poster file should never leave a broken image in the catalog.
document.addEventListener('error', (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.posterFallback) return;
  if (!img.closest('.card-art, .epcard-art, .hero-poster, .title-poster, .title-hero-bg, .mini-poster')) return;
  img.dataset.posterFallback = '1';
  const label = (img.getAttribute('alt') || img.closest('a')?.getAttribute('aria-label') || '')
    .replace(/^Открыть /, '')
    .replace(/, серия \d+$/, '');
  img.src = posterURI({ ru: label || 'AniPes', slug: label || 'fallback', ja: '', art: {} });
}, true);

const main = document.getElementById('app');
let cleanup = null;
let token = 0;
let lastUserId = null;
let booting = true;

document.querySelector('.skip-link')?.addEventListener('click', (event) => {
  event.preventDefault();
  main.focus({ preventScroll: false });
});

const notFound = (root) => {
  document.title = 'Страница не найдена · AniPes';
  root.innerHTML = `
    <div class="wrap page page--center">
      <div class="empty" style="max-width:620px;margin-inline:auto">
        <div class="empty-icon" aria-hidden="true">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.4"/><path d="M9 15c1.7-1.6 4.3-1.6 6 0"/><path d="M9 9.5v.4M15 9.5v.4"/></svg>
        </div>
        <h3>Такой страницы нет</h3>
        <p>Возможно, ссылка устарела. Каталог и календарь всегда на месте.</p>
        <a class="btn btn--primary" href="#/">На главную</a>
      </div>
    </div>`;
  return null;
};

const routes = [
  { re: /^\/$/, render: (root) => renderHome(root) },
  { re: /^\/catalog\/?$/, render: (root) => renderCatalog(root) },
  { re: /^\/schedule\/?$/, render: (root) => renderSchedule(root) },
  { re: /^\/game\/?$/, render: (root) => renderGame(root) },
  { re: /^\/profile(?:\/(lists|history|settings))?\/?$/, render: (root, m) => renderProfile(root, { tab: m[1] || 'lists' }) },
  { re: /^\/title\/([^/]+)\/?$/, render: (root, m) => renderTitle(root, { slug: decodeURIComponent(m[1]) }) },
];

function currentPath() {
  return (location.hash.replace(/^#/, '') || '/').split('?')[0] || '/';
}

async function navigate({ focus = true } = {}) {
  const myToken = ++token;
  const path = currentPath();
  closeAllDropdowns();

  if (typeof cleanup === 'function') {
    try { cleanup(); } catch { /* ignore listener teardown errors */ }
    cleanup = null;
  }

  const view = document.createElement('div');
  view.className = 'view is-pending';
  main.replaceChildren(view);
  document.title = 'AniPes';

  const match = routes.find((r) => r.re.test(path)) || null;

  // A new page starts at the top. `instant` bypasses the smooth scrolling set
  // on html, which would otherwise animate the jump while content is swapping.
  window.scrollTo({ top: 0, behavior: 'instant' });

  renderHeader();

  try {
    const result = match ? await match.render(view, path.match(match.re)) : notFound(view);
    if (myToken !== token) {
      if (typeof result === 'function') result();
      return;
    }
    cleanup = typeof result === 'function' ? result : null;
  } catch (error) {
    if (myToken !== token) return;
    console.error(error);
    view.innerHTML = `
      <div class="wrap page page--center">
        <div class="error-panel">
          <h2>Что-то сломалось на этом экране</h2>
          <p>${String(error?.message || error)}</p>
          <div class="modal-actions">
            <button class="btn btn--primary" type="button" data-reload>Перезагрузить</button>
            <a class="btn btn--ghost" href="#/">На главную</a>
          </div>
        </div>
      </div>`;
    view.querySelector('[data-reload]')?.addEventListener('click', () => location.reload());
  }

  // The render resolved, so the page can settle at its real height now.
  view.classList.remove('is-pending');

  if (focus) main.focus({ preventScroll: true });
}

function onHashChange() {
  const raw = location.hash.replace(/^#/, '');
  if (raw && !raw.startsWith('/')) {
    main.focus({ preventScroll: true });
    return;
  }
  navigate();
}

window.addEventListener('hashchange', onHashChange);
window.addEventListener('anipes:rerender', () => navigate({ focus: false }));

document.addEventListener('keydown', (event) => {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch();
  }
});

onState(() => {
  renderHeader();
  const id = store.user?.id ?? null;
  const changed = id !== lastUserId;
  lastUserId = id;
  if (changed && !booting && !authFlow.busy) {
    navigate({ focus: false });
  }
});

(async function boot() {
  renderFooter();
  await initSession();
  lastUserId = store.user?.id ?? null;
  renderHeader();
  await navigate({ focus: false });
  booting = false;
  document.documentElement.classList.add('is-ready');
})();
