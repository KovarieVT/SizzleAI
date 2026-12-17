// Sizzle website: what the page knows right now, the calls to the server, moving between pages, sheets and toasts.
import { html, useEffect, cls, Icon } from './lib.js';
import { artURL } from './art.js';

export const S = {
  site: null, // name, signups, aiReady, pictures, voice, costs ...
  me: null, // the signed-in account, or null
  personas: [],
  route: { name: 'discover' },
  q: '', tag: 'All',
  chars: null, // { items, hiddenMature }: everyone you can see
  found: null, // { key, items }: the answer to the current search or tag
  mine: null, // characters you made
  chats: null, // the list on the Chats page
  chat: null, // the open chat, with its messages
  live: null, // id of the message being written right now
  busy: false,
  wallet: null,
  admin: {},
  counts: null, // admin badges
  draft: null, // the character being made or edited
  sheet: null,
  toasts: [],
};

const subs = new Set();
let queued = false;
export function changed() {
  if (queued) return;
  queued = true;
  Promise.resolve().then(() => {
    queued = false;
    subs.forEach((f) => f());
  });
}
export const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const set = (patch) => {
  Object.assign(S, patch);
  changed();
};

let toastId = 0;
export function toast(text, kind = '') {
  const t = { id: ++toastId, text, kind };
  S.toasts = [...S.toasts, t].slice(-2);
  changed();
  setTimeout(() => {
    S.toasts = S.toasts.filter((x) => x !== t);
    changed();
  }, kind === 'bad' ? 4200 : 2600);
}

// ------------------------------------------------------------------ the server
export class ApiError extends Error {
  constructor(status, data) {
    super((data && data.error) || 'Something went wrong.');
    this.status = status;
    this.code = data && data.code;
  }
}
export async function api(method, path, body) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError(0, { error: "Can't reach Sizzle. Check your connection and try again.", code: 'offline' });
  }
  let data = {};
  try {
    data = await res.json();
  } catch (e) {}
  if (!res.ok) {
    if (res.status === 401 && data.code === 'signin' && S.me) signedOut();
    throw new ApiError(res.status, data);
  }
  return data;
}
export const get = (path) => api('GET', path);
export const post = (path, body = {}) => api('POST', path, body);
export const patch = (path, body) => api('PATCH', path, body);
export const put = (path, body) => api('PUT', path, body);
export const del = (path) => api('DELETE', path);

// What to show when a call fails. Some failures have their own sheet.
export function oops(e) {
  if (e && e.code === 'broke') return sheet({ type: 'broke' });
  if (e && e.code === 'locked') return sheet({ type: 'locked' });
  toast((e && e.message) || 'Something went wrong.', 'bad');
}

// ------------------------------------------------------------------ who is signed in
export function putSession(d) {
  S.me = d.me;
  S.personas = d.personas || S.personas;
  if (d.site) S.site = d.site;
  document.documentElement.dataset.skin = (d.me && d.me.skin) || 'sizzle';
  // Arrived through a shared character link: open that character now that we know who is asking.
  if (d.me && S.route.char && !S.sheet) S.sheet = { type: 'char', id: S.route.char };
  changed();
}
export const putMe = (me) => {
  if (!me) return;
  S.me = me;
  changed();
};
export function signedOut() {
  seen.clear();
  Object.assign(S, { me: null, personas: [], chars: null, found: null, mine: null, chats: null, chat: null, live: null, busy: false, wallet: null, admin: {}, counts: null, draft: null, sheet: null });
  document.documentElement.dataset.skin = 'sizzle';
  changed();
}
export const unlocked = () => !!(S.me && S.me.unlocked);
export async function saveMe(body, done) {
  try {
    putSession(await patch('/me', body));
    if (done) toast(done, 'ok');
    return true;
  } catch (e) {
    oops(e);
    return false;
  }
}

// ------------------------------------------------------------------ pages
export function parseRoute(path) {
  const [a, b] = String(path).split('/').filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch (e) {
      return p;
    }
  });
  if (a === 'c' && b) return { name: 'discover', char: b };
  if (a === 'chats') return { name: 'chats' };
  if (a === 'chat' && b) return { name: 'chat', id: b };
  if (a === 'create') return { name: 'create' };
  if (a === 'edit' && b) return { name: 'create', id: b };
  if (a === 'sparks') return { name: 'sparks' };
  if (a === 'you') return { name: 'me' };
  if (a === 'admin') return { name: 'admin', tab: b || 'approvals' };
  return { name: 'discover' };
}
function arrive() {
  S.route = parseRoute(location.pathname);
  S.sheet = S.route.char && S.me ? { type: 'char', id: S.route.char } : null;
  changed();
}
export function go(path, { replace } = {}) {
  if (path !== location.pathname) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  arrive();
  const stage = document.getElementById('stage');
  if (stage) stage.scrollTop = 0;
}
window.addEventListener('popstate', arrive);
S.route = parseRoute(location.pathname);

// ------------------------------------------------------------------ sheets (the panels that slide up)
export const SHEETS = {}; // type -> (sheet) => view. Each page adds its own.
export function sheet(s) {
  // Closing a character opened from a shared link goes back to plain Discover.
  if (!s && S.route.char) {
    history.replaceState(null, '', '/');
    S.route = { name: 'discover' };
  }
  set({ sheet: s });
}
export function Sheet({ title, children, onClose }) {
  const close = onClose || (() => sheet(null));
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return html`<div class="scrim" onMouseDown=${(e) => e.target === e.currentTarget && close()}>
    <div class="sheet" role="dialog" aria-modal="true" aria-label=${title}>
      <div class="sheet-top"><h2>${title}</h2><button type="button" class="iconbtn" aria-label="Close" onClick=${close}><${Icon} n="x" s=${20} /></button></div>
      ${children}
    </div></div>`;
}

// ------------------------------------------------------------------ characters, as pictures
export const Portrait = ({ c, locked }) => html`<img class=${cls('art', locked && 'blur')} src=${artURL(c)} alt="" loading="lazy" draggable=${false} />`;
export const Face = ({ c, s = 40 }) => (c
  ? html`<span class="face" style=${`--s:${s}px`}><img src=${artURL(c)} alt="" draggable=${false} style=${c.avatar ? 'transform:none;object-position:50% 20%' : ''} /></span>`
  : html`<span class="face blank" style=${`--s:${s}px`}><${Icon} n="user" s=${Math.round(s * 0.5)} /></span>`);

export async function loadChars() {
  try {
    const d = await get('/characters');
    S.chars = d;
    changed();
  } catch (e) {
    if (!S.chars) oops(e);
  }
}
export async function loadMine() {
  try {
    S.mine = (await get('/characters?mine=1')).items;
    changed();
  } catch (e) {}
}
// Any character the page has already been told about. The newest full copy wins.
const seen = new Map();
export const remember = (c) => {
  if (seen.size > 300) seen.clear();
  seen.set(c.id, c);
  return c;
};
export const knownChar = (id) => seen.get(id) || ((S.chars && S.chars.items) || []).find((c) => c.id === id) || (S.mine || []).find((c) => c.id === id)
  || ((S.found && S.found.items) || []).find((c) => c.id === id) || null;
export async function startChat(ids) {
  try {
    const d = await post('/chats', { characters: ids });
    S.chat = d.chat;
    S.chats = null;
    go('/chat/' + d.chat.id);
  } catch (e) {
    oops(e);
  }
}
