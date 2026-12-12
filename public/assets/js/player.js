// Demo player. No video is streamed: the canvas draws an animated scene,
// while the parent page owns the real controls and receives state via postMessage.

const params = new URLSearchParams(location.search);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const state = {
  ep: Math.round(clamp(num(params.get('ep'), 1), 1, 9999)),
  title: (params.get('title') || 'AniPes').slice(0, 120),
  total: Math.round(clamp(num(params.get('total'), 1), 1, 999)),
  duration: clamp(num(params.get('duration'), 1440), 30, 21600),
  time: 0,
  playing: false,
  speed: 1,
  quality: '1080',
  dub: (params.get('dub') || '').slice(0, 60),
};

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d', { alpha: false });
const titleEl = document.getElementById('title');
const metaEl = document.getElementById('meta');
const qualityEl = document.getElementById('quality');
const lineEl = document.getElementById('line');

document.title = `${state.title} · серия ${state.ep}`;

/* ---------------------------------------------------------------- visuals */

const seed = [...state.title].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
const hue = 238 + (seed % 46);
const accentHue = (hue + 46) % 360;

let width = 0;
let height = 0;
let dpr = 1;

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
window.addEventListener('resize', resize);

const stars = Array.from({ length: 64 }, (_, i) => {
  let a = (seed + i * 7919) >>> 0;
  const rand = () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    x: rand(),
    y: rand() * 0.72,
    r: 0.5 + rand() * 1.6,
    phase: rand() * Math.PI * 2,
    speed: 0.3 + rand() * 1.1,
  };
});

const dust = Array.from({ length: 42 }, (_, i) => {
  let a = (seed * 31 + i * 104729) >>> 0;
  const rand = () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    x: rand(),
    y: 0.3 + rand() * 0.7,
    r: 0.7 + rand() * 2.1,
    speed: 0.1 + rand() * 0.5,
    drift: 0.02 + rand() * 0.08,
    phase: rand() * Math.PI * 2,
  };
});

let vis = 0;
let last = performance.now();

function glow(x, y, radius, h, alpha) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, `hsla(${h}, 82%, 62%, ${alpha})`);
  gradient.addColorStop(0.42, `hsla(${(h + 34) % 360}, 74%, 48%, ${alpha * 0.34})`);
  gradient.addColorStop(1, 'hsla(0, 0%, 0%, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function ridge(yBase, amp, freq, phase, color) {
  ctx.beginPath();
  ctx.moveTo(0, height);
  for (let x = 0; x <= width; x += 10) {
    const y = yBase
      + Math.sin(x * freq + phase) * amp
      + Math.sin(x * freq * 2.4 + phase * 1.6) * amp * 0.32;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function draw() {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#05040a';
  ctx.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = 'lighter';
  glow(width * 0.5 + Math.sin(vis * 0.16) * width * 0.06, height * 0.4 + Math.cos(vis * 0.12) * height * 0.05, Math.max(width, height) * 0.72, hue, 0.24);
  glow(width * 0.82 + Math.cos(vis * 0.1) * width * 0.05, height * 0.74, Math.max(width, height) * 0.42, accentHue, 0.16);
  ctx.globalCompositeOperation = 'source-over';

  const cx = width * 0.5;
  const cy = height * 0.42;
  const base = Math.min(width, height);

  // stars
  ctx.fillStyle = '#ffffff';
  for (const star of stars) {
    const alpha = 0.16 + Math.abs(Math.sin(vis * star.speed + star.phase)) * 0.42;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(star.x * width, star.y * height, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // orbiting arcs
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(vis * 0.055);
  for (let i = 0; i < 4; i += 1) {
    ctx.beginPath();
    ctx.arc(0, 0, base * (0.15 + i * 0.072), i * 0.8, i * 0.8 + Math.PI * 1.12);
    ctx.strokeStyle = `hsla(${(hue + i * 14) % 360}, 78%, 66%, ${0.24 - i * 0.038})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();

  // counter-rotating dashed ring
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-vis * 0.11);
  ctx.setLineDash([2, 12]);
  ctx.beginPath();
  ctx.arc(0, 0, base * 0.235, 0, Math.PI * 2);
  ctx.strokeStyle = `hsla(${accentHue}, 82%, 70%, 0.3)`;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // core
  const coreRadius = base * 0.036 + Math.sin(vis * 0.9) * base * 0.004;
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreRadius * 3.4);
  core.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  core.addColorStop(0.24, `hsla(${hue}, 90%, 74%, 0.72)`);
  core.addColorStop(1, `hsla(${hue}, 80%, 50%, 0)`);
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, coreRadius * 3.4, 0, Math.PI * 2);
  ctx.fill();

  // grid above the horizon
  const horizon = height * 0.66;
  ctx.strokeStyle = `hsla(${hue}, 60%, 70%, 0.07)`;
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, horizon - height * 0.18);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let i = 0; i < 7; i += 1) {
    const y = horizon + (height - horizon) * (i / 7) ** 1.7;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // horizon line
  const hg = ctx.createLinearGradient(0, 0, width, 0);
  hg.addColorStop(0, 'transparent');
  hg.addColorStop(0.5, `hsla(${accentHue}, 90%, 68%, 0.5)`);
  hg.addColorStop(1, 'transparent');
  ctx.fillStyle = hg;
  ctx.fillRect(0, horizon, width, 1.4);

  // ridges
  ridge(height * 0.74, height * 0.04, 0.0042, vis * 0.02 + 1.2, `hsla(${hue}, 42%, 13%, 0.92)`);
  ridge(height * 0.82, height * 0.055, 0.0035, vis * 0.03 + 3.4, `hsla(${hue}, 38%, 8%, 0.96)`);
  ridge(height * 0.91, height * 0.04, 0.0052, vis * 0.045 + 0.4, 'rgba(4, 3, 8, 0.98)');

  // floating dust
  for (const mote of dust) {
    const y = ((mote.y - (vis * mote.speed * 0.02) % 0.9) + 0.9) % 0.9;
    const x = mote.x + Math.sin(vis * mote.drift + mote.phase) * 0.02;
    ctx.globalAlpha = 0.18 + Math.abs(Math.sin(vis * 0.6 + mote.phase)) * 0.22;
    ctx.fillStyle = `hsl(${accentHue}, 80%, 72%)`;
    ctx.beginPath();
    ctx.arc(x * width, y * height, mote.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // film grain
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 26; i += 1) {
    ctx.globalAlpha = Math.random() * 0.035;
    ctx.fillRect(Math.random() * width, Math.random() * height, 1.4, 1.4);
  }
  ctx.globalAlpha = 1;

  if (!state.playing) {
    ctx.fillStyle = 'rgba(4, 3, 9, 0.18)';
    ctx.fillRect(0, 0, width, height);
  }
}

/* ------------------------------------------------------------------ hud */

function fmt(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateHud() {
  titleEl.textContent = state.title;
  metaEl.textContent = `Серия ${state.ep}${state.dub ? ` · ${state.dub}` : ''} · ${fmt(state.time)} / ${fmt(state.duration)}`;
  qualityEl.textContent = `${state.quality}p`;
  lineEl.style.width = `${state.duration ? Math.min(100, (state.time / state.duration) * 100) : 0}%`;
  document.body.classList.toggle('is-paused', !state.playing);
}

function applyQuality() {
  canvas.style.filter = state.quality === '480'
    ? 'blur(1.05px) contrast(1.04) saturate(0.95)'
    : state.quality === '720'
      ? 'blur(0.3px)'
      : 'none';
}

/* -------------------------------------------------------------- messages */

function post(message) {
  if (window.parent === window) return;
  try {
    window.parent.postMessage({ source: 'anipes-player', ...message }, location.origin);
  } catch { /* parent gone */ }
}

function postState() {
  post({
    type: 'state',
    time: state.time,
    duration: state.duration,
    playing: state.playing,
    ep: state.ep,
  });
}

function setPlaying(next) {
  if (next && state.time >= state.duration - 0.4) state.time = 0;
  state.playing = next;
  updateHud();
  postState();
}

function seek(seconds) {
  state.time = clamp(seconds, 0, state.duration);
  updateHud();
  postState();
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.source !== 'anipes-parent') return;

  switch (data.action) {
    case 'init': {
      if (Number.isFinite(data.ep)) state.ep = Math.round(data.ep);
      if (Number.isFinite(data.duration) && data.duration > 0) state.duration = data.duration;
      if (Number.isFinite(data.time)) state.time = clamp(data.time, 0, state.duration);
      if (typeof data.playing === 'boolean') state.playing = data.playing;
      if (Number.isFinite(data.speed) && data.speed > 0) state.speed = data.speed;
      if (data.quality) state.quality = String(data.quality);
      if (typeof data.dub === 'string') state.dub = data.dub;
      applyQuality();
      updateHud();
      postState();
      break;
    }
    case 'play':
      setPlaying(true);
      break;
    case 'pause':
      setPlaying(false);
      break;
    case 'seek':
      if (Number.isFinite(data.value)) seek(data.value);
      break;
    case 'speed':
      if (Number.isFinite(data.value) && data.value > 0) state.speed = data.value;
      break;
    case 'quality':
      if (data.value) {
        state.quality = String(data.value);
        applyQuality();
        updateHud();
      }
      break;
    case 'dub':
      if (typeof data.value === 'string') {
        state.dub = data.value;
        updateHud();
      }
      break;
    default:
      break;
  }
});

/* ---------------------------------------------------------------- controls */

canvas.addEventListener('click', () => setPlaying(!state.playing));

document.addEventListener('keydown', (event) => {
  if (event.code === 'Space') {
    event.preventDefault();
    setPlaying(!state.playing);
    return;
  }
  if (event.code === 'ArrowRight') {
    event.preventDefault();
    seek(state.time + 10);
    return;
  }
  if (event.code === 'ArrowLeft') {
    event.preventDefault();
    seek(state.time - 10);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) post({ type: 'hidden' });
});

/* ------------------------------------------------------------------- loop */

function frame(now) {
  const dt = Math.min(0.06, Math.max(0, (now - last) / 1000));
  last = now;
  vis += dt;

  if (state.playing) {
    state.time = Math.min(state.duration, state.time + dt * state.speed);
    if (state.time >= state.duration) {
      state.time = state.duration;
      state.playing = false;
      updateHud();
      postState();
    }
  }

  draw();
  requestAnimationFrame(frame);
}

updateHud();
applyQuality();
post({ type: 'ready', duration: state.duration, ep: state.ep });
window.setInterval(() => {
  updateHud();
  postState();
}, 500);
requestAnimationFrame((now) => {
  last = now;
  frame(now);
});
