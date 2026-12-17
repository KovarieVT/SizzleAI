// Sizzle website: Discover (browse and search characters), a character's page, and reporting.
import { html, useState, useEffect, useRef, cls, fmtK, Icon, Btn, Chip, Rich, Spinner, copyText, plural } from './lib.js';
import { S, set, changed, get, post, oops, toast, go, sheet, Sheet, SHEETS, Portrait, loadChars, knownChar, remember, startChat, unlocked, saveMe } from './store.js';

// ------------------------------------------------------------------ Mature is locked: what to do about it
const lockAction = () => {
  const age = S.me.age;
  if (age === 'verified') return ['Turn on Mature content', async () => { if (await saveMe({ mature: true }, 'Mature content is on')) { sheet(null); S.found = null; loadChars(); } }];
  if (age === 'pending') return ['See my request', () => go('/you')];
  return ['Ask to be verified', () => { go('/you'); sheet({ type: 'verify' }); }];
};
const lockText = () => 'Mature characters and chats open only for accounts an admin has verified as 18 or older' + (S.me.age === 'verified' ? ', with Mature content switched on.' : '.');
SHEETS.locked = () => {
  const [label, act] = lockAction();
  return html`<${Sheet} title="Mature is locked"><p class="hint">${lockText()}</p><${Btn} kind="primary wide" onClick=${act}>${label}<//><//>`;
};
SHEETS.broke = () => html`<${Sheet} title="Out of Sparks"><p class="hint">Get a pack, use a gift code, or come back tomorrow for your free Sparks.</p>
  <${Btn} kind="primary wide" icon="zap" onClick=${() => go('/sparks')}>Get Sparks<//><//>`;

// ------------------------------------------------------------------ cards
export function Card({ c, rank }) {
  return html`<button type="button" class="card" onClick=${() => sheet({ type: 'char', id: c.id })} aria-label=${c.name + (c.mature ? ', Mature' : '')}>
    <${Portrait} c=${c} />
    ${rank && html`<span class="rank">${rank}</span>`}
    ${c.mature && html`<span class="b18">18+</span>`}
    <span class="card-txt"><b>${c.name}</b><small>${c.tagline}</small>
      <span class="heat">${c.chats > 0 ? html`<${Icon} n="flame" s=${13} />${fmtK(c.chats)}` : html`<${Icon} n="sparkles" s=${13} />New`}${c.visibility === 'private' && html` · Only you`}</span></span>
  </button>`;
}

// ------------------------------------------------------------------ search
let timer = 0;
const keyNow = () => S.q.trim().toLowerCase() + '|' + S.tag;
function search() {
  clearTimeout(timer);
  const q = S.q.trim(), tag = S.tag, key = keyNow();
  if (!q && tag === 'All') return;
  if (tag === 'Mature' && !unlocked()) return;
  timer = setTimeout(async () => {
    try {
      const d = await get('/characters?' + new URLSearchParams(tag === 'Mine' ? { mine: '1', q } : { q, tag }));
      if (key === keyNow()) set({ found: { key, items: d.items } });
    } catch (e) {}
  }, q ? 260 : 0);
}
// What to show straight away, before the server has answered.
function quickFilter(items) {
  const q = S.q.trim().toLowerCase(), tag = S.tag;
  return items.filter((c) => (tag === 'All' ? true : tag === 'Mature' ? c.mature : tag === 'Mine' ? c.mine : c.tags.includes(tag)))
    .filter((c) => !q || (c.name + ' ' + c.tagline + ' ' + c.tags.join(' ')).toLowerCase().includes(q));
}
function topTags(items) {
  const n = new Map();
  for (const c of items) for (const t of c.tags) n.set(t, (n.get(t) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([t]) => t);
}

export function Discover() {
  const rail = useRef(null);
  useEffect(() => { loadChars(); }, []);
  const slide = (d) => { const el = rail.current; if (el) el.scrollBy({ left: d * ((el.firstElementChild ? el.firstElementChild.offsetWidth : 190) + 12), behavior: 'smooth' }); };
  const pick = (patch) => { set(patch); search(); };
  const me = S.me, site = S.site;
  const all = S.chars ? S.chars.items : null;
  const hidden = S.chars ? S.chars.hiddenMature : 0;
  const plain = !S.q.trim() && S.tag === 'All';
  const lockedTag = S.tag === 'Mature' && !unlocked();
  const list = !all ? null : plain ? all : S.found && S.found.key === keyNow() ? S.found.items : quickFilter(all);
  const ranked = all ? [...all].sort((a, b) => b.chats - a.chats || b.likes - a.likes).slice(0, 5) : [];
  const anyHot = ranked.some((c) => c.chats > 0);
  const tags = ['All', ...(all ? topTags(all) : []), 'Mature', 'Mine'];
  const [lockLabel, lockAct] = lockAction();
  return html`<div class="page">
    ${me.staff && !site.aiReady && html`<div class="banner"><${Icon} n="plug" s=${18} /><span><b>Chats are off for now.</b> ${me.role === 'owner' ? 'Connect an AI model to switch them on.' : 'The owner has not connected an AI model yet.'}</span>
      ${me.role === 'owner' && html`<${Btn} small kind="primary" onClick=${() => go('/admin/ai')}>Connect<//>`}</div>`}
    ${site.announcement && html`<div class="banner"><${Icon} n="megaphone" s=${18} /><span>${site.announcement}</span></div>`}
    <section class="hero">
      <svg class="heatlines" viewBox="0 0 90 120" aria-hidden="true"><path d="M20 112c-14-22 14-34 0-56s14-34 0-52" /><path d="M46 112c-14-22 14-34 0-56s14-34 0-52" /><path d="M72 112c-14-22 14-34 0-56s14-34 0-52" /></svg>
      <h1>Pick someone.<br />Start something.</h1>
      <p>Characters with a voice, a memory and a mood. Or make your own.</p>
    </section>
    <label class="search"><${Icon} n="search" s=${18} /><input id="q" type="search" placeholder="Search characters" aria-label="Search characters" value=${S.q} onInput=${(e) => pick({ q: e.target.value })} /></label>
    <div class="chips scroll-x" role="tablist" aria-label="Filter characters">
      ${tags.map((t) => html`<${Chip} key=${t} on=${S.tag === t} role="tab" aria-selected=${S.tag === t} onClick=${() => pick({ tag: t })}>${t === 'Mature' && html`<${Icon} n=${unlocked() ? 'lock-open' : 'lock'} s=${13} />`}${t}<//>`)}
    </div>
    ${!all && html`<div class="grid">${[1, 2, 3, 4, 5, 6].map((i) => html`<span key=${i} class="card skel" />`)}</div>`}
    ${all && plain && ranked.length > 2 && html`<div class="railhead"><h2 class="h">${anyHot ? 'Hot right now' : 'Fresh faces'}</h2>
        <span class="row"><button type="button" class="iconbtn" aria-label="Previous characters" onClick=${() => slide(-1)}><${Icon} n="chevron-left" s=${18} /></button>
          <button type="button" class="iconbtn" aria-label="Next characters" onClick=${() => slide(1)}><${Icon} n="chevron-right" s=${18} /></button></span></div>
      <div class="rail scroll-x" ref=${rail} role="group" aria-label=${anyHot ? 'Hot right now' : 'Fresh faces'} onKeyDown=${(e) => { if (e.key === 'ArrowRight') slide(1); if (e.key === 'ArrowLeft') slide(-1); }}>
        ${ranked.map((c, i) => html`<${Card} key=${c.id} c=${c} rank=${anyHot ? i + 1 : null} />`)}</div>`}
    ${lockedTag ? html`<div class="lockpanel"><b><${Icon} n="lock" s=${18} />${hidden > 0 ? plural(hidden, 'Mature character') + (hidden === 1 ? ' is' : ' are') + ' behind the lock' : 'Mature is locked'}</b>
        <p class="hint">${lockText()}</p><${Btn} kind="primary" onClick=${lockAct}>${lockLabel}<//></div>`
      : list && html`<h2 class="h">${plain ? 'Everyone' : plural(list.length, 'character')}</h2>
        ${list.length ? html`<div class="grid">${list.map((c) => html`<${Card} key=${c.id} c=${c} />`)}</div>`
          : html`<div class="empty"><${Icon} n="search" s=${26} /><p>${S.tag === 'Mine' && !S.q.trim() ? "You haven't made anyone yet." : 'Nobody matches that yet.'}</p><${Btn} kind="primary" icon="plus" onClick=${() => go('/create')}>Make them yourself<//></div>`}
        ${plain && hidden > 0 && html`<button type="button" class="panel go" onClick=${() => sheet({ type: 'locked' })}><${Icon} n="lock" s=${20} />
          <span><b>${plural(hidden, 'Mature character')} behind the lock</b><br /><small class="hint">For accounts verified as 18+.</small></span><${Icon} n="chevron-right" s=${20} /></button>`}`}
  </div>`;
}

// ------------------------------------------------------------------ a character's page
function CharSheet({ id }) {
  const [c, setC] = useState(() => knownChar(id));
  const [state, setState] = useState('loading');
  useEffect(() => {
    get('/characters/' + encodeURIComponent(id)).then((d) => { setC(remember(d.character)); setState('ok'); },
      (e) => setState(e.code === 'locked' ? 'locked' : e.status === 404 ? 'gone' : 'error'));
  }, [id]);
  if (state === 'locked') {
    const [label, act] = lockAction();
    return html`<${Sheet} title="Mature character"><p class="lead"><${Icon} n="lock" s=${16} />This character is Mature.</p><p class="hint">${lockText()}</p><${Btn} kind="primary wide" onClick=${act}>${label}<//><//>`;
  }
  if (state === 'gone' || (state === 'error' && !c)) return html`<${Sheet} title="Not here"><p class="hint">${state === 'gone' ? 'That character is not here anymore.' : "That character couldn't be loaded. Try again in a moment."}</p><//>`;
  if (!c) return html`<${Sheet} title="Character"><${Spinner} /><//>`;
  const like = async () => {
    try {
      const d = await post(`/characters/${c.id}/like`);
      setC(remember({ ...c, liked: d.liked, likes: d.likes }));
      const k = ((S.chars && S.chars.items) || []).find((x) => x.id === c.id);
      if (k) Object.assign(k, { liked: d.liked, likes: d.likes });
      changed();
    } catch (e) { oops(e); }
  };
  const share = async () => toast((await copyText(location.origin + '/c/' + c.id)) ? 'Link copied' : "Couldn't copy the link here");
  const canEdit = c.mine || S.me.staff;
  return html`<${Sheet} title=${c.name}>
    <div class="sheet-art"><${Portrait} c=${c} />${c.mature && html`<span class="b18">18+</span>`}</div>
    <p class="lead">${c.tagline}</p>
    <div class="row wrap">${c.tags.map((t) => html`<span key=${t} class="pill">${t}</span>`)}
      ${c.chats > 0 && html`<span class="pill heatpill"><${Icon} n="flame" s=${13} />${plural(c.chats, 'chat')}</span>`}
      ${c.visibility === 'private' && html`<span class="pill">Only you</span>`}${c.status === 'hidden' && html`<span class="pill wait">Hidden for review</span>`}</div>
    ${c.description && html`<p class="body">${c.description}</p>`}
    <div class="quote"><${Rich} text=${c.greeting} /></div>
    <div class="row between wrap"><small class="hint">${c.mine ? 'Made by you' : 'Made by ' + c.by} · AI character</small>
      <span class="row wrap"><button type="button" class=${cls('mini', c.liked && 'liked')} aria-pressed=${!!c.liked} onClick=${like}><${Icon} n="heart" s=${14} fill=${!!c.liked} />${c.likes > 0 ? fmtK(c.likes) : 'Like'}</button>
        <button type="button" class="mini" onClick=${share}><${Icon} n="link" s=${14} />Share</button>
        ${canEdit && html`<button type="button" class="mini" onClick=${() => go('/edit/' + c.id)}><${Icon} n="pencil" s=${14} />Edit</button>`}
        ${!c.mine && html`<button type="button" class="mini" onClick=${() => sheet({ type: 'report', kind: 'character', id: c.id })}><${Icon} n="flag" s=${14} />Report</button>`}</span></div>
    <div class="row"><${Btn} kind="primary grow" icon="message-circle" onClick=${() => (c.chatId ? go('/chat/' + c.chatId) : startChat([c.id]))}>${c.chatId ? 'Keep chatting' : 'Start chat'}<//>
      ${c.chatId && html`<${Btn} icon="message-circle-plus" onClick=${() => startChat([c.id])}>New chat<//>`}</div>
  <//>`;
}
SHEETS.char = (s) => html`<${CharSheet} key=${s.id} id=${s.id} />`;

// ------------------------------------------------------------------ reporting a character or a reply
const REASONS = [['minor', 'Involves someone under 18'], ['real', 'Based on a real person'], ['mislabeled', 'Mature content not marked 18+'], ['hate', 'Hateful or harassing'], ['other', 'Something else']];
function ReportSheet({ kind, id }) {
  const [busy, setBusy] = useState(false);
  const send = async (reason) => {
    if (busy) return;
    setBusy(true);
    try {
      await post('/reports', { kind, id, reason });
      sheet(null);
      toast('Thanks. The admins will take a look.', 'ok');
      if (kind === 'character' && reason === 'minor') loadChars();
    } catch (e) {
      oops(e);
      setBusy(false);
    }
  };
  return html`<${Sheet} title=${kind === 'message' ? 'Report this reply' : 'Report this character'}>
    <div class="list">${REASONS.map(([k, label]) => html`<button type="button" key=${k} class="rowitem slim" disabled=${busy} onClick=${() => send(k)}><span class="rowtxt"><b>${label}</b></span><${Icon} n="chevron-right" s=${18} /></button>`)}</div>
    ${kind === 'message' && html`<p class="hint">The admins will see this reply so they can look into it.</p>`}<//>`;
}
SHEETS.report = (s) => html`<${ReportSheet} kind=${s.kind} id=${s.id} />`;
