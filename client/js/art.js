// Sizzle website: character portraits. Every character without an uploaded picture gets a drawn one,
// built from a few choices (colors, hair, hat, backdrop) that are saved with the character.
import { clamp } from './lib.js';

function rng(seed) {
  let t = 0;
  for (const ch of String(seed)) t = (Math.imul(t, 31) + ch.charCodeAt(0)) >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
export const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(clamp(v * k, 0, 255)).toString(16).padStart(2, '0');
  return '#' + f(n >> 16) + f((n >> 8) & 255) + f(n & 255);
};

export const PALS = [
  { bg: ['#3a1242', '#12061a', '#ff4d6d'], hair: '#1b1020', outfit: '#7a1f3d', pop: '#ffc94a' },
  { bg: ['#0f2e3d', '#061018', '#2fd3c5'], hair: '#e8e2d0', outfit: '#16485a', pop: '#ff9a3d' },
  { bg: ['#40210c', '#150904', '#ff9a3d'], hair: '#3a1d0d', outfit: '#8a3b12', pop: '#ffe29a' },
  { bg: ['#1b2a12', '#070d05', '#b5e04a'], hair: '#5a3418', outfit: '#35521c', pop: '#ffd56a' },
  { bg: ['#2a1650', '#0a0618', '#b08cff'], hair: '#f1e6ff', outfit: '#43248a', pop: '#ff8ac2' },
  { bg: ['#4a0f1a', '#14040a', '#ffc94a'], hair: '#12080a', outfit: '#9a1c2c', pop: '#ffc94a' },
];
export const TONES = ['#f6dcc8', '#f0c4a0', '#dba077', '#bd7f52', '#8f5a3a', '#643a26'];
export const HAIRS = ['short', 'long', 'bob', 'bun', 'spiky', 'curly', 'ponytail', 'hood'];
export const EXTRAS = ['none', 'glasses', 'earrings', 'flower', 'horns', 'halo', 'headband', 'witch', 'fedora', 'captain', 'toque'];
export const MOTIFS = ['stars', 'embers', 'bokeh', 'sparkles', 'rain', 'steam', 'rays', 'grid', 'dots'];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const randomLook = () => {
  const p = pick(PALS);
  return { ...p, pal: PALS.indexOf(p), skin: pick(TONES), style: pick(HAIRS), extra: pick(EXTRAS), motif: pick(MOTIFS.slice(0, 7)), hatColor: shade(p.outfit, 0.55) };
};

// A look arrives from the server as saved by whoever made the character, so every value is checked before it is drawn.
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v, fallback) => (typeof v === 'string' && HEX.test(v) ? v : fallback);
function safeLook(id, raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const r = rng(id || 'x');
  const base = PALS[Math.floor(r() * PALS.length)];
  const bg = Array.isArray(a.bg) && a.bg.length === 3 ? a.bg.map((c, i) => hex(c, base.bg[i])) : base.bg;
  const outfit = hex(a.outfit, base.outfit);
  return {
    bg, outfit, hair: hex(a.hair, base.hair), pop: hex(a.pop, base.pop), skin: hex(a.skin, TONES[Math.floor(r() * TONES.length)]),
    hatColor: hex(a.hatColor, shade(outfit, 0.55)), style: HAIRS.includes(a.style) ? a.style : HAIRS[Math.floor(r() * 4)],
    extra: EXTRAS.includes(a.extra) ? a.extra : 'none', motif: MOTIFS.includes(a.motif) ? a.motif : 'bokeh', ghost: a.ghost === true,
  };
}

function motif(kind, r, a) {
  const o = [];
  const f = (v) => v.toFixed(0);
  if (kind === 'stars') for (let i = 0; i < 28; i++) o.push(`<circle cx="${f(r() * 300)}" cy="${f(r() * 260)}" r="${(0.6 + r() * 1.7).toFixed(1)}" fill="#fff" opacity="${(0.3 + r() * 0.6).toFixed(2)}"/>`);
  if (kind === 'rain') for (let i = 0; i < 24; i++) o.push(`<path d="M${f(r() * 340 - 20)} ${f(r() * 380)}l-10 30" stroke="#cfe6ff" stroke-width="2" stroke-linecap="round" opacity="${(0.1 + r() * 0.25).toFixed(2)}"/>`);
  if (kind === 'embers') for (let i = 0; i < 22; i++) o.push(`<circle cx="${f(r() * 300)}" cy="${f(90 + r() * 300)}" r="${(1 + r() * 3).toFixed(1)}" fill="${r() > 0.5 ? '#ffd166' : '#ff7a2f'}" opacity="${(0.25 + r() * 0.6).toFixed(2)}"/>`);
  if (kind === 'bokeh') for (let i = 0; i < 10; i++) o.push(`<circle cx="${f(r() * 300)}" cy="${f(r() * 300)}" r="${f(12 + r() * 36)}" fill="${a.bg[2]}" opacity="${(0.08 + r() * 0.2).toFixed(2)}"/>`);
  if (kind === 'sparkles') for (let i = 0; i < 10; i++) {
    const x = r() * 300, y = r() * 270, s = 4 + r() * 9;
    o.push(`<path d="M${f(x)} ${f(y - s)}Q${f(x)} ${f(y)} ${f(x + s)} ${f(y)}Q${f(x)} ${f(y)} ${f(x)} ${f(y + s)}Q${f(x)} ${f(y)} ${f(x - s)} ${f(y)}Q${f(x)} ${f(y)} ${f(x)} ${f(y - s)}Z" fill="#ffe29a" opacity="${(0.35 + r() * 0.55).toFixed(2)}"/>`);
  }
  if (kind === 'steam') for (let i = 0; i < 4; i++) o.push(`<path d="M${f(40 + i * 72 + r() * 20)} 330c-18-30 18-50 0-80s18-50 0-80s18-50 0-80" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity="${(0.08 + r() * 0.1).toFixed(2)}"/>`);
  if (kind === 'rays') for (let i = 0; i < 9; i++) {
    const an = 1.7 + i * 0.2;
    o.push(`<path d="M250 40L${f(250 + Math.cos(an) * 520)} ${f(40 + Math.sin(an) * 520)}" stroke="#ffe29a" stroke-width="${f(6 + r() * 12)}" opacity="${(0.07 + r() * 0.1).toFixed(2)}"/>`);
  }
  if (kind === 'grid') for (let i = 1; i < 10; i++) o.push(`<path d="M${i * 30} 0V400M0 ${i * 40}H300" stroke="#fff" stroke-width="1" opacity="0.07"/>`);
  if (kind === 'dots') for (let y = 0; y < 9; y++) for (let x = 0; x < 8; x++) o.push(`<circle cx="${22 + x * 38 + (y % 2) * 19}" cy="${20 + y * 34}" r="3" fill="#fff" opacity="0.09"/>`);
  return o.join('');
}

function figure(a) {
  const { skin, hair, outfit: fit, hatColor: hat, pop } = a;
  const o = [];
  if (a.style === 'long') o.push(`<path d="M84 190C78 104 222 104 216 190C224 262 236 318 224 372L76 372C64 318 76 262 84 190Z" fill="${hair}"/>`);
  if (a.style === 'bob') o.push(`<path d="M84 192C78 108 222 108 216 192L218 248Q218 266 200 266L100 266Q82 266 82 248Z" fill="${hair}"/>`);
  if (a.style === 'ponytail') o.push(`<path d="M196 138C252 132 270 214 238 290C240 236 224 196 196 176Z" fill="${hair}"/>`);
  o.push(`<path d="M28 400C32 332 84 300 128 290Q150 306 172 290C216 300 268 332 272 400Z" fill="${fit}"/>`);
  o.push(`<path d="M129 236L126 292Q150 310 174 292L171 236Z" fill="${shade(skin, 0.84)}"/>`);
  o.push(`<path d="M126 290Q150 322 174 290" fill="none" stroke="${shade(fit, 0.66)}" stroke-width="6" stroke-linecap="round"/>`);
  o.push(`<ellipse cx="150" cy="190" rx="56" ry="66" fill="${skin}"/>`);
  if (a.style === 'bun') o.push(`<circle cx="150" cy="98" r="26" fill="${hair}"/>`);
  if (a.style === 'short' || a.style === 'bun') o.push(`<path d="M92 188C82 124 126 110 150 110C178 110 220 126 208 188C202 158 184 142 150 142C116 142 98 158 92 188Z" fill="${hair}"/>`);
  if (a.style === 'long' || a.style === 'bob' || a.style === 'ponytail') o.push(`<path d="M92 192C82 122 128 108 152 108C182 108 220 128 208 192C204 164 192 148 172 140C150 160 116 164 92 192Z" fill="${hair}"/>`);
  if (a.style === 'spiky') o.push(`<path d="M90 188L82 138L104 150L100 104L128 130L140 88L156 126L180 92L186 132L212 108L204 150L220 140L210 188C202 160 184 146 150 146C116 146 98 160 90 188Z" fill="${hair}"/>`);
  if (a.style === 'curly') for (const [x, y, r] of [[96, 172, 22], [102, 144, 24], [124, 122, 26], [150, 114, 28], [176, 122, 26], [198, 144, 24], [204, 172, 22]]) o.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${hair}"/>`);
  if (a.style === 'hood') {
    o.push(`<ellipse cx="150" cy="176" rx="50" ry="40" fill="#000" opacity="0.3"/>`);
    o.push(`<path d="M66 312C50 186 92 92 150 92C208 92 250 186 234 312L206 300C218 222 198 148 150 148C102 148 82 222 94 300Z" fill="${hat}"/>`);
  }
  if (a.extra === 'glasses') o.push(`<g fill="#fff" fill-opacity="0.2" stroke="#20141c" stroke-width="5"><circle cx="127" cy="200" r="18"/><circle cx="173" cy="200" r="18"/></g><path d="M145 198h10" stroke="#20141c" stroke-width="5"/>`);
  if (a.extra === 'horns') o.push(`<path d="M112 130C90 104 92 66 120 46C110 80 122 102 136 118Z" fill="${pop}"/><path d="M188 130C210 104 208 66 180 46C190 80 178 102 164 118Z" fill="${pop}"/>`);
  if (a.extra === 'earrings') o.push(`<circle cx="95" cy="220" r="6" fill="#ffd56a"/><circle cx="205" cy="220" r="6" fill="#ffd56a"/>`);
  if (a.extra === 'flower') {
    for (let i = 0; i < 5; i++) o.push(`<circle cx="${(200 + Math.cos((i * 2 * Math.PI) / 5) * 11).toFixed(1)}" cy="${(146 + Math.sin((i * 2 * Math.PI) / 5) * 11).toFixed(1)}" r="9" fill="${pop}"/>`);
    o.push(`<circle cx="200" cy="146" r="6" fill="#fff3c4"/>`);
  }
  if (a.extra === 'halo') o.push(`<ellipse cx="150" cy="94" rx="44" ry="10" fill="none" stroke="#ffe9a8" stroke-width="5"/>`);
  if (a.extra === 'headband') o.push(`<path d="M93 170Q150 146 207 170L208 184Q150 160 92 184Z" fill="${pop}"/>`);
  if (a.extra === 'captain') o.push(`<path d="M94 150C90 100 210 100 206 150Z" fill="${hat}"/><path d="M92 142h116v14H92z" fill="${pop}"/><path d="M84 158Q150 190 216 158Q150 170 84 158Z" fill="${shade(hat, 0.5)}"/><circle cx="150" cy="124" r="9" fill="${pop}"/>`);
  if (a.extra === 'witch') o.push(`<ellipse cx="150" cy="140" rx="98" ry="17" fill="${shade(hat, 0.75)}"/><path d="M106 136C124 92 150 44 204 22C182 58 188 100 196 136Z" fill="${hat}"/><path d="M107 124Q150 138 195 124L196 137Q150 151 106 137Z" fill="${pop}"/>`);
  if (a.extra === 'fedora') o.push(`<ellipse cx="150" cy="148" rx="94" ry="14" fill="${shade(hat, 0.72)}"/><path d="M100 148C96 98 124 92 150 102C176 92 204 98 200 148Z" fill="${hat}"/><path d="M100 134Q150 146 200 134L200 148Q150 160 100 148Z" fill="${shade(hat, 0.45)}"/>`);
  if (a.extra === 'toque') o.push(`<circle cx="118" cy="98" r="30" fill="#fff6e8"/><circle cx="150" cy="84" r="36" fill="#fffdf6"/><circle cx="182" cy="98" r="30" fill="#fff6e8"/><rect x="104" y="110" width="92" height="36" rx="6" fill="#f1e5d3"/>`);
  return a.ghost ? `<g opacity="0.72">${o.join('')}</g>` : o.join('');
}

const defs = (a) => `<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a.bg[0]}"/><stop offset="1" stop-color="${a.bg[1]}"/></linearGradient>
<radialGradient id="g" cx="0.74" cy="0.2" r="0.75"><stop offset="0" stop-color="${a.bg[2]}" stop-opacity="0.8"/><stop offset="1" stop-color="${a.bg[2]}" stop-opacity="0"/></radialGradient>
<linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0.42" stop-color="#0b040a" stop-opacity="0"/><stop offset="1" stop-color="#0b040a" stop-opacity="0.9"/></linearGradient></defs>`;
const cache = new Map();
// The picture for a character: its uploaded one if it has one, otherwise the drawn portrait.
export function artURL(c) {
  if (c && typeof c.avatar === 'string' && /^(\/media\/[a-z0-9]+\.(png|jpg|gif|webp)|blob:)/.test(c.avatar)) return c.avatar;
  const id = (c && c.id) || 'x';
  const key = id + JSON.stringify((c && c.art) || {});
  if (!cache.has(key)) {
    if (cache.size > 400) cache.clear();
    const a = safeLook(id, c && c.art);
    cache.set(key, 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice">${defs(a)}<rect width="300" height="400" fill="url(#b)"/><rect width="300" height="400" fill="url(#g)"/>${motif(a.motif, rng(id + 'm'), a)}${figure(a)}<rect width="300" height="400" fill="url(#v)"/></svg>`));
  }
  return cache.get(key);
}
