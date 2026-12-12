// Minimal Supabase client: PostgREST + GoTrue over fetch.
//
// The app only needs a handful of calls, so shipping @supabase/supabase-js
// (and its realtime/storage code) would be dead weight. Every table is
// guarded by RLS, so the publishable key below can live in the browser.

import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=20261212-24';

const SESSION_KEY = 'anipes.session';

export class CloudError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let session = load();

function load() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.access_token ? parsed : null;
  } catch {
    return null;
  }
}

function persist(next) {
  session = next;
  try {
    if (next) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      localStorage.setItem('anipes.token', next.access_token);
    } else {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem('anipes.token');
    }
  } catch { /* private mode */ }
}

export const readSession = () => session;
export const clearSession = () => persist(null);
export const isConfigured = () => Boolean(SUPABASE_URL && SUPABASE_KEY);

const authHeaders = () => ({
  apikey: SUPABASE_KEY,
  // Без сессии PostgREST всё равно ждёт bearer: ключ проекта играет роль anon.
  Authorization: `Bearer ${session?.access_token || SUPABASE_KEY}`,
});

function normalizeError(payload, status) {
  const code = payload?.code || payload?.error_code || '';
  const raw = String(payload?.msg || payload?.error_description || payload?.message || payload?.error || '');
  const table = [
    [/invalid login credentials/i, 'Неверный email или пароль'],
    [/email not confirmed/i, 'Почта не подтверждена. Проверьте письмо от Supabase.'],
    [/user already registered|already been registered/i, 'Этот email уже зарегистрирован'],
    [/password.*(at least|short|length)/i, 'Пароль должен быть не короче 6 символов'],
    [/unable to validate email|invalid email/i, 'Введите корректный email'],
    [/rate limit|too many/i, 'Слишком много попыток, попробуйте через минуту'],
    [/schema cache|does not exist|relation .* does not exist/i, 'База ещё не настроена: выполните supabase/schema.sql в SQL Editor.'],
    [/row-level security|permission denied/i, 'Нет доступа к этим данным'],
  ];
  const hit = table.find(([re]) => re.test(raw));
  return new CloudError(hit ? hit[1] : (raw || 'Запрос к Supabase не удался'), status, code);
}

async function call(path, { method = 'GET', body, headers = {}, prefer, retry = true } = {}) {
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}${path}`, {
      method,
      headers: {
        ...authHeaders(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CloudError('Нет связи с Supabase. Проверьте подключение.', 0);
  }

  if (response.status === 401 && retry && session?.refresh_token) {
    await refresh();
    return call(path, { method, body, headers, prefer, retry: false });
  }

  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { /* not json */ }

  if (!response.ok) throw normalizeError(payload, response.status);
  return payload;
}

/* -------------------------------------------------------------------- auth */

const shapeUser = (user, nickname, hue) => ({
  id: user.id,
  email: user.email,
  nickname: nickname || user.user_metadata?.nickname || String(user.email || '').split('@')[0],
  avatarHue: hue ?? Number(user.user_metadata?.avatar_hue || 0),
  createdAt: user.created_at || new Date().toISOString(),
});

function adopt(payload) {
  const next = {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: Date.now() + Math.max(30, Number(payload.expires_in) || 3600) * 1000,
    user: payload.user || null,
  };
  persist(next);
  return next;
}

export async function refresh() {
  if (!session?.refresh_token) throw new CloudError('Сессия истекла', 401);
  const payload = await call('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: { refresh_token: session.refresh_token },
    retry: false,
  });
  adopt(payload);
  return payload;
}

export async function signIn(email, password) {
  const payload = await call('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
    retry: false,
  });
  adopt(payload);
  return payload.user;
}

export async function signUp(email, password, nickname) {
  const payload = await call('/auth/v1/signup', {
    method: 'POST',
    body: { email, password, data: { nickname } },
    retry: false,
  });
  if (!payload?.access_token) {
    throw new CloudError('Аккаунт создан. Подтвердите почту по ссылке из письма и войдите.', 200, 'confirm_email');
  }
  adopt(payload);
  return payload.user;
}

export async function signOut() {
  try {
    if (session?.access_token) {
      await call('/auth/v1/logout', { method: 'POST', retry: false });
    }
  } catch { /* the local session is cleared either way */ }
  persist(null);
}

export async function getUser() {
  if (!session?.access_token) return null;
  if (session.expires_at && session.expires_at - 60000 < Date.now()) {
    await refresh();
  }
  try {
    return await call('/auth/v1/user');
  } catch (error) {
    if (error.status === 401) {
      persist(null);
      return null;
    }
    throw error;
  }
}

/* ---------------------------------------------------------------- postgrest */

export const q = (value) => encodeURIComponent(value);

export async function callRpc(name, args = {}) {
  return call(`/rest/v1/rpc/${name}`, { method: 'POST', body: args });
}

export async function select(table, search = '') {
  return call(`/rest/v1/${table}${search ? `?${search}` : ''}`);
}

export async function insert(table, row) {
  return call(`/rest/v1/${table}`, {
    method: 'POST',
    body: row,
    prefer: 'return=representation',
  });
}

export async function upsert(table, row, onConflict) {
  const conflict = onConflict ? `?on_conflict=${q(onConflict)}` : '';
  return call(`/rest/v1/${table}${conflict}`, {
    method: 'POST',
    body: row,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
}

export async function patch(table, match, values) {
  const search = Object.entries(match).map(([key, value]) => `${key}=eq.${q(value)}`).join('&');
  return call(`/rest/v1/${table}?${search}`, {
    method: 'PATCH',
    body: values,
    prefer: 'return=representation',
  });
}

export async function remove(table, match) {
  const search = Object.entries(match).map(([key, value]) => `${key}=eq.${q(value)}`).join('&');
  return call(`/rest/v1/${table}?${search}`, { method: 'DELETE' });
}

export async function profile(userId) {
  const rows = await select('profiles', `select=id,nickname,avatar_hue,created_at&id=eq.${q(userId)}`);
  return rows?.[0] || null;
}

export async function ensureProfile(user) {
  let row = await profile(user.id);
  if (row) return row;
  const nickname = user.user_metadata?.nickname || String(user.email || '').split('@')[0];
  try {
    const rows = await upsert('profiles', {
      id: user.id,
      nickname: nickname.slice(0, 24),
      avatar_hue: Number(user.user_metadata?.avatar_hue || 0),
    }, 'id');
    row = rows?.[0] || null;
  } catch { /* the trigger may have created it already */ }
  return row;
}

export const shape = shapeUser;
