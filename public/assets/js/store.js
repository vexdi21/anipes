import { api, getToken, setToken, setEntrySource } from './api.js?v=20261212-28';

const THEME_KEY = 'anipes.theme';
const listeners = new Set();

export const store = {
  user: null,
  lists: new Map(),
  token: getToken(),
  ready: false,
};

// The static data layer needs the same list state the rest of the UI reads,
// so it asks the store through this getter instead of keeping a copy.
setEntrySource(() => store.lists);

export const authFlow = { busy: false };

function emit() {
  const detail = { user: store.user };
  listeners.forEach((fn) => fn(detail));
  window.dispatchEvent(new CustomEvent('anipes:state', { detail }));
}

export function onState(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* ------------------------------------------------------------------ theme */

export function applyTheme(theme) {
  const value = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = value;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', value === 'light' ? '#f5f2fb' : '#0b0a10');
  return value;
}

export function currentTheme() {
  return document.documentElement.dataset.theme || 'dark';
}

export function setTheme(theme) {
  const value = applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch { /* private mode */ }
  emit();
}

export function toggleTheme() {
  setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

export function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch { /* ignore */ }
  applyTheme(saved === 'light' ? 'light' : 'dark');
}

/* ---------------------------------------------------------------- session */

export function isAuthed() {
  return Boolean(store.user);
}

export async function initSession() {
  initTheme();
  if (!store.token) {
    store.ready = true;
    emit();
    return;
  }
  try {
    const { user } = await api.me();
    store.user = user;
    await refreshLists();
  } catch {
    store.token = null;
    setToken(null);
    store.user = null;
    store.lists.clear();
  } finally {
    store.ready = true;
    emit();
  }
}

export async function refreshLists() {
  if (!store.user) {
    store.lists.clear();
    return;
  }
  const { items } = await api.lists();
  store.lists = new Map(items.map((item) => [item.slug, item.entry]));
  emit();
}

export async function login(email, password) {
  const { token, user } = await api.login(email, password);
  setToken(token);
  store.token = token;
  store.user = user;
  await refreshLists();
  emit();
  return user;
}

export async function register(payload) {
  const { token, user } = await api.register(payload);
  setToken(token);
  store.token = token;
  store.user = user;
  store.lists.clear();
  emit();
  return user;
}

export async function logout() {
  try {
    await api.logout();
  } catch { /* token may already be gone */ }
  setToken(null);
  store.token = null;
  store.user = null;
  store.lists.clear();
  emit();
}

export function setUser(user) {
  store.user = user;
  emit();
}

export function entryFor(slug) {
  return store.lists.get(slug) || null;
}

export function setEntry(slug, entry) {
  if (entry) store.lists.set(slug, entry);
  else store.lists.delete(slug);
  emit();
}

export function progressLabel(entry, episodes) {
  if (!entry) return '';
  if (entry.status === 'completed') return 'Просмотрено';
  if (entry.status === 'planned') return 'В планах';
  const watched = Math.min(entry.progress || 0, episodes || 0);
  const status = entry.status === 'watching' ? 'Смотрю' : entry.status === 'on_hold' ? 'Отложено' : entry.status === 'dropped' ? 'Брошено' : 'В планах';
  return `${status} · ${watched}/${episodes} ${episodes === 1 ? 'серия' : 'серий'}`;
}
