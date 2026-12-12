// Headless Chrome smoke test over the DevTools Protocol.
// No dependencies: Node's global fetch + WebSocket.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { seed } from '../server/seed.js';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://localhost:4173';
const PORT = 9300 + Math.floor(Math.random() * 500);
const SHOTS = join(process.cwd(), 'tools', 'shots');
const PROFILE = join(tmpdir(), `anipes-smoke-${Date.now()}`);

// The suite edits lists, progress and settings. Reset first so every run starts
// from the documented demo state instead of inheriting the previous run.
if (process.env.SMOKE_SEED !== '0') seed({ silent: true });

mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener('error', (event) => reject(new Error(`WS error: ${event.message || 'unknown'}`)), { once: true });
      this.ws.addEventListener('message', (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.id) {
          const pending = this.pending.get(msg.id);
          if (!pending) return;
          this.pending.delete(msg.id);
          if (msg.error) pending.reject(new Error(msg.error.message));
          else pending.resolve(msg.result);
          return;
        }
        const list = this.handlers.get(msg.method);
        if (list) list.forEach((fn) => fn(msg.params));
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, fn) {
    const list = this.handlers.get(method) || [];
    list.push(fn);
    this.handlers.set(method, list);
    return () => {
      const current = this.handlers.get(method) || [];
      this.handlers.set(method, current.filter((item) => item !== fn));
    };
  }
}

const results = [];
const consoleErrors = [];
const consoleWarnings = [];

function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

async function evalJs(cdp, expression) {
  const response = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (response.exceptionDetails) {
    const description = response.exceptionDetails.exception?.description || response.exceptionDetails.text;
    throw new Error(description);
  }
  return response.result.value;
}

async function waitFor(cdp, expression, timeout = 8000, label = expression) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = await evalJs(cdp, expression);
      if (value) return value;
    } catch { /* keep polling */ }
    await sleep(120);
  }
  throw new Error(`Timeout: ${label}`);
}

async function shot(cdp, name) {
  const capture = () => Promise.race([
    cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('screenshot timed out')), 8000)),
  ]);

  let data;
  try {
    ({ data } = await capture());
  } catch {
    // Headless Chrome can stall on a composited overlay. Freeze effects and retry once.
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        if (document.getElementById('shot-mode')) return;
        const style = document.createElement('style');
        style.id = 'shot-mode';
        style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';
        document.head.append(style);
      })()`,
    });
    await sleep(300);
    ({ data } = await capture());
    await cdp.send('Runtime.evaluate', { expression: "document.getElementById('shot-mode')?.remove()" });
  }

  const file = join(SHOTS, `${name}.png`);
  const bytes = Buffer.from(data, 'base64');
  for (let attempt = 0; ; attempt += 1) {
    try {
      writeFileSync(file, bytes);
      return;
    } catch (error) {
      // Windows can hold a short lock while the previous frame is flushed.
      if (attempt >= 4) throw error;
      await sleep(250);
    }
  }
}

async function setViewport(cdp, width, height, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
    screenWidth: width,
    screenHeight: height,
  });
}

async function goHash(cdp, hash, selector) {
  await evalJs(cdp, `location.hash = ${JSON.stringify(hash)}`);
  if (selector) await waitFor(cdp, `!!document.querySelector(${JSON.stringify(selector)})`, 10000, selector);
  await sleep(450);
}

(async () => {
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-extensions',
    '--autoplay-policy=no-user-gesture-required',
    '--hide-scrollbars',
    '--window-size=1440,1000',
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    let targets = null;
    for (let i = 0; i < 60; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
        if (res.ok) {
          targets = await res.json();
          if (targets.length) break;
        }
      } catch { /* starting up */ }
      await sleep(250);
    }
    if (!targets?.length) throw new Error('Chrome DevTools endpoint never came up');

    const page = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      const text = params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      consoleErrors.push(text);
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      consoleErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception');
    });
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry;
      if (!entry) return;
      // A stalled or aborted request to an outside media host is a network
      // condition, not an app defect: the player reports it and the opening
      // checks are skipped instead. Everything served by the app stays fatal.
      const externalStall = entry.source === 'network'
        && /ERR_(TIMED_OUT|ABORTED)/.test(entry.text || '')
        && !String(entry.url || '').startsWith('http://127.0.0.1');
      if (entry.level === 'error') {
        if (externalStall) consoleWarnings.push(`network: ${entry.text}`);
        else consoleErrors.push(`${entry.source}: ${entry.text}`);
      }
      if (entry.level === 'warning') consoleWarnings.push(`${entry.source}: ${entry.text}`);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await setViewport(cdp, 1440, 1000, false);

    // ------------------------------------------------------- stream service
    const streamStatus = await fetch(`${BASE}/api/streams/status`).then((r) => r.json()).catch(() => ({}));
    check('stream sidecar is up', streamStatus.running === true && !streamStatus.error, streamStatus.library || '');
    const unknownPlay = await fetch(`${BASE}/api/play/does-not-exist`).then((r) => r.status).catch(() => 0);
    check('stream proxy rejects unknown ids', unknownPlay === 404, String(unknownPlay));

    const assetResponse = await fetch(`${BASE}/assets/js/app.js`).catch(() => null);
    const assetCache = assetResponse?.headers.get('cache-control') || 'none';
    check('app assets revalidate instead of hard caching', /no-cache|no-store/.test(assetCache), assetCache);

    // ---------------------------------------------------------------- home
    await cdp.send('Page.navigate', { url: `${BASE}/` });
    await waitFor(cdp, "document.querySelector('.hero h1')?.textContent?.length > 0", 12000, 'hero');
    await sleep(700);

    const heroTitle = await evalJs(cdp, "document.querySelector('.hero h1').textContent.trim()");
    const heroDots = await evalJs(cdp, "document.querySelectorAll('[data-hero-dot]').length");
    const cardCount = await evalJs(cdp, "document.querySelectorAll('.card').length");
    const sectionCount = await evalJs(cdp, "document.querySelectorAll('.section').length");
    check('home hero renders', heroTitle.length > 1, heroTitle);
    check('home carousel has 5 slides', heroDots === 5, String(heroDots));
    check('home rows show cards', cardCount >= 20, String(cardCount));
    check('home sections render', sectionCount >= 5, String(sectionCount));
    check('home no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'));
    check('desktop header hides menu toggle', await evalJs(cdp, "getComputedStyle(document.querySelector('.menu-toggle')).display === 'none'"));
    check('wordmark reads anipes', (await evalJs(cdp, "document.querySelector('.brand-word')?.textContent?.trim()")) === 'anipes');
    await shot(cdp, '01-home-dark');

    await evalJs(cdp, "document.querySelector('[data-hero-next]').click()");
    await sleep(800);
    const heroNext = await evalJs(cdp, "document.querySelector('.hero h1').textContent.trim()");
    check('hero next slide switches', heroNext !== heroTitle, `${heroTitle} -> ${heroNext}`);

    await evalJs(cdp, "document.querySelector('[data-theme-toggle]').click()");
    await sleep(500);
    check('theme toggles to light', await evalJs(cdp, "document.documentElement.dataset.theme === 'light'"));
    await shot(cdp, '02-home-light');
    await evalJs(cdp, "document.querySelector('[data-theme-toggle]').click()");
    await sleep(400);

    // ----------------------------------------------------- route stability
    // Swapping pages used to collapse the document for a frame: the footer flew
    // into view and the next page pushed it away, which reads as a twitch. With
    // the pending floor in place this run measures a few thousandths, so the
    // budget is tight enough to catch a page that starts jumping again.
    const routeShift = await evalJs(cdp, `(async () => {
      const shifts = [];
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) shifts.push({ v: e.value });
      });
      po.observe({ type: 'layout-shift', buffered: false });
      const go = async (hash) => {
        [...document.querySelectorAll('.main-nav a')].find((a) => a.getAttribute('href') === hash)?.click();
        await new Promise((r) => setTimeout(r, 1200));
      };
      await go('#/catalog');
      // A filtered catalog renders its active-filter row from the URL, before
      // the fetch. Without that the row appeared late and pushed the grid down.
      location.hash = '#/catalog?genre=' + encodeURIComponent('Экшен');
      await new Promise((r) => setTimeout(r, 1200));
      await go('#/schedule');
      await go('#/game');
      await go('#/');
      po.disconnect();
      return Number(shifts.reduce((sum, s) => sum + s.v, 0).toFixed(4));
    })()`);
    check('route changes keep the page steady', routeShift < 0.06, `CLS ${routeShift}`);

    // ------------------------------------------------------------ skip link
    await evalJs(cdp, "document.querySelector('.skip-link').click()");
    await sleep(200);
    check('skip link focuses main without changing route', await evalJs(cdp, "!location.hash.startsWith('#app') && document.activeElement === document.getElementById('app')"));

    // ------------------------------------------------------------ search
    await evalJs(cdp, "document.querySelector('[data-search]').click()");
    await waitFor(cdp, "!!document.querySelector('.search-panel')", 4000, 'search panel');
    await evalJs(cdp, "const i=document.querySelector('.search-input'); i.value='фрирен'; i.dispatchEvent(new Event('input',{bubbles:true}));");
    await waitFor(cdp, "document.querySelectorAll('[data-result]').length > 0", 6000, 'search results');
    check('search finds titles', true, await evalJs(cdp, "document.querySelector('[data-result] b').textContent"));
    await shot(cdp, '02b-search-dark');
    await evalJs(cdp, "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await sleep(300);
    check('search closes on escape', await evalJs(cdp, "!document.querySelector('.search-panel')"));

    // -------------------------------------------------------- guest gates
    await goHash(cdp, '#/profile', '.profile-gate');
    check('guest profile shows auth gate', await evalJs(cdp, "!!document.querySelector('[data-gate-login]')"));
    await evalJs(cdp, "document.querySelector('[data-gate-login]').click()");
    await waitFor(cdp, "!!document.querySelector('#auth-form')", 4000, 'gate login modal');
    check('gate login opens auth modal', await evalJs(cdp, "!!document.querySelector('#auth-form')"));
    await sleep(500);
    await shot(cdp, '02c-auth-modal-dark');
    await evalJs(cdp, "document.querySelector('.modal [data-close]').click()");
    await sleep(300);

    // ------------------------------------------------------------- catalog
    await goHash(cdp, '#/catalog', '[data-count]');
    await waitFor(cdp, "document.querySelector('[data-count]')?.textContent?.includes('Найдено')", 10000, 'catalog count');
    const catalogTotal = await evalJs(cdp, "Number(document.querySelector('[data-count] b')?.textContent || 0)");
    const catalogCards = await evalJs(cdp, "document.querySelectorAll('[data-grid] .card').length");
    check('catalog total loads', catalogTotal >= 200, String(catalogTotal));
    check('catalog first page renders', catalogCards > 0, String(catalogCards));
    check('catalog no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'));
    await shot(cdp, '03-catalog-dark');

    if (await evalJs(cdp, "!!document.querySelector('[data-more]')")) {
      const before = await evalJs(cdp, "document.querySelectorAll('[data-grid] .card').length");
      await evalJs(cdp, "document.querySelector('[data-more]').scrollIntoView({block:'center'})");
      await evalJs(cdp, "document.querySelector('[data-more]').click()");
      await sleep(900);
      const after = await evalJs(cdp, "document.querySelectorAll('[data-grid] .card').length");
      check('catalog load more appends', after > before, `${before} -> ${after}`);
    } else {
      check('catalog load more button exists', false, 'no button');
    }

    await evalJs(cdp, "document.querySelector('.filters [data-genre]').click()");
    await sleep(800);
    check('catalog genre filter applies', await evalJs(cdp, "!!document.querySelector('.active-filter')"));
    check('catalog url keeps filter', await evalJs(cdp, "location.hash.includes('genre=')"));
    await evalJs(cdp, "document.querySelector('.filters [data-reset]').click()");
    await sleep(800);
    check('catalog reset clears filters', await evalJs(cdp, "document.querySelectorAll('.active-filter').length === 0"));

    await evalJs(cdp, "const s=document.querySelector('[data-sort]'); s.value='shikimori'; s.dispatchEvent(new Event('change',{bubbles:true}));");
    await sleep(800);
    check('catalog sort updates url', await evalJs(cdp, "location.hash.includes('sort=shikimori')"));

    const firstHref = await evalJs(cdp, "document.querySelector('[data-grid] .card-art').getAttribute('href')");
    await evalJs(cdp, "document.querySelector('[data-grid] .card-art').click()");
    await waitFor(cdp, "!!document.querySelector('.title-info h1')", 8000, 'card navigation');
    check('card opens title page', await evalJs(cdp, "location.hash === " + JSON.stringify(firstHref)), firstHref);

    // --------------------------------------------------------------- title
    await goHash(cdp, '#/title/sousou-no-frieren', '.ep-row');
    await waitFor(cdp, "document.querySelector('.comment')", 10000, 'existing comments');
    const titleName = await evalJs(cdp, "document.querySelector('.title-info h1').textContent.trim()");
    const episodeRows = await evalJs(cdp, "document.querySelectorAll('[data-ep-row]').length");
    const commentCount = await evalJs(cdp, "document.querySelectorAll('.comment').length");
    check('title page opens', titleName === 'Провожающая в последний путь Фрирен', titleName);
    check('title episodes render', episodeRows > 0, String(episodeRows));
    check('title comments render', commentCount >= 1, String(commentCount));
    check('Shikimori rating shown', await evalJs(cdp, "!!document.querySelector('.rating-pill--shikimori b')"));
    check('MAL rating shown', await evalJs(cdp, "!!document.querySelector('.rating-pill--mal b')"));
    check('rating links point to sources', await evalJs(cdp, "(() => { const h=[...document.querySelectorAll('.rating-pill')].map((a) => a.href).join(' '); return h.includes('shikimori.io') && h.includes('myanimelist.net'); })()"));
    check('facts include age rating', await evalJs(cdp, "[...document.querySelectorAll('.facts dt')].some((dt) => dt.textContent === 'Возраст')"));
    await shot(cdp, '04-title-dark');

    await evalJs(cdp, "document.querySelector('[data-tab=\"about\"]').click()");
    await sleep(300);
    check('title about tab switches', await evalJs(cdp, "!document.querySelector('[data-panel=\"about\"]').hidden"));
    check('about shows external sources', await evalJs(cdp, "document.querySelectorAll('[data-panel=\"about\"] .source-link').length >= 3"));
    await evalJs(cdp, "document.querySelector('[data-tab=\"comments\"]').click()");
    await sleep(300);
    check('title comments tab switches', await evalJs(cdp, "!document.querySelector('[data-panel=\"comments\"]').hidden"));
    await evalJs(cdp, "document.querySelector('[data-tab=\"episodes\"]').click()");
    await sleep(300);

    await evalJs(cdp, "document.querySelector('[data-status=\"planned\"]').click()");
    await waitFor(cdp, "!!document.querySelector('.modal-backdrop')", 4000, 'auth modal from status');
    check('guest status click opens auth', await evalJs(cdp, "!!document.querySelector('#auth-form')"));
    await evalJs(cdp, "document.querySelector('.modal [data-close]').click()");
    await sleep(300);

    check('real HLS video mounts', await evalJs(cdp, "!!document.querySelector('[data-video]') && !document.querySelector('[data-video]').hidden && document.querySelector('[data-trailer]').hidden"));
    check('vendor HLS loads', await evalJs(cdp, "!!window.Hls && window.Hls.isSupported()"));
    check('video poster is set', await evalJs(cdp, "(() => { const p=document.querySelector('[data-video]').getAttribute('poster') || ''; return p.startsWith('/media/') || p.startsWith('https://anilibria.top'); })()"));
    await waitFor(cdp, "document.querySelectorAll('[data-top-dub] option').length >= 3", 25000, 'dubbing list');
    await waitFor(cdp, "document.querySelectorAll('[data-top-dub] option:not([disabled])').length >= 2", 25000, 'remote dubbings');
    check('dubbing list comes from the player', await evalJs(cdp, "document.querySelectorAll('[data-top-dub] option:not([disabled])').length >= 2"));
    check('dubbing options name providers', await evalJs(cdp, "(() => { const o=document.querySelector('[data-top-dub] option:not([disabled])'); return (o.getAttribute('title') || '').includes('Потоки:'); })()"));
    check('top bar holds episode, dubbing and source', await evalJs(cdp, "!!document.querySelector('[data-top-ep]') && !!document.querySelector('[data-top-dub]') && !!document.querySelector('[data-top-source]')"));
    check('speed and quality sit in the top bar', await evalJs(cdp, "!!document.querySelector('.player-top [data-speed]') && !!document.querySelector('.player-top [data-quality]')"));
    check('dubbing note credits the resolver', await evalJs(cdp, "document.querySelector('.player-block .form-hint').textContent.includes('anime-dl-core')"));

    await evalJs(cdp, "document.querySelector('[data-big-play]').click()");
    await sleep(5000);
    const timeText = await evalJs(cdp, "document.querySelector('[data-time]').textContent.trim()");
    const playLabel = await evalJs(cdp, "document.querySelector('[data-play]').getAttribute('aria-label')");
    check('player starts real playback', !timeText.startsWith('00:00') || playLabel === 'Пауза', `${timeText}, ${playLabel}`);

    await evalJs(cdp, "const q=document.querySelector('[data-quality]'); q.value='720'; q.dispatchEvent(new Event('change',{bubbles:true}));");
    await sleep(900);
    check('quality switch updates caption', await evalJs(cdp, "document.querySelector('[data-current-label]').textContent.includes('720p')"));
    await shot(cdp, '05-title-playing');

    // ------------------------------------------------------- player controls
    await evalJs(cdp, "document.querySelector('[data-settings]').click()");
    await sleep(450);
    check('in-player picker opens', await evalJs(cdp, "!document.querySelector('[data-picker]').hidden && document.querySelector('[data-player]').classList.contains('is-picker-open')"));
    check('picker keeps skip toggles', await evalJs(cdp, "!!document.querySelector('[data-auto-op]') && !!document.querySelector('[data-auto-ed]')"));
    check('picker points to the top controls', await evalJs(cdp, "document.querySelector('[data-picker]').textContent.includes('верхней панели')"));
    await shot(cdp, '05c-player-picker');

    await evalJs(cdp, "(() => { const v=document.querySelector('[data-video]'), r=document.querySelector('[data-volume]'); r.value='40'; r.dispatchEvent(new Event('input',{bubbles:true})); })()");
    check('volume slider sets playback volume', await evalJs(cdp, "Math.abs(document.querySelector('[data-video]').volume - 0.4) < 0.02"), await evalJs(cdp, "document.querySelector('[data-video]').volume"));
    await evalJs(cdp, "document.querySelector('[data-mute]').click()");
    check('mute button mutes', await evalJs(cdp, "document.querySelector('[data-video]').muted"));
    await evalJs(cdp, "document.querySelector('[data-mute]').click()");
    check('mute button restores sound', await evalJs(cdp, "!document.querySelector('[data-video]').muted"));

    await evalJs(cdp, "(() => { const s=document.querySelector('[data-speed]'); s.value='1.5'; s.dispatchEvent(new Event('change',{bubbles:true})); })()");
    check('speed control changes rate', await evalJs(cdp, "Math.abs(document.querySelector('[data-video]').playbackRate - 1.5) < 0.01"), await evalJs(cdp, "document.querySelector('[data-video]').playbackRate"));
    await evalJs(cdp, "(() => { const s=document.querySelector('[data-speed]'); s.value='1'; s.dispatchEvent(new Event('change',{bubbles:true})); })()");

    await evalJs(cdp, "document.querySelector('[data-picker-close]').click()");
    await sleep(300);
    check('picker closes on demand', await evalJs(cdp, "document.querySelector('[data-picker]').hidden"));

    const tapBefore = await evalJs(cdp, "document.querySelector('[data-video]').currentTime");
    await evalJs(cdp, "(() => { const s=document.querySelector('[data-stage]'); const r=s.getBoundingClientRect(); const x=r.left+r.width*0.9; const y=r.top+r.height*0.5; const o={bubbles:true,clientX:x,clientY:y}; s.dispatchEvent(new MouseEvent('click',o)); s.dispatchEvent(new MouseEvent('click',o)); })()");
    await sleep(350);
    const tapAfter = await evalJs(cdp, "document.querySelector('[data-video]').currentTime");
    check('double tap right skips forward', tapAfter - tapBefore >= 8, `${tapBefore} -> ${tapAfter}`);

    await evalJs(cdp, "(() => { const s=document.querySelector('[data-stage]'); s.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); })()");
    await sleep(420);
    const heldRate = await evalJs(cdp, "document.querySelector('[data-video]').playbackRate");
    check('press and hold plays at 2x', Math.abs(heldRate - 2) < 0.01, String(heldRate));
    check('hold shows 2x badge', await evalJs(cdp, "!document.querySelector('[data-fast-badge]').hidden"));
    await evalJs(cdp, "(() => { const s=document.querySelector('[data-stage]'); s.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); })()");
    await sleep(220);
    check('release restores speed', await evalJs(cdp, "Math.abs(document.querySelector('[data-video]').playbackRate - 1) < 0.01"), await evalJs(cdp, "document.querySelector('[data-video]').playbackRate"));

    await sleep(3200);
    check('controls auto-hide while playing', await evalJs(cdp, "document.querySelector('[data-player]').classList.contains('is-controls-hidden')"));
    await evalJs(cdp, "document.querySelector('[data-stage]').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))");
    await sleep(200);
    check('pointer move brings controls back', await evalJs(cdp, "!document.querySelector('[data-player]').classList.contains('is-controls-hidden')"));

    // ------------------------------------------------------ opening skip
    await goHash(cdp, '#/title/kimetsu-no-yaiba?ep=2', '.ep-row');
    await waitFor(cdp, "document.querySelector('.title-info h1')?.textContent.includes('Клинок')", 15000, 'kimetsu title');
    check('episode deep link opens the requested episode', (await evalJs(cdp, "document.querySelector('[data-current-label]')?.textContent || ''")).includes('2'), await evalJs(cdp, "document.querySelector('[data-current-label]')?.textContent"));
    // The CDN behind AniLibria can stall for minutes on a bad network day. When
    // the manifest never arrives there is nothing to skip in, so report the
    // segment as skipped instead of failing the whole suite.
    const skipReady = await waitFor(cdp, "document.querySelector('[data-video]')?.readyState >= 1", 25000, 'episode metadata for skip')
      .then(() => true).catch(() => false);
    if (skipReady) {
      await evalJs(cdp, "(() => { const v=document.querySelector('[data-video]'); v.currentTime = 70; v.dispatchEvent(new Event('timeupdate')); })()");
      await sleep(900);
      check('skip opening button appears in range', await evalJs(cdp, "!document.querySelector('[data-skip]').hidden && document.querySelector('[data-skip-text]').textContent.includes('опенинг')"), await evalJs(cdp, "document.querySelector('[data-skip-text]').textContent"));
      const skipBefore = await evalJs(cdp, "document.querySelector('[data-video]').currentTime");
      await evalJs(cdp, "document.querySelector('[data-skip-btn]').click()");
      await sleep(450);
      const skipAfter = await evalJs(cdp, "document.querySelector('[data-video]').currentTime");
      check('skip opening jumps past the opening', skipAfter - skipBefore >= 60, `${skipBefore} -> ${skipAfter}`);
      await shot(cdp, '05d-opening-skip');
    } else {
      console.log('SKIP  opening skip checks: the AniLibria CDN did not deliver episode metadata');
    }
    await goHash(cdp, '#/title/sousou-no-frieren', '.ep-row');
    await waitFor(cdp, "document.querySelector('.title-info h1')?.textContent.includes('Фрирен')", 15000, 'frieren title');
    await sleep(700);

    check('player source list renders', await evalJs(cdp, "document.querySelectorAll('[data-top-source] option').length >= 1"));

    // ------------------------------------------------- styled top-bar selects
    const topSelects = await evalJs(cdp, "document.querySelectorAll('.player-top .pt-select').length");
    check('top bar renders styled listboxes', topSelects >= 5
      && await evalJs(cdp, "document.querySelectorAll('.player-top .pt-trigger').length === document.querySelectorAll('.player-top .pt-select select').length"), String(topSelects));
    check('native selects stay clipped for page logic', await evalJs(cdp, "(() => { const s=document.querySelector('.pt-select select'); return s.classList.contains('pt-native') && s.getBoundingClientRect().width <= 2 && !!s.closest('.pt-select'); })()"));
    await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 3000, 'pt menu');
    check('dropdown opens a designed menu', await evalJs(cdp, "document.querySelectorAll('.pt-menu .pt-option').length >= 3"));
    await evalJs(cdp, "document.querySelector('.pt-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
    await sleep(180);
    check('dropdown supports arrow keys', await evalJs(cdp, "document.activeElement?.classList.contains('pt-option')"));
    await evalJs(cdp, "document.querySelector('.pt-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await sleep(180);
    check('dropdown closes on escape', await evalJs(cdp, "!document.querySelector('.pt-menu') && document.querySelector('.pt-select--speed .pt-trigger').getAttribute('aria-expanded') === 'false'"));
    await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 3000, 'pt menu again');
    await evalJs(cdp, "(() => { const o=[...document.querySelectorAll('.pt-menu .pt-option')].find((b)=>b.textContent.trim()==='1.5x'); o?.click(); })()");
    await sleep(400);
    check('dropdown selection syncs the trigger', await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').textContent.trim() === '1.5x'"));
    await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 3000, 'pt menu restore');
    await evalJs(cdp, "(() => { const o=[...document.querySelectorAll('.pt-menu .pt-option')].find((b)=>b.textContent.trim()==='1x'); o?.click(); })()");
    await sleep(400);

    const remoteDub = await evalJs(cdp, "(() => { const s=document.querySelector('[data-top-dub]'); const o=[...s.options].find((x) => !x.disabled && x.value !== 'AniLibria'); if (!o) return ''; s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true})); return o.value; })()");
    if (remoteDub) {
      await waitFor(cdp, "document.querySelector('[data-player-status]').textContent.includes('Источник')", 40000, 'remote dub resolved');
      check('remote dubbing gives provider sources', await evalJs(cdp, "document.querySelectorAll('[data-top-source] option[value^=\"remote:\"]').length >= 1"), remoteDub);
      check('remote dubbing reports its source', await evalJs(cdp, "document.querySelector('[data-player-status]').textContent.includes('Источник')"), await evalJs(cdp, "document.querySelector('[data-player-status]').textContent"));
      await evalJs(cdp, "document.querySelector('[data-big-play]').click()");
      await waitFor(cdp, "!document.querySelector('[data-time]').textContent.trim().startsWith('00:00')", 20000, 'remote playback');
      check('remote dubbing plays video', await evalJs(cdp, "!document.querySelector('[data-time]').textContent.trim().startsWith('00:00')"), await evalJs(cdp, "document.querySelector('[data-time]').textContent.trim()"));
      await shot(cdp, '05b-title-remote-dub');
      await evalJs(cdp, "(() => { const s=document.querySelector('[data-top-dub]'); s.value='AniLibria'; s.dispatchEvent(new Event('change',{bubbles:true})); })()");
      await sleep(700);
    }

    // --------------------------------------------------------------- login
    await evalJs(cdp, "document.querySelector('[data-login]').click()");
    await waitFor(cdp, "!!document.querySelector('#auth-form')", 4000, 'login modal');
    await evalJs(cdp, "document.querySelector('[data-demo]').click()");
    await waitFor(cdp, "!!document.querySelector('.avatar-btn')", 10000, 'logged in header');
    const nickname = await evalJs(cdp, "document.querySelector('.avatar-btn .avatar-name')?.textContent?.trim()");
    check('demo login works', nickname === 'kuro_neko', nickname || 'no name');
    check('token stored', await evalJs(cdp, "!!localStorage.getItem('anipes.token')"));

    await goHash(cdp, '#/title/sousou-no-frieren?tab=episodes', '.ep-row');
    await sleep(900);
    check('title shows saved status', await evalJs(cdp, "document.querySelector('[data-status=\"watching\"]').getAttribute('aria-pressed') === 'true'"));
    check('title shows progress strip', await evalJs(cdp, "!!document.querySelector('[data-track] .progress')"));
    await shot(cdp, '06-title-authed');

    await evalJs(cdp, "document.querySelector('[data-bell]').click()");
    await waitFor(cdp, "!document.querySelector('[data-bell-panel]').hidden", 4000, 'bell panel');
    await waitFor(cdp, "document.querySelectorAll('[data-bell-list] a').length > 0", 8000, 'bell items');
    check('notifications render', true, `${await evalJs(cdp, "document.querySelectorAll('[data-bell-list] a').length")} items`);
    await evalJs(cdp, "document.body.click()");
    await sleep(250);

    await evalJs(cdp, "document.querySelector('[data-status=\"planned\"]').click()");
    await sleep(800);
    check('status switch sets planned', await evalJs(cdp, "document.querySelector('[data-status=\"planned\"]').getAttribute('aria-pressed') === 'true'"));
    await evalJs(cdp, "document.querySelector('[data-status=\"watching\"]').click()");
    await sleep(800);
    check('status switch restores watching', await evalJs(cdp, "document.querySelector('[data-status=\"watching\"]').getAttribute('aria-pressed') === 'true'"));

    await evalJs(cdp, "document.querySelector('[data-stars] [data-score=\"8\"]').click()");
    await sleep(800);
    check('score star updates entry', await evalJs(cdp, "document.querySelector('[data-score-value]').textContent.includes('8')"),
      await evalJs(cdp, "document.querySelector('[data-score-value]').textContent"));
    await evalJs(cdp, "document.querySelector('[data-stars] [data-score=\"9\"]').click()");
    await sleep(800);
    check('score restores nine', await evalJs(cdp, "document.querySelector('[data-score-value]').textContent.includes('9')"));

    // ------------------------------------------------------------- profile
    await goHash(cdp, '#/profile', '.stat-card');
    await waitFor(cdp, "document.querySelectorAll('.mylist-card').length > 0", 10000, 'mylist cards');
    const statCards = await evalJs(cdp, "document.querySelectorAll('.stat-card').length");
    const myCards = await evalJs(cdp, "document.querySelectorAll('.mylist-card').length");
    check('profile stats render', statCards === 4, String(statCards));
    check('profile list cards render', myCards > 10, String(myCards));

    await evalJs(cdp, "document.querySelector('[data-list-filter=\"watching\"]').click()");
    await sleep(300);
    const watchingCards = await evalJs(cdp, "document.querySelectorAll('.mylist-card').length");
    check('profile status filter works', watchingCards === 6, String(watchingCards));
    await shot(cdp, '07-profile-lists');

    await goHash(cdp, '#/profile/history', '.history-row');
    const historyRows = await evalJs(cdp, "document.querySelectorAll('.history-row').length");
    check('profile history renders', historyRows > 10, String(historyRows));
    await shot(cdp, '08-profile-history');

    await goHash(cdp, '#/profile/settings', '[data-settings]');
    check('profile settings form renders', await evalJs(cdp, "document.querySelector('#set-nickname').value === 'kuro_neko'"));
    await evalJs(cdp, "const r=document.querySelector('[data-hue]'); r.value='120'; r.dispatchEvent(new Event('input',{bubbles:true}));");
    await sleep(200);
    check('avatar hue preview updates', await evalJs(cdp, "document.querySelector('[data-avatar-preview]').style.getPropertyValue('--h') === '120'"));
    await evalJs(cdp, "(()=>{const n=document.querySelector('#set-nickname'); n.value='x'; document.querySelector('[data-settings]').requestSubmit();})()");
    await sleep(400);
    check('settings validation blocks short nick', await evalJs(cdp, "document.querySelector('[data-settings-error]').textContent.includes('2')"));
    await evalJs(cdp, "(()=>{const n=document.querySelector('#set-nickname'); n.value='kuro_neko'; n.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-settings]').requestSubmit();})()");
    await waitFor(cdp, "!document.querySelector('[data-settings] button[type=\"submit\"]').disabled", 8000, 'settings save');
    check('settings save clears error and keeps hue', await evalJs(cdp, "document.querySelector('[data-avatar-preview]').style.getPropertyValue('--h') === '120' && document.querySelector('[data-settings-error]').textContent === ''"));
    await evalJs(cdp, "(()=>{const r=document.querySelector('[data-hue]'); r.value='268'; r.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-settings]').requestSubmit();})()");
    await sleep(900);
    await shot(cdp, '09-profile-settings');

    // ------------------------------------------------------------ schedule
    await goHash(cdp, '#/schedule', '.day-col');
    const dayCols = await evalJs(cdp, "document.querySelectorAll('.day-col').length");
    const dayItems = await evalJs(cdp, "document.querySelectorAll('.day-item').length");
    check('schedule shows seven days', dayCols === 7, String(dayCols));
    check('schedule has episodes', dayItems > 0, String(dayItems));
    check('schedule marks today', await evalJs(cdp, "!!document.querySelector('.day-col.is-today')"));
    check('schedule hint follows the grid', await evalJs(cdp, "!!document.querySelector('[data-week-hint] .form-hint')"));
    check('schedule range shows real dates', await evalJs(cdp, "!document.querySelector('.week-range').textContent.includes('Загрузка')"));
    const rangeBefore = await evalJs(cdp, "document.querySelector('.week-range')?.textContent");
    await evalJs(cdp, "document.querySelector('.week-nav a[aria-label=\"Следующая неделя\"]')?.click()");
    await sleep(1000);
    await waitFor(cdp, "document.querySelector('.week-range')?.textContent !== " + JSON.stringify(rangeBefore), 8000, 'next week range');
    check('schedule week navigation works', await evalJs(cdp, "location.hash.includes('offset=1')"));
    await shot(cdp, '10-schedule');

    // ----------------------------------------------------------------- game
    await goHash(cdp, '#/game', '.game-page');
    await waitFor(cdp, "document.querySelector('.game-art img')?.complete", 8000, 'game art');
    const gameArt = await evalJs(cdp, "document.querySelector('.game-art img')?.naturalWidth || 0");
    const gameDots = await evalJs(cdp, "document.querySelectorAll('.game-dot').length");
    const gameHints = await evalJs(cdp, "document.querySelectorAll('.game-hint').length");
    check('daily game renders a character', gameArt > 100, `${gameArt}px`);
    check('game offers six attempts and three hints', gameDots === 6 && gameHints === 3, `${gameDots}/${gameHints}`);
    check('game page no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));

    // The answer is fetched without a token, so the demo user's own run stays
    // untouched. Knowing it lets the test pick a decoy that is not the answer.
    const answerTitle = await evalJs(cdp, "fetch('/api/game/daily/giveup',{method:'POST'}).then((r)=>r.json()).then((d)=>d.answer?.anime?.ru || '')");
    check('daily answer resolves', Boolean(answerTitle), answerTitle || 'empty');
    const decoy = await evalJs(cdp, `fetch('/api/search?q=' + encodeURIComponent('наруто')).then((r)=>r.json()).then((d)=>((d.items||[]).find((t)=>t.ru && t.ru !== ${JSON.stringify(answerTitle)})||{}).ru || '')`);
    check('catalog offers a decoy title', Boolean(decoy), decoy || 'empty');

    await evalJs(cdp, `(() => { const i=document.querySelector('[data-input]'); i.value=${JSON.stringify(decoy)}; document.querySelector('[data-form]').requestSubmit(); })()`);
    await waitFor(cdp, "document.querySelectorAll('.game-guess').length >= 1", 6000, 'wrong guess');
    check('wrong guess is recorded', await evalJs(cdp, "!!document.querySelector('.game-guess.is-wrong')"));
    check('typed guess gets year feedback', await evalJs(cdp, "!!document.querySelector('.game-guess.is-wrong small')?.textContent.includes('год')"),
      await evalJs(cdp, "document.querySelector('.game-guess.is-wrong small')?.textContent || ''"));
    check('first hint unlocks after a miss', await evalJs(cdp, "document.querySelectorAll('.game-hint.is-open').length === 1"));
    check('attempt progress updates', await evalJs(cdp, "document.querySelector('.game-progress-text')?.textContent.includes('1 из 6')"));
    await shot(cdp, '10b-game-miss');

    await evalJs(cdp, `(() => { const i=document.querySelector('[data-input]'); i.value=${JSON.stringify(decoy)}; document.querySelector('[data-form]').requestSubmit(); })()`);
    await sleep(900);
    check('repeat guess does not spend an attempt',
      (await evalJs(cdp, "document.querySelectorAll('.game-guess').length")) === 1
      && (await evalJs(cdp, "document.querySelector('.game-progress-text')?.textContent.includes('1 из 6')")),
      await evalJs(cdp, "document.querySelector('.game-progress-text')?.textContent || ''"));

    await evalJs(cdp, `(() => { const i=document.querySelector('[data-input]'); i.value=${JSON.stringify(answerTitle)}; document.querySelector('[data-form]').requestSubmit(); })()`);
    await waitFor(cdp, "!!document.querySelector('.game-result-card.is-win')", 8000, 'game win');
    check('correct guess wins the round', await evalJs(cdp, "document.querySelector('.game-result-card').classList.contains('is-win')"));
    check('win bumps the streak', (await evalJs(cdp, "document.querySelector('[data-streak]').textContent.trim()")) === '1');
    check('finished game locks the input', await evalJs(cdp, "document.querySelector('[data-input]').disabled"));
    await shot(cdp, '10c-game-win');

    await goHash(cdp, '#/', '.hero h1');
    await goHash(cdp, '#/game', '.game-page');
    await waitFor(cdp, "!!document.querySelector('.game-result-card')", 8000, 'saved game result');
    check('streak survives a reload', (await evalJs(cdp, "document.querySelector('[data-streak]').textContent.trim()")) === '1');

    // -------------------------------------------------------------- mobile
    await setViewport(cdp, 390, 844, true);
    await goHash(cdp, '#/', '.hero h1');
    await sleep(600);
    check('mobile home no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    check('mobile header shows menu toggle', await evalJs(cdp, "getComputedStyle(document.querySelector('.menu-toggle')).display !== 'none'"));
    await shot(cdp, '11-mobile-home');

    await evalJs(cdp, "document.querySelector('[data-drawer]').click()");
    await waitFor(cdp, "!!document.querySelector('.drawer-backdrop.is-open')", 4000, 'drawer');
    await sleep(450);
    check('mobile drawer opens', await evalJs(cdp, "document.querySelectorAll('.drawer-nav a').length >= 4"));
    check('mobile drawer panel is on screen', await evalJs(cdp, "(() => { const r = document.querySelector('.drawer').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1 && r.width > 200; })()"));
    await shot(cdp, '12-mobile-drawer');
    await evalJs(cdp, "document.querySelector('[data-drawer-close]').click()");
    await sleep(400);

    await goHash(cdp, '#/catalog', '[data-filters-open]');
    await sleep(500);
    check('mobile catalog no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await evalJs(cdp, "document.querySelector('[data-filters-open]').click()");
    await waitFor(cdp, "!!document.querySelector('.filters.is-open')", 4000, 'filters open');
    check('mobile filters open', await evalJs(cdp, "document.querySelector('.filters').classList.contains('is-open')"));
    await sleep(450);
    await shot(cdp, '13-mobile-filters');
    await evalJs(cdp, "document.querySelector('[data-filters-close]').click()");
    await sleep(350);

    await goHash(cdp, '#/title/sousou-no-frieren', '.ep-row');
    await sleep(700);
    check('mobile title no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '14-mobile-title');

    await evalJs(cdp, "document.querySelector('[data-player]').scrollIntoView({block:'center'})");
    await sleep(400);
    await evalJs(cdp, "document.querySelector('.pt-select--dub .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 4000, 'mobile select sheet');
    await sleep(350);
    check('mobile dropdown becomes a bottom sheet', await evalJs(cdp, "document.querySelector('.pt-menu').classList.contains('pt-menu--sheet') && !!document.querySelector('.pt-scrim')"));
    check('mobile sheet stays on screen', await evalJs(cdp, "(() => { const r=document.querySelector('.pt-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })()"));
    await shot(cdp, '14a-mobile-select-sheet');
    await evalJs(cdp, "document.querySelector('.pt-scrim').click()");
    await sleep(300);
    check('mobile sheet closes on backdrop tap', await evalJs(cdp, "!document.querySelector('.pt-menu') && !document.querySelector('.pt-scrim')"));

    await goHash(cdp, '#/game', '.game-page');
    await sleep(500);
    check('mobile game no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '14c-mobile-game');

    await goHash(cdp, '#/title/sousou-no-frieren', '.ep-row');
    await sleep(500);
    const progressBefore = await evalJs(cdp, "document.querySelector('[data-track-host]').textContent.replace(/\\s+/g, ' ').trim()");
    const progressStart = await evalJs(cdp, "Number(document.querySelector('[data-track] .progress')?.getAttribute('aria-valuenow') || 0)");
    await evalJs(cdp, "document.querySelector('[data-big-play]').click()");
    await sleep(3500);
    const mobileTime = await evalJs(cdp, "document.querySelector('[data-time]').textContent.trim()");
    const mobilePlayLabel = await evalJs(cdp, "document.querySelector('[data-play]').getAttribute('aria-label')");
    const progressAfter = await evalJs(cdp, "document.querySelector('[data-track-host]').textContent.replace(/\\s+/g, ' ').trim()");
    check('mobile player plays', !mobileTime.startsWith('00:00') || mobilePlayLabel === 'Пауза', `${mobileTime}, ${mobilePlayLabel}`);
    check('watch advances list progress', progressAfter !== progressBefore, `${progressBefore} -> ${progressAfter}`);
    await shot(cdp, '14b-mobile-player');

    const playedEp = await evalJs(cdp, "(document.querySelector('[data-current-label]').textContent.match(/Серия (\\d+)/) || [])[1]");
    const restoredProgress = await evalJs(cdp, `fetch('/api/me/progress/sousou-no-frieren',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+localStorage.getItem('anipes.token')},body:JSON.stringify({episode:${Number(playedEp) || 1},watched:false})}).then(r=>r.json()).then((d)=>d.entry.progress)`);
    check('test restores demo progress', restoredProgress === progressStart, `${restoredProgress} vs ${progressStart}`);

    await goHash(cdp, '#/profile', '.stat-card');
    await sleep(700);
    check('mobile profile no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '15-mobile-profile');

    // ---------------------------------------------------------- small phone
    await setViewport(cdp, 320, 720, true);
    await goHash(cdp, '#/', '.hero h1');
    check('320px home no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await goHash(cdp, '#/title/sousou-no-frieren', '.ep-row');
    check('320px title no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '18-mobile-320-title');

    await setViewport(cdp, 768, 1024, false);
    await goHash(cdp, '#/catalog', '[data-count]');
    check('tablet catalog no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '19-tablet-catalog');

    // ---------------------------------------------------------- light theme
    await setViewport(cdp, 1440, 1000, false);
    await goHash(cdp, '#/catalog', '[data-count]');
    await evalJs(cdp, "document.querySelector('[data-theme-toggle]').click()");
    await sleep(600);
    check('light theme applies on catalog', await evalJs(cdp, "document.documentElement.dataset.theme === 'light'"));
    await shot(cdp, '16-catalog-light');

    await goHash(cdp, '#/title/sousou-no-frieren', '.title-info h1');
    check('light theme persists on title', await evalJs(cdp, "document.documentElement.dataset.theme === 'light'"));
    await shot(cdp, '16b-title-light');

    // --------------------------------------------------- logout and gate
    await evalJs(cdp, "document.querySelector('[data-avatar]').click()");
    await sleep(250);
    await evalJs(cdp, "document.querySelector('[data-logout]').click()");
    await waitFor(cdp, "!!document.querySelector('[data-login]')", 6000, 'logged out header');
    check('logout returns header to guest', await evalJs(cdp, "!!document.querySelector('[data-login]')"));
    await goHash(cdp, '#/profile', '.profile-gate');
    check('profile gate after logout', await evalJs(cdp, "!!document.querySelector('.profile-gate')"));
    await evalJs(cdp, "document.querySelector('[data-gate-register]').click()");
    await waitFor(cdp, "!!document.querySelector('#auth-form')", 4000, 'register modal');
    check('register mode shows nickname field', await evalJs(cdp, "!document.querySelector('#auth-nickname').disabled"));
    await evalJs(cdp, "document.querySelector('.modal [data-close]').click()");
    await sleep(250);
    await shot(cdp, '17-profile-gate-light');

    // --------------------------------------------------------------- game
    await evalJs(cdp, "localStorage.removeItem('anipes.game')");
    await goHash(cdp, '#/game', '.game-page');
    check('game puzzle renders', await evalJs(cdp, "document.querySelector('.game-head h1')?.textContent.includes('Угадай аниме по персонажу')"));
    check('game character art loads', await evalJs(cdp, "document.querySelector('.game-art img')?.naturalWidth > 100"));
    check('game starts with six empty attempts', await evalJs(cdp, "document.querySelectorAll('.game-dot').length === 6 && !document.querySelector('.game-dot.is-used')"));
    check('game scoreboard starts at zero', await evalJs(cdp, "document.querySelector('[data-streak]')?.textContent === '0' && document.querySelector('[data-best]')?.textContent === '0'"));

    await evalJs(cdp, "(() => { const i=document.querySelector('[data-input]'); i.value='zzz'; document.querySelector('[data-form]').requestSubmit(); })()");
    await waitFor(cdp, "document.querySelectorAll('.game-guess').length === 1", 8000, 'wrong guess');
    check('wrong guess lands in the list', await evalJs(cdp, "document.querySelector('.game-guess').classList.contains('is-wrong')"));
    check('first hint opens after a miss', await evalJs(cdp, "document.querySelectorAll('.game-hint.is-open').length === 1"));
    await shot(cdp, '20-game-miss');

    const gameAnswer = await evalJs(cdp, "fetch('/api/game/daily/giveup',{method:'POST'}).then((r)=>r.json()).then((d)=>d.answer?.anime?.ru || '')");
    check('giveup endpoint reveals the answer', Boolean(gameAnswer), gameAnswer || 'empty');
    await evalJs(cdp, `(() => { const i=document.querySelector('[data-input]'); i.value=${JSON.stringify(gameAnswer)}; document.querySelector('[data-form]').requestSubmit(); })()`);
    await waitFor(cdp, "!!document.querySelector('.game-result-card.is-win')", 10000, 'win card');
    check('correct guess wins the round', await evalJs(cdp, "document.querySelector('.game-result-card').classList.contains('is-win')"));
    check('win bumps the streak', (await evalJs(cdp, "document.querySelector('[data-streak]').textContent")) === '1');
    check('guest game state persists locally', await evalJs(cdp, "JSON.parse(localStorage.getItem('anipes.game')||'{}')?.streak?.current === 1"));
    await shot(cdp, '21-game-win');
    await evalJs(cdp, "localStorage.removeItem('anipes.game')");

    // ------------------------------------------------ player dropdowns
    await goHash(cdp, '#/title/cowboy-bebop', '.pt-trigger');
    check('player shows styled dropdown triggers', await evalJs(cdp, "document.querySelectorAll('.pt-trigger').length >= 5"));
    check('native select stays as the source of truth', await evalJs(cdp, "document.querySelector('[data-top-dub]').classList.contains('pt-native')"));
    await evalJs(cdp, "document.querySelector('.pt-select--ep .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 4000, 'episode menu');
    check('custom dropdown opens a listbox', await evalJs(cdp, "document.querySelector('.pt-menu').getAttribute('role') === 'listbox'"));
    check('dropdown lists the real episodes', await evalJs(cdp, "document.querySelectorAll('.pt-menu .pt-option').length > 1"));
    check('dropdown stays inside the viewport', await evalJs(cdp, "(() => { const m=document.querySelector('.pt-menu').getBoundingClientRect(); return m.top >= 0 && m.bottom <= window.innerHeight && m.left >= 0 && m.right <= window.innerWidth; })()"));
    check('dropdown moves focus with arrow keys', await evalJs(cdp, "(() => { const m=document.querySelector('.pt-menu'); m.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); const a=document.activeElement; return a.classList.contains('pt-option') && !a.classList.contains('is-selected'); })()"));
    await evalJs(cdp, "document.querySelector('.pt-menu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await sleep(250);
    check('dropdown closes on escape', await evalJs(cdp, "!document.querySelector('.pt-menu')"));
    await shot(cdp, '22-player-dropdown');

    await evalJs(cdp, "(() => { document.querySelector('.pt-select--speed .pt-trigger').click(); const opt=[...document.querySelectorAll('.pt-menu .pt-option')].find((o) => o.textContent.trim().startsWith('1.5')); opt?.click(); })()");
    await sleep(400);
    check('picking an option updates the trigger', await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').textContent.trim() === '1.5x'"),
      await evalJs(cdp, "document.querySelector('.pt-select--speed .pt-trigger').textContent.trim()"));
    check('picking an option updates speed', await evalJs(cdp, "Math.abs(document.querySelector('[data-video]').playbackRate - 1.5) < 0.01"));

    await setViewport(cdp, 390, 844, true);
    await goHash(cdp, '#/title/cowboy-bebop', '.pt-trigger');
    await evalJs(cdp, "document.querySelector('[data-player]').scrollIntoView({block:'center'})");
    await sleep(500);
    await evalJs(cdp, "document.querySelector('.pt-select--ep .pt-trigger').click()");
    await waitFor(cdp, "!!document.querySelector('.pt-menu')", 4000, 'mobile menu');
    // Let the sheet finish sliding in: mid-animation it sits 14px lower and the
    // fit check would read a rectangle that is briefly outside the viewport.
    await sleep(400);
    check('mobile dropdown becomes a bottom sheet', await evalJs(cdp, "document.querySelector('.pt-menu')?.classList.contains('pt-menu--sheet')"));
    check('mobile sheet dims the page behind it', await evalJs(cdp, "!!document.querySelector('.pt-scrim')"));
    check('mobile sheet fits the screen', await evalJs(cdp, "(() => { const el=document.querySelector('.pt-menu'); if (!el) return false; const m=el.getBoundingClientRect(); return m.left >= 0 && m.right <= window.innerWidth + 1 && m.bottom <= window.innerHeight + 1; })()"),
      await evalJs(cdp, "(() => { const el=document.querySelector('.pt-menu'); if (!el) return 'no menu'; const m=el.getBoundingClientRect(); return `${Math.round(m.left)}..${Math.round(m.right)} x ${Math.round(m.top)}..${Math.round(m.bottom)} of ${window.innerWidth}x${window.innerHeight}`; })()"));
    await shot(cdp, '23-mobile-dropdown');
    await evalJs(cdp, "document.querySelector('.pt-scrim').click()");
    await sleep(300);
    check('scrim closes the mobile sheet', await evalJs(cdp, "!document.querySelector('.pt-menu') && !document.querySelector('.pt-scrim')"));

    await goHash(cdp, '#/game', '.game-page');
    check('mobile game page has no horizontal overflow', await evalJs(cdp, 'document.documentElement.scrollWidth <= window.innerWidth + 1'),
      await evalJs(cdp, '`${document.documentElement.scrollWidth}/${window.innerWidth}`'));
    await shot(cdp, '24-mobile-game');
    await setViewport(cdp, 1440, 1000, false);

    // -------------------------------------------------------------- results
    await goHash(cdp, '#/', '.hero h1');
    check('footer credits data sources', await evalJs(cdp, "(() => { const t=document.querySelector('.footer-note').textContent; const links=[...document.querySelectorAll('.footer-note a')].map(a=>a.href); return t.includes('AniLibria') && t.includes('Shikimori') && t.includes('MyAnimeList') && ['shikimori.io','myanimelist.net','anilibria.top'].every(d=>links.some(h=>h.includes(d))); })()"));
    check('no em dash in visible copy', await evalJs(cdp, "!document.body.innerText.includes('\\u2014')"));

    const failed = results.filter((r) => !r.ok);
    console.log('');
    console.log(`Checks: ${results.length - failed.length}/${results.length} passed`);
    if (consoleErrors.length) {
      console.log('');
      console.log(`Console errors (${consoleErrors.length}):`);
      consoleErrors.slice(0, 30).forEach((e) => console.log('  - ' + e.split('\n')[0]));
    }
    if (consoleWarnings.length) {
      console.log(`Console warnings: ${consoleWarnings.length}`);
      consoleWarnings.slice(0, 10).forEach((w) => console.log('  ~ ' + w.split('\n')[0]));
    }
    console.log(`Screenshots: ${SHOTS}`);
    if (failed.length || consoleErrors.length) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('SMOKE ERROR:', error.message);
    if (cdp) {
      try { await shot(cdp, '99-failure'); } catch { /* ignore */ }
    }
    process.exitCode = 1;
  } finally {
    try { cdp?.ws.close(); } catch { /* ignore */ }
    try { chrome.kill(); } catch { /* ignore */ }
    await sleep(300);
    try { rmSync(PROFILE, { recursive: true, force: true }); } catch { /* ignore */ }
    // Chrome children can keep the stdio pipes open after kill(), which leaves
    // this process hanging after the summary. Exit explicitly instead.
    process.exit(process.exitCode || 0);
  }
})();
