// Shared UI helpers: icons, dates, avatars, toasts, modal.

const base = (body, opts = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${opts.size || 18}" height="${opts.size || 18}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

const paths = {
  play: '<path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.4" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.6l4.4 4.4L19 6.8"/>',
  bookmark: '<path d="M6.5 4.5h11a1 1 0 0 1 1 1V20l-6.5-4.2L5.5 20V5.5a1 1 0 0 1 1-1z"/>',
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.5V12l3 1.8"/>',
  star: '<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z" fill="currentColor" stroke="none"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.6"/><path d="M15.6 15.6L20 20"/>',
  bell: '<path d="M18 8.6a6 6 0 1 0-12 0c0 5-2 6.4-2 6.4h16s-2-1.4-2-6.4z"/><path d="M10 19a2.2 2.2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="8.2" r="3.6"/><path d="M4.8 20a7.4 7.4 0 0 1 14.4 0"/>',
  sun: '<circle cx="12" cy="12" r="4.1"/><path d="M12 2.8v2.1M12 19.1v2.1M4.5 4.5l1.5 1.5M18 18l1.5 1.5M2.8 12h2.1M19.1 12h2.1M4.5 19.5L6 18M18 6l1.5-1.5"/>',
  moon: '<path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  'chevron-left': '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  'chevron-right': '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  'chevron-down': '<path d="M5.5 9.5L12 16l6.5-6.5"/>',
  'arrow-right': '<path d="M4.5 12h14M13 6.5l5.5 5.5L13 17.5"/>',
  calendar: '<rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3.5v4M16 3.5v4"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  settings: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--surface)"/><circle cx="15" cy="12" r="2" fill="var(--surface)"/><circle cx="8" cy="17" r="2" fill="var(--surface)"/>',
  logout: '<path d="M14 8V5.5A1.5 1.5 0 0 0 12.5 4h-7A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20h7a1.5 1.5 0 0 0 1.5-1.5V16"/><path d="M10 12h10M17 8.5l3.5 3.5L17 15.5"/>',
  history: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4 9.4"/><path d="M4 4.5v4.9h4.9M12 8v4.4l3 1.7"/>',
  grid: '<rect x="4" y="4" width="6.6" height="6.6" rx="1.4"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.4"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.4"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.4"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20h-5.6v-5.5H9.6V20H4z"/>',
  info: '<circle cx="12" cy="12" r="8.4"/><path d="M12 11v5M12 7.8v.4"/>',
  alert: '<path d="M12 4.5L21 20H3z"/><path d="M12 9.5v5M12 17.6v.4"/>',
  trash: '<path d="M4.5 7h15M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7"/><path d="M10 10.5v6M14 10.5v6"/>',
  edit: '<path d="M4 20h4.2L20 8.2 15.8 4 4 15.8z"/><path d="M13.6 6.2L17.8 10.4"/>',
  eye: '<path d="M2.8 12S6.4 5.8 12 5.8 21.2 12 21.2 12 17.6 18.2 12 18.2 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.8"/>',
  layers: '<path d="M12 3.5l8 4.3-8 4.3-8-4.3z"/><path d="M4 12.2l8 4.3 8-4.3M4 16.4l8 4.3 8-4.3"/>',
  tv: '<rect x="3" y="6.5" width="18" height="12" rx="2"/><path d="M8 21h8M12 3v3.5"/>',
  volume: '<path d="M4 9.5h3.4L12 5.6v12.8L7.4 14.5H4z"/><path d="M15.6 9a4.2 4.2 0 0 1 0 6M18 6.6a7.4 7.4 0 0 1 0 10.8"/>',
  'volume-x': '<path d="M4 9.5h3.4L12 5.6v12.8L7.4 14.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  expand: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  compress: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>',
  'skip-forward': '<path d="M6 5.5l8 6.5-8 6.5zM17 5.5v13"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4.5v5h-5"/>',
};

export function icon(name, size = 18) {
  return base(paths[name] || paths.info, { size });
}

export const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/* ------------------------------------------------------------------ dates */

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

export function parseDay(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value, { year = false } = {}) {
  const date = parseDay(value);
  if (!date) return '';
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year ? ` ${date.getFullYear()}` : ''}`;
}

export function formatFullDate(value) {
  const date = parseDay(value);
  if (!date) return '';
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function dayDiff(value) {
  const date = parseDay(value);
  if (!date) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  return Math.round((target - today) / 86400000);
}

export function relativeDay(value) {
  const diff = dayDiff(value);
  if (diff === null) return '';
  if (diff === 0) return 'сегодня';
  if (diff === 1) return 'завтра';
  if (diff === -1) return 'вчера';
  if (diff > 1) return `через ${diff} дн.`;
  return `${Math.abs(diff)} дн. назад`;
}

export function plural(number, one, few, many) {
  const n = Math.abs(number) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}

export function formatDuration(minutes) {
  if (!minutes) return '';
  if (minutes < 60) return `${minutes} мин`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

export function formatTime(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* ---------------------------------------------------------------- avatars */

export function initials(nickname = '') {
  const clean = nickname.replace(/[_\-.]+/g, ' ').trim();
  const parts = clean.split(/\s+/);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function avatarHTML(user, size = '') {
  if (!user) return '';
  const hue = user.avatarHue ?? user.avatar_hue ?? 262;
  const cls = size ? ` avatar--${size}` : '';
  return `<span class="avatar${cls}" style="--h:${Number(hue) || 262}" aria-hidden="true">${esc(initials(user.nickname))}</span>`;
}

/* ----------------------------------------------------------------- toasts */

const toastTimers = new WeakMap();

function dismissToast(el) {
  el.style.opacity = '0';
  el.style.transform = 'translateY(6px)';
  el.style.transition = 'opacity 200ms ease, transform 200ms ease';
  window.setTimeout(() => el.remove(), 220);
}

export function toast(message, type = 'success') {
  const host = document.getElementById('toasts');
  if (!host) return;

  // Repeat the same message by extending the visible toast, not stacking twins.
  const twin = Array.from(host.children).find((node) =>
    node.dataset.toastMsg === message && node.dataset.toastType === type);
  if (twin && twin.style.opacity !== '0') {
    window.clearTimeout(toastTimers.get(twin));
    twin.style.opacity = '1';
    twin.style.transform = 'none';
    toastTimers.set(twin, window.setTimeout(() => dismissToast(twin), 4200));
    return;
  }
  if (twin) twin.remove();

  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.dataset.toastMsg = message;
  el.dataset.toastType = type;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check', 17)}<span>${esc(message)}</span>`;
  host.append(el);
  toastTimers.set(el, window.setTimeout(() => dismissToast(el), 4200));
}

/* ------------------------------------------------------------------ modal */

let lockCount = 0;
let activeModal = null;

function lockScroll() {
  lockCount += 1;
  document.body.classList.add('is-locked');
}

function unlockScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) document.body.classList.remove('is-locked');
}

export function openModal({ html, onMount, className = '', labelledBy = 'modal-title', labelledByFallback = 'Диалог' } = {}) {
  closeModal();
  const host = document.getElementById('overlays');
  const previous = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true" ${labelledBy ? `aria-labelledby="${labelledBy}"` : `aria-label="${esc(labelledByFallback)}"`} tabindex="-1">${html}</div>`;
  host.append(backdrop);
  lockScroll();

  const modal = backdrop.querySelector('.modal');
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const close = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    unlockScroll();
    document.body.style.overflow = previousOverflow;
    activeModal = null;
    document.removeEventListener('keydown', onKey);
    if (previous && previous.focus) previous.focus();
  };

  const focusables = () =>
    [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
      (el) => el.offsetParent !== null
    );

  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  activeModal = { close, modal };
  window.setTimeout(() => {
    const first = modal.querySelector('input, textarea, select') || focusables()[0];
    (first || modal).focus();
  }, 20);

  onMount?.(modal, close);
  return close;
}

export function closeModal() {
  activeModal?.close();
}

/* -------------------------------------------------------------- fragments */

export function skeletonCards(count = 6) {
  return Array.from({ length: count }, () => `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton skeleton-poster"></div>
      <div class="skeleton skeleton-line"></div>
      <div class="skeleton skeleton-line skeleton-line--short"></div>
    </div>`).join('');
}

export function skeletonGrid(count = 12) {
  return `<div class="grid-cards">${skeletonCards(count)}</div>`;
}

export function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  };
}

/* ---------------------------------------------------------------- labels */

export const listStatuses = [
  { key: 'watching', label: 'Смотрю', icon: 'eye' },
  { key: 'planned', label: 'В планах', icon: 'bookmark' },
  { key: 'completed', label: 'Просмотрено', icon: 'check' },
  { key: 'on_hold', label: 'Отложено', icon: 'clock' },
  { key: 'dropped', label: 'Брошено', icon: 'close' },
];

export const statusLabel = Object.fromEntries(listStatuses.map((s) => [s.key, s.label]));

export const releaseStatus = {
  ongoing: { label: 'Онгоинг', cls: 'badge--ongoing' },
  completed: { label: 'Завершён', cls: 'badge--done' },
  announced: { label: 'Анонс', cls: 'badge--soon' },
};

export const typeLabel = {
  tv: 'ТВ-сериал',
  movie: 'Фильм',
  ova: 'OVA',
  ona: 'ONA',
  special: 'Спешл',
};

export const seasonLabel = {
  winter: 'Зима',
  spring: 'Весна',
  summer: 'Лето',
  fall: 'Осень',
};
