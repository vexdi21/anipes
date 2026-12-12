import { api } from '../api.js?v=20261212-24';
import { posterURI } from '../poster.js?v=20261212-24';
import { esc, formatDate, icon, plural, relativeDay, toast } from '../ui.js?v=20261212-24';

const DAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function localKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function skeletonWeek() {
  return `<div class="week-grid">${Array.from({ length: 7 }, () => '<div class="skeleton" style="height:230px;border-radius:14px"></div>').join('')}</div>`;
}

// The arrows and the "current week" badge depend only on the requested offset,
// never on the loaded data, so the nav is built once with the page and only its
// range label is filled in later. Rebuilding it after the fetch changed the bar
// height and pushed the whole week grid down.
function weekNavHTML(offset) {
  return `
    <span class="week-range" data-week-range>Загрузка…</span>
    ${offset > -8
      ? `<a class="icon-btn" href="#/schedule?offset=${offset - 1}" aria-label="Предыдущая неделя">${icon('chevron-left', 16)}</a>`
      : `<button class="icon-btn" type="button" disabled aria-label="Предыдущая неделя">${icon('chevron-left', 16)}</button>`}
    ${offset !== 0
      ? `<a class="btn btn--soft btn--sm" href="#/schedule">Текущая неделя</a>`
      : `<span class="badge badge--ongoing">Эта неделя</span>`}
    ${offset < 8
      ? `<a class="icon-btn" href="#/schedule?offset=${offset + 1}" aria-label="Следующая неделя">${icon('chevron-right', 16)}</a>`
      : `<button class="icon-btn" type="button" disabled aria-label="Следующая неделя">${icon('chevron-right', 16)}</button>`}
  `;
}

export async function renderSchedule(root) {
  const params = new URLSearchParams((location.hash.split('?')[1] || ''));
  const rawOffset = Number(params.get('offset') || 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(-8, Math.min(8, rawOffset)) : 0;
  document.title = 'Календарь выхода серий · AniPes';

  root.innerHTML = `
    <div class="wrap page">
      <div class="schedule-head">
        <div>
          <h1 class="page-title">Календарь серий</h1>
          <p class="page-sub">Что вышло и что выйдет на этой неделе. Даты считаются по демо-каталогу AniPes.</p>
        </div>
        <div class="week-nav" data-week-nav>${weekNavHTML(offset)}</div>
      </div>
      <div data-week>${skeletonWeek()}</div>
      <div data-week-hint></div>
    </div>`;

  const weekHost = root.querySelector('[data-week]');
  const hintHost = root.querySelector('[data-week-hint]');
  const range = root.querySelector('[data-week-range]');

  let data;
  try {
    data = await api.schedule(offset);
  } catch (error) {
    weekHost.innerHTML = `<div class="error-panel">
      <h2>Календарь не загрузился</h2>
      <p>${esc(error.message)}</p>
      <button class="btn btn--primary" type="button" data-retry style="margin-top:14px">Повторить</button>
    </div>`;
    weekHost.querySelector('[data-retry]')?.addEventListener('click', () => renderSchedule(root));
    return null;
  }

  const todayKey = localKey(new Date());
  const total = data.days.reduce((sum, day) => sum + day.items.length, 0);

  range.textContent = `${formatDate(data.start)} по ${formatDate(data.end, { year: true })} · ${total} ${plural(total, 'серия', 'серии', 'серий')}`;

  weekHost.innerHTML = `<div class="week-grid">
    ${data.days.map((day) => {
      const isToday = day.date === todayKey;
      const isPast = day.date < todayKey;
      return `
        <section class="day-col ${isToday ? 'is-today' : ''}" aria-label="${esc(day.label)}, ${esc(formatDate(day.date))}">
          <div class="day-head">
            <b>${esc(DAYS_SHORT[data.days.indexOf(day)])}${isToday ? ' · сегодня' : ''}</b>
            <span>${esc(formatDate(day.date))}</span>
          </div>
          <div class="day-items">
            ${day.items.length
              ? day.items.map((item) => `
                <a class="day-item ${item.future || isPast ? 'is-past' : ''}" href="#/title/${esc(item.slug)}${item.future ? '' : `?ep=${item.episode}`}">
                  <img src="${posterURI({ slug: item.slug, ru: item.ru, ja: '', poster: item.poster, art: item.art })}" alt="" width="64" height="92" loading="lazy" decoding="async">
                  <span>
                    <b>${esc(item.ru)}</b>
                    <small><span class="ep-no">Серия ${item.episode}</span> из ${item.episodes}</small>
                    <small>${item.future ? `выйдет ${esc(relativeDay(item.at))}` : 'уже вышла'}</small>
                  </span>
                </a>`).join('')
              : `<p class="day-empty">${isPast ? 'В этот день премьер не было' : 'Свободный день'}</p>`}
          </div>
        </section>`;
    }).join('')}
  </div>`;

  // The hint sits under the grid, so it only makes sense once the grid is real.
  // Showing it next to the skeleton would pull it out of the viewport when the
  // week arrives; appending it here grows the page downward instead.
  hintHost.innerHTML = `<p class="form-hint" style="margin-top:14px">Серия попадает в календарь, когда у тайтла есть дата выхода. Нажмите на карточку, чтобы открыть тайтл и отметить просмотр.</p>`;

  if (!total) {
    toast('На этой неделе в календаре нет серий', 'info');
  }

  return null;
}
