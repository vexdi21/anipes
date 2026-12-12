// Generative key art for the demo catalog.
// Every title gets a deterministic 2:3 poster built from its palette and motif,
// so the site never hotlinks or fabricates copyrighted artwork.

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stars(rand, count = 18, maxY = 380) {
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const x = Math.round(rand() * 380 + 10);
    const y = Math.round(rand() * maxY + 10);
    const r = rand() > 0.82 ? 1.5 : 0.9;
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity="${(0.18 + rand() * 0.5).toFixed(2)}"/>`;
  }
  return out;
}

function birds(rand, y = 220, color = '#070510') {
  let out = '';
  for (let i = 0; i < 3; i += 1) {
    const x = 44 + rand() * 150;
    const yy = y + rand() * 60;
    const s = 4 + rand() * 4;
    out += `<path d="M${x} ${yy} q ${s} -${s * 0.8} ${s * 2} 0 q ${s} -${s * 0.8} ${s * 2} 0" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" opacity=".65"/>`;
  }
  return out;
}

const motifs = {
  moon(rand, ink, accent) {
    return `
      ${stars(rand, 26, 300)}
      <circle cx="262" cy="168" r="104" fill="${accent}" opacity=".14"/>
      <circle cx="262" cy="168" r="78" fill="${accent}" opacity=".88"/>
      <circle cx="262" cy="168" r="78" fill="none" stroke="${ink}" stroke-opacity=".14" stroke-width="10"/>
      <circle cx="262" cy="168" r="58" fill="none" stroke="${ink}" stroke-opacity=".08" stroke-width="2"/>
      <path d="M0 300 q 70 -18 150 4 t 140 -2 t 110 10 v 88 H0z" fill="${ink}" opacity=".34"/>
      <path d="M0 350 q 90 -24 190 2 t 210 -12 v 60 H0z" fill="${ink}" opacity=".5"/>
      <path d="M0 408 L78 358 L148 414 L226 368 L318 420 L400 372 V600 H0z" fill="${ink}" opacity=".92"/>
      ${birds(rand, 230, ink)}
    `;
  },

  ridge(rand, ink, accent) {
    return `
      ${stars(rand, 20, 260)}
      <circle cx="292" cy="178" r="86" fill="${accent}" opacity=".12"/>
      <circle cx="292" cy="178" r="58" fill="${accent}" opacity=".82"/>
      <path d="M0 372 L96 268 L164 342 L246 236 L336 344 L400 292 V600 H0z" fill="${ink}" opacity=".45"/>
      <path d="M0 432 L84 356 L150 420 L232 330 L330 434 L400 386 V600 H0z" fill="${ink}" opacity=".72"/>
      <path d="M0 494 L92 430 L176 492 L268 424 L356 492 L400 462 V600 H0z" fill="${ink}" opacity=".95"/>
      <g stroke="${accent}" stroke-opacity=".2" stroke-width="1.5">
        <path d="M0 402 h132"/><path d="M186 392 h116"/><path d="M62 462 h130"/>
      </g>
      ${birds(rand, 250, ink)}
    `;
  },

  torii(rand, ink, accent) {
    return `
      ${stars(rand, 16, 220)}
      <circle cx="200" cy="232" r="132" fill="${accent}" opacity=".13"/>
      <circle cx="200" cy="232" r="94" fill="${accent}" opacity=".5"/>
      <path d="M0 420 q 100 -30 200 -6 t 200 -8 v 194 H0z" fill="${ink}" opacity=".5"/>
      <g fill="${ink}" opacity=".94">
        <rect x="116" y="250" width="17" height="226" rx="2"/>
        <rect x="267" y="250" width="17" height="226" rx="2"/>
        <path d="M82 236 q 118 -20 236 0 l 10 22 q -128 -20 -256 0z"/>
        <rect x="100" y="276" width="200" height="13" rx="2"/>
        <rect x="188" y="248" width="24" height="30" rx="2" fill="${accent}" opacity=".65"/>
      </g>
      <g stroke="${accent}" stroke-opacity=".28" stroke-width="1.4">
        <path d="M18 500 h364"/><path d="M46 520 h308"/><path d="M74 540 h252"/><path d="M104 562 h192"/>
      </g>
      <g fill="${ink}" opacity=".22">
        <rect x="118" y="496" width="12" height="96" rx="4"/>
        <rect x="270" y="496" width="12" height="96" rx="4"/>
      </g>
      ${birds(rand, 300, ink)}
    `;
  },

  city(rand, ink, accent) {
    let skyline = '';
    let x = -6;
    while (x < 410) {
      const w = 18 + Math.round(rand() * 26);
      const h = 60 + Math.round(rand() * 150);
      const y = 470 - h;
      skyline += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${ink}" opacity="${(0.62 + rand() * 0.3).toFixed(2)}"/>`;
      for (let wy = y + 12; wy < 452; wy += 16) {
        for (let wx = x + 5; wx < x + w - 5; wx += 10) {
          if (rand() > 0.55) {
            skyline += `<rect x="${wx}" y="${wy}" width="3" height="4" fill="${accent}" opacity="${(0.35 + rand() * 0.5).toFixed(2)}"/>`;
          }
        }
      }
      x += w + 4;
    }
    return `
      ${stars(rand, 14, 200)}
      <circle cx="308" cy="126" r="42" fill="${accent}" opacity=".7"/>
      <circle cx="308" cy="126" r="58" fill="${accent}" opacity=".1"/>
      ${skyline}
      <path d="M0 470 h400 v130 H0z" fill="${ink}" opacity=".9"/>
      <g stroke="${accent}" stroke-opacity=".18" stroke-width="1">
        <path d="M0 246 q 100 34 200 12 t 200 6"/>
        <path d="M0 282 q 120 30 220 6 t 180 8"/>
      </g>
      <g stroke="${accent}" stroke-opacity=".14" stroke-width="1">
        ${Array.from({ length: 18 }, () => {
          const rx = Math.round(rand() * 400);
          const ry = Math.round(rand() * 380);
          return `<path d="M${rx} ${ry} l-10 26"/>`;
        }).join('')}
      </g>
      <path d="M356 104 v-46" stroke="${ink}" stroke-width="2"/>
    `;
  },

  sakura(rand, ink, accent) {
    let petals = '';
    for (let i = 0; i < 46; i += 1) {
      const px = Math.round(rand() * 400);
      const py = Math.round(rand() * 560);
      const r = 2 + rand() * 3.4;
      petals += `<ellipse cx="${px}" cy="${py}" rx="${r.toFixed(1)}" ry="${(r * 0.62).toFixed(1)}" fill="${accent}" opacity="${(0.25 + rand() * 0.6).toFixed(2)}" transform="rotate(${Math.round(rand() * 180)} ${px} ${py})"/>`;
    }
    return `
      <circle cx="206" cy="190" r="120" fill="${accent}" opacity=".1"/>
      <circle cx="206" cy="190" r="82" fill="${accent}" opacity=".62"/>
      <g stroke="${ink}" stroke-linecap="round" fill="none" opacity=".92">
        <path d="M400 96 q -120 18 -186 88 q -46 48 -92 62" stroke-width="7"/>
        <path d="M300 128 q 6 62 -30 100" stroke-width="3.4"/>
        <path d="M348 110 q 22 48 6 92" stroke-width="2.6"/>
        <path d="M238 168 q 34 26 38 72" stroke-width="2.2"/>
        <path d="M180 214 q 24 30 20 66" stroke-width="2"/>
      </g>
      ${petals}
      <path d="M0 470 q 90 -34 200 -6 t 200 -10 v 146 H0z" fill="${ink}" opacity=".82"/>
      <g stroke="${accent}" stroke-opacity=".16" stroke-width="1.4">
        <path d="M40 528 h320"/><path d="M90 552 h220"/>
      </g>
    `;
  },

  eye(rand, ink, accent) {
    let spokes = '';
    for (let i = 0; i < 28; i += 1) {
      const a = (Math.PI * 2 * i) / 28;
      const x1 = 200 + Math.cos(a) * 54;
      const y1 = 272 + Math.sin(a) * 54;
      const x2 = 200 + Math.cos(a) * 84;
      const y2 = 272 + Math.sin(a) * 84;
      spokes += `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${accent}" stroke-opacity=".3" stroke-width="1.4"/>`;
    }
    return `
      ${stars(rand, 12, 520)}
      <ellipse cx="200" cy="272" rx="166" ry="104" fill="${ink}" opacity=".3"/>
      <ellipse cx="200" cy="272" rx="150" ry="90" fill="none" stroke="${accent}" stroke-opacity=".5" stroke-width="2"/>
      <ellipse cx="200" cy="272" rx="112" ry="64" fill="none" stroke="${accent}" stroke-opacity=".26" stroke-width="1.4"/>
      <circle cx="200" cy="272" r="74" fill="${accent}" opacity=".16"/>
      <circle cx="200" cy="272" r="48" fill="${accent}" opacity=".8"/>
      ${spokes}
      <circle cx="200" cy="272" r="20" fill="${ink}"/>
      <circle cx="182" cy="256" r="7" fill="#fff" opacity=".85"/>
      <path d="M0 470 h400 v130 H0z" fill="${ink}" opacity=".78"/>
      <g stroke="${accent}" stroke-opacity=".16" stroke-width="1">
        ${Array.from({ length: 9 }, (_, i) => `<path d="M0 ${480 + i * 13} h400"/>`).join('')}
      </g>
      <path d="M0 118 L120 0 H0z" fill="${ink}" opacity=".55"/>
      <path d="M400 438 L290 600 h110z" fill="${ink}" opacity=".5"/>
    `;
  },

  wave(rand, ink, accent) {
    let waves = '';
    for (let i = 0; i < 5; i += 1) {
      const y = 388 + i * 34;
      waves += `<path d="M-20 ${y} q 55 -28 110 0 t 110 0 t 110 0 t 110 0" fill="none" stroke="${accent}" stroke-opacity="${(0.4 - i * 0.055).toFixed(2)}" stroke-width="${2 - i * 0.15}"/>`;
    }
    let spray = '';
    for (let i = 0; i < 22; i += 1) {
      spray += `<circle cx="${Math.round(rand() * 400)}" cy="${Math.round(300 + rand() * 220)}" r="${(0.7 + rand() * 1.6).toFixed(1)}" fill="${accent}" opacity="${(0.2 + rand() * 0.5).toFixed(2)}"/>`;
    }
    return `
      ${stars(rand, 14, 240)}
      <circle cx="288" cy="150" r="58" fill="${accent}" opacity=".72"/>
      <circle cx="288" cy="150" r="82" fill="${accent}" opacity=".1"/>
      <path d="M0 356 q 100 -22 200 0 t 200 -6 v 70 H0z" fill="${ink}" opacity=".4"/>
      ${waves}
      ${spray}
      <path d="M0 512 q 90 -34 200 -10 t 200 -18 v 166 H0z" fill="${ink}" opacity=".88"/>
      <path d="M0 552 q 120 -26 220 -4 t 180 -10 v 122 H0z" fill="${ink}" opacity=".95"/>
    `;
  },

  blade(rand, ink, accent) {
    return `
      ${stars(rand, 18, 360)}
      <circle cx="298" cy="184" r="76" fill="${accent}" opacity=".12"/>
      <g>
        <path d="M-40 540 L286 128 L332 158 L6 570z" fill="${ink}" opacity=".9"/>
        <path d="M58 560 L336 176 L360 194 L82 578z" fill="${accent}" opacity=".22"/>
        <path d="M120 430 L342 148 L352 156 L130 438z" fill="${accent}" opacity=".6"/>
      </g>
      <g stroke="${accent}" stroke-width="2" stroke-linecap="round" opacity=".85">
        <path d="M300 120 v-34"/><path d="M300 248 v28"/><path d="M248 184 h-32"/><path d="M352 184 h30"/>
        <path d="M262 146 l-20 -20"/><path d="M338 222 l20 20"/>
      </g>
      <circle cx="300" cy="184" r="6" fill="${accent}"/>
      <path d="M0 508 h400 v92 H0z" fill="${ink}" opacity=".9"/>
      <g stroke="${accent}" stroke-opacity=".18" stroke-width="1.5">
        <path d="M24 528 h180"/><path d="M228 548 h148"/>
      </g>
    `;
  },

  signal(rand, ink, accent) {
    return `
      ${stars(rand, 30, 340)}
      <circle cx="200" cy="196" r="130" fill="${accent}" opacity=".08"/>
      <g fill="none" stroke="${accent}" stroke-width="1.6">
        <circle cx="200" cy="196" r="48" stroke-opacity=".6"/>
        <circle cx="200" cy="196" r="80" stroke-opacity=".36"/>
        <circle cx="200" cy="196" r="114" stroke-opacity=".2"/>
        <circle cx="200" cy="196" r="150" stroke-opacity=".1"/>
      </g>
      <circle cx="200" cy="196" r="7" fill="${accent}"/>
      <g stroke="${ink}" stroke-width="3" fill="${ink}">
        <path d="M200 196 L184 452 h32z" opacity=".95"/>
        <path d="M168 452 h64" stroke-width="5"/>
        <path d="M148 470 h104" stroke-width="3" opacity=".5"/>
      </g>
      <path d="M0 470 q 100 -22 200 -4 t 200 -12 v 146 H0z" fill="${ink}" opacity=".92"/>
      <g stroke="${accent}" stroke-opacity=".18" stroke-width="1">
        <path d="M40 508 h320"/><path d="M80 534 h240"/><path d="M120 560 h160"/>
      </g>
      <g fill="${accent}" opacity=".6">
        <circle cx="92" cy="120" r="2"/><circle cx="320" cy="262" r="2"/><circle cx="344" cy="96" r="1.6"/>
      </g>
    `;
  },

  bloom(rand, ink, accent) {
    let petals = '';
    for (let i = 0; i < 9; i += 1) {
      petals += `<ellipse cx="200" cy="238" rx="34" ry="92" fill="${accent}" opacity=".2" stroke="${accent}" stroke-opacity=".4" stroke-width="1.2" transform="rotate(${i * 40} 200 238)"/>`;
    }
    let falling = '';
    for (let i = 0; i < 18; i += 1) {
      const px = Math.round(rand() * 400);
      const py = Math.round(360 + rand() * 220);
      falling += `<circle cx="${px}" cy="${py}" r="${(2 + rand() * 3).toFixed(1)}" fill="${accent}" opacity="${(0.2 + rand() * 0.4).toFixed(2)}"/>`;
    }
    return `
      <circle cx="200" cy="238" r="132" fill="${accent}" opacity=".1"/>
      ${petals}
      <circle cx="200" cy="238" r="30" fill="${accent}" opacity=".85"/>
      <circle cx="200" cy="238" r="14" fill="${ink}" opacity=".8"/>
      <path d="M200 330 q 10 90 -26 150 q -18 32 -6 84" fill="none" stroke="${ink}" stroke-width="4" opacity=".85"/>
      ${falling}
      <path d="M0 490 q 96 -28 206 -6 t 194 -10 v 126 H0z" fill="${ink}" opacity=".82"/>
      <g stroke="${accent}" stroke-opacity=".14" stroke-width="1.2">
        <path d="M36 540 h328"/><path d="M92 564 h220"/>
      </g>
    `;
  },
};

function escapes(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function posterSVG(title, variant = '') {
  const palette = title.art?.palette || ['#12101a', '#3a2f6b', '#a78bfa'];
  const [bg, mid, accent] = palette;
  const ink = '#07050e';
  const rand = rng(hash(`${title.slug}${variant}`));
  const draw = motifs[title.art?.motif] || motifs.ridge;
  const ja = escapes((title.ja || title.orig || '').slice(0, 12));
  const year = title.year || '';
  const word = escapes((title.ru || '').toUpperCase().slice(0, 18));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600" role="img" aria-label="${escapes(title.ru || '')}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${ink}"/>
      <stop offset=".38" stop-color="${bg}"/>
      <stop offset=".74" stop-color="${mid}"/>
      <stop offset="1" stop-color="${ink}"/>
    </linearGradient>
    <radialGradient id="halo" cx=".5" cy=".34" r=".62">
      <stop offset="0" stop-color="${accent}" stop-opacity=".3"/>
      <stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset=".48" stop-color="${ink}" stop-opacity="0"/>
      <stop offset="1" stop-color="${ink}" stop-opacity=".94"/>
    </linearGradient>
    <pattern id="dots" width="7" height="7" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r=".7" fill="#ffffff" opacity=".09"/>
    </pattern>
  </defs>
  <rect width="400" height="600" fill="url(#bg)"/>
  <rect width="400" height="600" fill="url(#halo)"/>
  ${draw(rand, ink, accent)}
  <rect width="400" height="600" fill="url(#shade)" opacity=".92"/>
  <rect width="400" height="600" fill="url(#dots)"/>
  <rect x=".5" y=".5" width="399" height="599" fill="none" stroke="#ffffff" stroke-opacity=".14" rx="0"/>
  <g transform="translate(370 40)">
    <text x="0" y="0" fill="#ffffff" fill-opacity=".52" font-family="'Yu Mincho', 'Hiragino Mincho ProN', 'Noto Serif JP', Georgia, serif" font-size="19" letter-spacing="5" style="writing-mode: vertical-rl">${ja}</text>
  </g>
  <text x="24" y="566" fill="#ffffff" fill-opacity=".38" font-family="Manrope, Segoe UI, sans-serif" font-size="9" font-weight="700" letter-spacing="3.4">ANIPES</text>
  <text x="376" y="566" fill="#ffffff" fill-opacity=".38" font-family="Manrope, Segoe UI, sans-serif" font-size="9" font-weight="700" letter-spacing="2.4" text-anchor="end">${year}</text>
  <text x="24" y="584" fill="#ffffff" fill-opacity=".22" font-family="Manrope, Segoe UI, sans-serif" font-size="7.5" letter-spacing="1.6">${word}</text>
</svg>`;
}

export function posterURI(title, variant = '') {
  if (variant === 'hero' && title.backdrop) return title.backdrop;
  if (title.poster) return title.poster;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(posterSVG(title, variant))}`;
}
