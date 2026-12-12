import { api } from '../api.js?v=20261212-25';
import { openAuth } from '../auth.js?v=20261212-25';
import { setUser, currentTheme, setTheme, store, logout, refreshLists } from '../store.js?v=20261212-25';
import { posterURI } from '../poster.js?v=20261212-25';
import {
  avatarHTML,
  esc,
  formatDate,
  formatFullDate,
  icon,
  listStatuses,
  plural,
  relativeDay,
  statusLabel,
  toast,
} from '../ui.js?v=20261212-25';

function gateHTML() {
  return `
    <div class="wrap page page--center">
      <div class="profile-gate">
        <div class="profile-gate-art" aria-hidden="true">
          ${avatarHTML({ nickname: 'гость', avatarHue: 268 }, 'xl')}
        </div>
        <h1>Ваши списки живут здесь</h1>
        <p>Войдите, чтобы отмечать серии, ставить оценки и возвращаться ровно к тому месту, где остановились.</p>
        <div class="profile-gate-actions">
          <button class="btn btn--primary" type="button" data-gate-login>Войти</button>
          <button class="btn btn--ghost" type="button" data-gate-register>Создать аккаунт</button>
        </div>
        <p class="form-hint" style="margin-top:16px">Демо-аккаунт: demo@anipes.local · пароль demo1234</p>
      </div>
    </div>`;
}

function statsHTML(stats) {
  const total = Object.values(stats.counts).reduce((a, b) => a + b, 0);
  const cards = [
    { value: total, label: `${plural(total, 'тайтл', 'тайтла', 'тайтлов')} в списках` },
    { value: stats.totalEpisodes, label: `${plural(stats.totalEpisodes, 'серия', 'серии', 'серий')} просмотрено` },
    { value: stats.hours, label: `${plural(stats.hours, 'час', 'часа', 'часов')} экранного времени` },
    { value: stats.averageScore ? stats.averageScore.toFixed(1) : 'нет', label: 'средняя оценка' },
  ];
  return `<div class="stats-grid">${cards.map((c) => `
    <div class="stat-card">
      <b>${esc(c.value)}</b>
      <span>${esc(c.label)}</span>
    </div>`).join('')}</div>`;
}

function mylistCardHTML(item) {
  const entry = item.entry;
  const total = item.episodes;
  const progress = Math.min(entry.progress || 0, total);
  const pct = total ? Math.round((progress / total) * 100) : 0;
  const next = Math.min(total, progress + 1);
  const status = statusLabel[entry.status] || '';
  const meta = [item.year, item.studio].filter(Boolean).join(' · ');
  const done = progress >= total;

  return `
    <article class="mylist-card" data-card="${esc(item.slug)}">
      <a class="mylist-art" href="#/title/${esc(item.slug)}" aria-label="Открыть ${esc(item.ru)}">
        <img src="${posterURI(item)}" alt="" width="160" height="228" loading="lazy" decoding="async">
      </a>
      <div class="mylist-body">
        <h3><a href="#/title/${esc(item.slug)}">${esc(item.ru)}</a></h3>
        <p class="mylist-status">${esc(status)}${entry.score ? ` · ${entry.score}/10` : ''}</p>
        <p class="mylist-meta">${esc(meta)}</p>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${progress}" aria-label="Прогресс: ${progress} из ${total}">
          <span style="width:${pct}%"></span>
        </div>
        <p class="mylist-count">${progress} / ${total} ${plural(total, 'серия', 'серии', 'серий')}</p>
        <div class="mylist-actions">
          ${done
            ? `<a class="btn btn--soft btn--sm mylist-continue" href="#/title/${esc(item.slug)}">${icon('check', 14)} Пересмотреть</a>`
            : `<a class="btn btn--primary btn--sm mylist-continue" href="#/title/${esc(item.slug)}?ep=${next}">${icon('play', 13)} ${progress ? `Серия ${next}` : 'Начать'}</a>`}
          <button class="icon-btn mylist-remove" type="button" data-remove="${esc(item.slug)}" aria-label="Убрать «${esc(item.ru)}» из списка" title="Убрать из списка">
            ${icon('trash', 15)}
          </button>
        </div>
      </div>
    </article>`;
}

function listsSectionHTML(items, counts, active) {
  const all = items.length;
  const tabs = [{ key: 'all', label: 'Все', count: all }, ...listStatuses.map((s) => ({ key: s.key, label: s.label, count: counts[s.key] || 0 }))];
  return `
    <section class="profile-section" aria-labelledby="lists-title">
      <div class="profile-section-head">
        <div>
          <h2 id="lists-title">Мои списки</h2>
          <p>Статус меняется на странице тайтла, прогресс обновляется сам.</p>
        </div>
        <a class="section-link" href="#/catalog">${icon('plus', 14)} Добавить тайтл</a>
      </div>
      <div class="list-status-tabs" role="tablist" aria-label="Фильтр списков">
        ${tabs.map((t) => `
          <button class="chip" type="button" role="tab" data-list-filter="${t.key}" aria-selected="${active === t.key}" aria-pressed="${active === t.key}">
            ${esc(t.label)} <span class="chip-count">${t.count}</span>
          </button>`).join('')}
      </div>
      <div class="mylist-grid" data-list-grid>
        ${items.length ? '' : `<div class="empty" style="grid-column:1/-1">
          <div class="empty-icon" aria-hidden="true">${icon('bookmark', 22)}</div>
          <h3>Списки пока пустые</h3>
          <p>Откройте каталог, выберите тайтл и добавьте его в «В планах» или «Смотрю».</p>
          <a class="btn btn--primary" href="#/catalog">Открыть каталог</a>
        </div>`}
      </div>
    </section>`;
}

function historySectionHTML(items) {
  return `
    <section class="profile-section" aria-labelledby="history-title">
      <div class="profile-section-head">
        <div>
          <h2 id="history-title">История просмотра</h2>
          <p>Последние отмеченные серии, свежие сверху.</p>
        </div>
      </div>
      <div class="history-list">
        ${items.length
          ? items.map((item) => `
            <a class="history-row" href="#/title/${esc(item.slug)}">
              <img src="${posterURI({ slug: item.slug, ru: item.ru, ja: '', poster: item.poster, art: item.art })}" alt="" width="88" height="124" loading="lazy" decoding="async">
              <span>
                <b>${esc(item.ru)}</b>
                <small>Серия ${item.episode} из ${item.episodes} · ${relativeDay(item.watchedAt)}</small>
              </span>
              <time datetime="${esc(item.watchedAt)}">${esc(formatDate(item.watchedAt))}</time>
            </a>`).join('')
          : `<div class="empty">
              <div class="empty-icon" aria-hidden="true">${icon('history', 22)}</div>
              <h3>История пуста</h3>
              <p>Отметьте первую серию на странице тайтла, и она появится здесь.</p>
            </div>`}
      </div>
    </section>`;
}

function settingsSectionHTML(user) {
  const theme = currentTheme();
  return `
    <section class="profile-section" aria-labelledby="settings-title">
      <div class="profile-section-head">
        <div>
          <h2 id="settings-title">Настройки</h2>
          <p>Никнейм и цвет аватара видны в комментариях.</p>
        </div>
      </div>
      <form class="settings-card" data-settings novalidate>
        <div class="settings-head">
          <span class="avatar avatar--lg avatar-preview" data-avatar-preview style="--h:${Number(user.avatarHue) || 262}">${esc((user.nickname || '').slice(0, 2).toUpperCase())}</span>
          <div>
            <b>${esc(user.nickname)}</b>
            <p class="form-hint">${esc(user.email)}</p>
          </div>
        </div>
        <div class="field">
          <label for="set-nickname">Никнейм</label>
          <input class="input" id="set-nickname" name="nickname" value="${esc(user.nickname)}" maxlength="24" minlength="2" required>
        </div>
        <div class="field">
          <label for="set-hue">Цвет аватара</label>
          <div class="hue-row">
            <input id="set-hue" name="avatarHue" type="range" min="0" max="359" value="${Number(user.avatarHue) || 0}" data-hue aria-label="Оттенок аватара">
            <output class="hue-value" data-hue-value>${Number(user.avatarHue) || 0}°</output>
          </div>
        </div>
        <div class="field">
          <span class="field-label">Тема</span>
          <div class="segmented" role="group" aria-label="Тема интерфейса">
            <button class="segmented-btn" type="button" data-theme-choice="dark" aria-pressed="${theme === 'dark'}">${icon('moon', 15)} Тёмная</button>
            <button class="segmented-btn" type="button" data-theme-choice="light" aria-pressed="${theme === 'light'}">${icon('sun', 15)} Светлая</button>
          </div>
        </div>
        <p class="form-error" data-settings-error role="alert"></p>
        <div class="settings-actions">
          <button class="btn btn--primary" type="submit">Сохранить</button>
          <button class="btn btn--ghost" type="button" data-logout-profile>${icon('logout', 15)} Выйти из аккаунта</button>
        </div>
      </form>
    </section>`;
}

export async function renderProfile(root, params = {}) {
  const tab = ['lists', 'history', 'settings'].includes(params.tab) ? params.tab : 'lists';
  document.title = 'Мои списки · AniPes';

  if (!store.user) {
    root.innerHTML = gateHTML();
    root.querySelector('[data-gate-login]')?.addEventListener('click', () => openAuth());
    root.querySelector('[data-gate-register]')?.addEventListener('click', () =>
      openAuth({ mode: 'register' }));
    return null;
  }

  const user = store.user;
  root.innerHTML = `
    <div class="wrap page">
      <header class="profile-head">
        ${avatarHTML(user, 'xl')}
        <div class="profile-id">
          <h1>${esc(user.nickname)}</h1>
          <p>${esc(user.email)} · с ${esc(formatFullDate(user.createdAt))}</p>
        </div>
        <div class="profile-actions">
          <a class="btn btn--soft btn--sm" href="#/profile/settings">${icon('settings', 15)} Настройки</a>
          <button class="btn btn--ghost btn--sm" type="button" data-profile-logout>${icon('logout', 15)} Выйти</button>
        </div>
      </header>

      <div data-stats>
        <div class="stats-grid">${Array.from({ length: 4 }, () => '<div class="skeleton" style="height:92px;border-radius:14px"></div>').join('')}</div>
      </div>

      <nav class="profile-tabs" aria-label="Разделы профиля">
        <a href="#/profile" ${tab === 'lists' ? 'aria-current="page"' : ''}>${icon('bookmark', 15)} Мои списки</a>
        <a href="#/profile/history" ${tab === 'history' ? 'aria-current="page"' : ''}>${icon('history', 15)} История</a>
        <a href="#/profile/settings" ${tab === 'settings' ? 'aria-current="page"' : ''}>${icon('settings', 15)} Настройки</a>
      </nav>

      <div data-profile-body>
        <div class="skeleton" style="height:280px;border-radius:20px;margin-top:18px"></div>
      </div>
    </div>`;

  root.querySelector('[data-profile-logout]')?.addEventListener('click', doLogout);
  root.querySelector('[data-logout-profile]')?.addEventListener('click', doLogout);

  async function doLogout() {
    await logout();
    toast('Вы вышли из аккаунта', 'info');
    location.hash = '#/';
  }

  /* stats */
  try {
    const stats = await api.stats();
    const host = root.querySelector('[data-stats]');
    if (host) {
      host.innerHTML = statsHTML(stats);
      if (stats.topGenres.length) {
        host.insertAdjacentHTML('beforeend', `
          <div class="genre-strip">
            <span class="genre-strip-label">Чаще всего смотрите</span>
            ${stats.topGenres.map((g) => `<a class="chip" href="#/catalog?genre=${encodeURIComponent(g.name)}">${esc(g.name)} <span class="chip-count">${g.count}</span></a>`).join('')}
          </div>`);
      }
    }
  } catch (error) {
    const host = root.querySelector('[data-stats]');
    if (host) host.innerHTML = `<p class="form-hint" style="margin-top:12px">Статистика не загрузилась: ${esc(error.message)}</p>`;
  }

  /* body */
  const body = root.querySelector('[data-profile-body]');
  if (!body) return null;

  if (tab === 'settings') {
    body.innerHTML = settingsSectionHTML(user);
    bindSettings(body, user, doLogout);
    return null;
  }

  if (tab === 'history') {
    try {
      const { items } = await api.history();
      body.innerHTML = historySectionHTML(items);
    } catch (error) {
      body.innerHTML = `<div class="error-panel" style="margin-top:18px"><h2>История не загрузилась</h2><p>${esc(error.message)}</p><button class="btn btn--primary" type="button" data-retry style="margin-top:14px">Повторить</button></div>`;
      body.querySelector('[data-retry]')?.addEventListener('click', () => renderProfile(root, params));
    }
    return null;
  }

  try {
    const { items, counts } = await api.lists();
    body.innerHTML = listsSectionHTML(items, counts, 'all');

    let active = 'all';
    let list = items;

    const grid = body.querySelector('[data-list-grid]');
    const paint = () => {
      list = active === 'all' ? items : items.filter((item) => item.entry.status === active);
      grid.innerHTML = list.length
        ? list.map(mylistCardHTML).join('')
        : `<div class="empty" style="grid-column:1/-1">
            <div class="empty-icon" aria-hidden="true">${icon('bookmark', 22)}</div>
            <h3>В этой категории пусто</h3>
            <p>Выберите другой статус или добавьте тайтл из каталога.</p>
            <button class="btn btn--ghost" type="button" data-clear-filter>Показать все</button>
          </div>`;
    };

    body.querySelectorAll('[data-list-filter]').forEach((tabButton) => {
      tabButton.addEventListener('click', () => {
        active = tabButton.dataset.listFilter;
        body.querySelectorAll('[data-list-filter]').forEach((b) => {
          const on = b.dataset.listFilter === active;
          b.setAttribute('aria-selected', String(on));
          b.setAttribute('aria-pressed', String(on));
        });
        paint();
      });
    });

    paint();

    grid.addEventListener('click', async (event) => {
      const clear = event.target.closest('[data-clear-filter]');
      if (clear) {
        active = 'all';
        body.querySelectorAll('[data-list-filter]').forEach((b) => {
          const on = b.dataset.listFilter === 'all';
          b.setAttribute('aria-selected', String(on));
          b.setAttribute('aria-pressed', String(on));
        });
        paint();
        return;
      }
      const remove = event.target.closest('[data-remove]');
      if (!remove) return;
      const slug = remove.dataset.remove;
      remove.disabled = true;
      try {
        await api.removeList(slug);
        items.splice(items.findIndex((item) => item.slug === slug), 1);
        const counts2 = Object.fromEntries(listStatuses.map((s) => [s.key, items.filter((i) => i.entry.status === s.key).length]));
        body.querySelectorAll('[data-list-filter]').forEach((b) => {
          const key = b.dataset.listFilter;
          const span = b.querySelector('.chip-count');
          if (span) span.textContent = key === 'all' ? items.length : counts2[key] || 0;
        });
        paint();
        await refreshLists();
        toast('Тайтл убран из списка', 'info');
      } catch (error) {
        remove.disabled = false;
        toast(error.message, 'error');
      }
    });
  } catch (error) {
    body.innerHTML = `<div class="error-panel" style="margin-top:18px">
      <h2>Списки не загрузились</h2>
      <p>${esc(error.message)}</p>
      <button class="btn btn--primary" type="button" data-retry style="margin-top:14px">Повторить</button>
    </div>`;
    body.querySelector('[data-retry]')?.addEventListener('click', () => renderProfile(root, params));
  }

  return null;
}

function bindSettings(body, user, onLogout) {
  const form = body.querySelector('[data-settings]');
  if (!form) return;
  form.querySelector('[data-logout-profile]')?.addEventListener('click', onLogout);
  const preview = form.querySelector('[data-avatar-preview]');
  const hue = form.querySelector('[data-hue]');
  const hueValue = form.querySelector('[data-hue-value]');
  const error = form.querySelector('[data-settings-error]');
  const submit = form.querySelector('button[type="submit"]');

  const paintAvatar = (value) => {
    const nickname = form.querySelector('#set-nickname').value.trim() || user.nickname;
    preview.style.setProperty('--h', value);
    preview.textContent = nickname.slice(0, 2).toUpperCase();
  };

  hue.addEventListener('input', () => {
    hueValue.textContent = `${hue.value}°`;
    paintAvatar(hue.value);
  });

  form.querySelector('#set-nickname').addEventListener('input', () => paintAvatar(hue.value));

  form.querySelectorAll('[data-theme-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice;
      setTheme(choice);
      form.querySelectorAll('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice)));
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const nickname = form.querySelector('#set-nickname').value.trim();
    if (nickname.length < 2 || nickname.length > 24) {
      error.textContent = 'Никнейм должен быть от 2 до 24 символов';
      return;
    }
    submit.disabled = true;
    try {
      const { user: next } = await api.updateMe({ nickname, avatarHue: Number(hue.value) });
      setUser(next);
      toast('Настройки сохранены');
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
}
