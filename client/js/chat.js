// Sizzle website: your chats. The list, one chat with its replies arriving live, chat options, and group scenes.
import { html, useState, useEffect, useRef, cls, num, nick, ago, Icon, Btn, Chip, Rich, Spinner, copyText, Field } from './lib.js';
import { S, set, changed, get, post, patch, del, oops, toast, go, sheet, Sheet, SHEETS, Face, putMe, putSession, loadChars, loadMine, startChat, ApiError, signedOut } from './store.js';

const titleOf = (chat) => chat.title || chat.chars.map((c) => c.name).join(', ') || 'Chat';
const HEAT = { suggestive: 'Suggestive', steamy: 'Steamy', explicit: 'Explicit' };

// ------------------------------------------------------------------ the list
export function Chats() {
  useEffect(() => { get('/chats').then((d) => set({ chats: d.chats }), oops); }, []);
  const list = S.chats;
  return html`<div class="page">
    <div class="row between"><h1 class="title">Chats</h1><${Btn} small icon="users" onClick=${() => sheet({ type: 'group' })}>New group scene<//></div>
    ${!list && html`<${Spinner} />`}
    ${list && !list.length && html`<div class="empty"><${Icon} n="message-circle" s=${26} /><p>No chats yet. Pick someone on Discover.</p><${Btn} kind="primary" icon="compass" onClick=${() => go('/')}>Browse characters<//></div>`}
    <div class="list">${(list || []).map((chat) => {
      if (chat.locked) return html`<button type="button" key=${chat.id} class="rowitem" onClick=${() => sheet({ type: 'locked' })}>
        <span class="face blank" style="--s:50px"><${Icon} n="lock" s=${22} /></span>
        <span class="rowtxt"><b>Mature chat<i class="tagline">18+</i></b><small>Locked. It opens with 18+ verification.</small></span><time>${ago(chat.updated)}</time></button>`;
      const cs = chat.chars, last = chat.last;
      const speaker = last && last.who !== 'me' ? cs.find((c) => c.id === last.who) : null;
      return html`<button type="button" key=${chat.id} class="rowitem" onClick=${() => go('/chat/' + chat.id)}>
        <span class=${cls('stack', cs.length > 1 && 'multi')}>${cs.length ? cs.slice(0, 3).map((c) => html`<${Face} key=${c.id} c=${c} s=${cs.length > 1 ? 34 : 50} />`) : html`<${Face} s=${50} />`}</span>
        <span class="rowtxt"><b>${titleOf(chat)}${chat.mature && html`<i class="tagline">18+</i>`}</b>
          <small>${last ? (last.who === 'me' ? 'You: ' : cs.length > 1 ? nick(speaker) + ': ' : '') + last.text.replace(/\*/g, '') : 'Say hello'}</small></span>
        <time>${ago(chat.updated)}</time>
      </button>`;
    })}</div>
  </div>`;
}

// ------------------------------------------------------------------ replies, as they are written
let stopNow = null;
const openChat = (id) => (S.chat && S.chat.id === id ? S.chat : null);
function swap(chatId, m) {
  const chat = openChat(chatId);
  if (!chat) return;
  const i = chat.msgs.findIndex((x) => x.id === m.id);
  if (i >= 0) chat.msgs[i] = m;
  else chat.msgs.push(m);
}
// After a stop or a dropped connection the server may still be saving. Ask it what it kept.
async function resync(chatId, tries = 0) {
  await new Promise((r) => setTimeout(r, 500));
  try {
    const d = await get('/chats/' + chatId);
    const last = d.chat.msgs[d.chat.msgs.length - 1];
    if (last && last.who !== 'me' && !last.text && tries < 5) return resync(chatId, tries + 1);
    if (openChat(chatId) && S.busy !== chatId) set({ chat: d.chat });
    get('/me').then(putSession, () => {});
  } catch (e) {}
}
async function reply(chatId, body, { restore } = {}) {
  if (S.busy) return;
  const ctrl = new AbortController();
  stopNow = () => ctrl.abort();
  const temp = body.text ? { id: 'sending', who: 'me', text: body.text, at: Date.now() } : null;
  if (temp && openChat(chatId)) S.chat.msgs.push(temp);
  const dropTemp = () => { const chat = openChat(chatId); if (chat && temp) chat.msgs = chat.msgs.filter((m) => m !== temp); };
  set({ busy: chatId });
  let settled = false;
  const handle = (ev) => {
    const chat = openChat(chatId);
    if (ev.t === 'user') { dropTemp(); swap(chatId, ev.message); }
    else if (ev.t === 'care') { if (chat) chat.msgs.push({ id: 'care' + Date.now(), who: 'care', text: ev.text }); }
    else if (ev.t === 'start') { swap(chatId, ev.message); S.live = ev.message.id; }
    else if (ev.t === 'delta') {
      const m = chat && chat.msgs.find((x) => x.id === ev.id);
      if (m) { m.text += ev.text; if (m.alts) m.alts[m.i] = m.text; }
    } else if (ev.t === 'end') {
      settled = true;
      swap(chatId, ev.message);
      putMe(ev.me);
      S.chats = null;
      if (chat) chat.updated = Date.now();
      if (S.me && S.me.autoRead && chat) listen(ev.message, chat.chars.find((c) => c.id === ev.message.who), true);
    } else if (ev.t === 'error') {
      settled = true;
      if (chat && ev.remove) chat.msgs = chat.msgs.filter((x) => x.id !== ev.remove);
      if (ev.restore) swap(chatId, ev.restore);
      putMe(ev.me);
      if (ev.code !== 'stopped') toast(ev.error, 'bad');
    }
    changed();
  };
  try {
    const res = await fetch(`/api/chats/${chatId}/reply`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) {
      settled = true;
      let data = {};
      try { data = await res.json(); } catch (e) {}
      dropTemp();
      if (restore) restore();
      if (res.status === 401) signedOut();
      else if (data.code === 'paused') { get('/me').then(putSession, () => {}); sheet({ type: 'paused' }); }
      else oops(new ApiError(res.status, data));
      return;
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) handle(JSON.parse(line));
      }
    }
  } catch (e) {
    if (!ctrl.signal.aborted) toast('The connection dropped. Checking what was saved.', 'bad');
  } finally {
    stopNow = null;
    dropTemp();
    S.live = null;
    S.busy = false;
    changed();
    if (!settled) resync(chatId);
  }
}

// ------------------------------------------------------------------ reading aloud
const TONE = { rounded: [0.8, 0.98], buttery: [1.0, 0.94], airy: [1.3, 1.04], glassy: [1.12, 1.0] }; // [pitch, speed] for the device's own voice
let audio = null;
function hush() {
  if (audio) { audio.pause(); audio = null; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
async function listen(m, c, quiet) {
  const text = m.text.replace(/\*/g, '').trim();
  if (!text) return;
  hush();
  if (S.site.voice === 'service') {
    const player = (audio = new Audio());
    try {
      const res = await fetch(`/api/messages/${m.id}/speech`, { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
      const url = URL.createObjectURL(await res.blob());
      if (audio !== player) return URL.revokeObjectURL(url);
      player.src = url;
      player.onended = () => URL.revokeObjectURL(url);
      await player.play();
      get('/me').then(putSession, () => {});
    } catch (e) {
      if (!quiet) oops(e instanceof ApiError ? e : new ApiError(0, { error: "The voice couldn't play here." }));
    }
    return;
  }
  if (!('speechSynthesis' in window)) { if (!quiet) toast("This browser can't read aloud."); return; }
  const u = new SpeechSynthesisUtterance(text.slice(0, 1800));
  const [pitch, rate] = TONE[c && c.voice] || TONE.rounded;
  u.pitch = pitch;
  u.rate = rate;
  speechSynthesis.speak(u);
}

// ------------------------------------------------------------------ one chat
export function ChatView({ id }) {
  const box = useRef(null), stick = useRef(true), ta = useRef(null);
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);
  const [painting, setPainting] = useState(null);
  const [fail, setFail] = useState(null);
  useEffect(() => {
    if (!openChat(id)) S.chat = null;
    if (S.busy !== id) get('/chats/' + id).then((d) => { if (S.route.id === id && S.busy !== id) set({ chat: d.chat }); }, (e) => setFail(e));
    return hush;
  }, [id]);
  useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; });
  const chat = openChat(id);
  const back = html`<button type="button" class="iconbtn" aria-label="Back to chats" onClick=${() => go('/chats')}><${Icon} n="chevron-left" s=${24} /></button>`;
  if (!chat) return html`<div class="chat"><header class="chat-top">${back}<span class="rowtxt"><b>Chat</b></span></header>
    ${fail ? html`<div class="page"><div class="lockpanel"><b><${Icon} n=${fail.code === 'locked' ? 'lock' : 'circle-alert'} s=${18} />${fail.code === 'locked' ? 'This is a Mature chat' : "This chat can't be opened"}</b>
      <p class="hint">${fail.message}</p>${fail.code === 'locked' && html`<${Btn} kind="primary" onClick=${() => go('/you')}>Go to 18+ verification<//>`}</div></div>` : html`<${Spinner} />`}</div>`;

  const cs = chat.chars, group = cs.length > 1, me = S.me, site = S.site;
  const busy = S.busy === chat.id;
  const real = chat.msgs.filter((m) => m.who !== 'care');
  const lastId = real.length ? real[real.length - 1].id : null;
  const cost = site.costs.message;
  const charOf = (m) => cs.find((c) => c.id === m.who) || null;
  const send = () => {
    const text = draft.trim();
    if (busy || S.busy) return;
    setDraft('');
    if (ta.current) ta.current.style.height = '';
    stick.current = true;
    reply(chat.id, text ? { text } : {}, { restore: () => setDraft(text) });
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !(window.matchMedia && matchMedia('(pointer:coarse)').matches)) { e.preventDefault(); send(); }
  };
  const grow = (e) => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 132) + 'px'; };
  const act = async (fn) => { try { await fn(); } catch (e) { oops(e); } changed(); };
  const swipe = (m, d) => act(async () => swap(chat.id, (await post(`/messages/${m.id}/alt`, { index: m.i + d })).message));
  const remove = (m) => act(async () => { await del('/messages/' + m.id); chat.msgs = chat.msgs.filter((x) => x.id !== m.id); setOpen(null); });
  const saveEdit = () => act(async () => { const text = edit.text.trim(); if (text) swap(chat.id, (await patch('/messages/' + edit.id, { text })).message); setEdit(null); });
  const picture = async (m) => {
    setPainting(m.id);
    setOpen(null);
    await act(async () => { const d = await post(`/messages/${m.id}/picture`); swap(chat.id, d.message); putMe(d.me); });
    setPainting(null);
  };
  const copy = async (m) => toast((await copyText(m.text)) ? 'Copied' : "Couldn't copy here");

  return html`<div class="chat">
    <header class="chat-top">${back}
      <span class=${cls('stack', group && 'multi')}>${cs.length ? cs.slice(0, 3).map((c) => html`<${Face} key=${c.id} c=${c} s=${group ? 30 : 40} />`) : html`<${Face} s=${40} />`}</span>
      <span class="rowtxt"><b>${titleOf(chat)}${chat.mature && html`<i class="tagline">18+</i>`}</b><small>AI ${group ? 'characters' : 'character'} · replies are made up</small></span>
      <button type="button" class="iconbtn" aria-label="Chat options" onClick=${() => sheet({ type: 'chatmenu' })}><${Icon} n="ellipsis" s=${22} /></button>
    </header>
    <div class="msgs" ref=${box} onScroll=${(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90; }}>
      ${chat.mature && html`<p class="mnote">Mature chat. Detail: ${HEAT[me.heat] || 'Explicit'}. You can change it under You.</p>`}
      ${chat.msgs.map((m) => {
        if (m.who === 'care') return html`<p key=${m.id} class="care" role="note">${m.text}</p>`;
        const mine = m.who === 'me', c = mine ? null : charOf(m), sending = m.id === 'sending';
        const live = S.live === m.id, isOpen = open === m.id && !live && !sending, last = m.id === lastId;
        if (edit && edit.id === m.id) return html`<div key=${m.id} class=${cls('msg', mine ? 'me' : 'them')}><div class="bubble editing">
          <textarea id="edit-msg" rows="4" maxlength="4000" aria-label="Edit message" value=${edit.text} onInput=${(e) => setEdit({ id: m.id, text: e.target.value })} />
          <div class="row end"><${Btn} small onClick=${() => setEdit(null)}>Cancel<//><${Btn} small kind="primary" onClick=${saveEdit}>Save<//></div></div></div>`;
        return html`<div key=${m.id} class=${cls('msg', mine ? 'me' : 'them')}>
          ${!mine && html`<${Face} c=${c} s=${32} />`}
          <div class="col">
            <button type="button" class="bubble" aria-expanded=${isOpen} disabled=${sending} onClick=${() => setOpen(isOpen ? null : m.id)}>
              ${group && !mine && html`<span class="who">${c ? c.name : 'Someone'}</span>`}
              ${m.text ? html`<${Rich} text=${m.text} />` : html`<span class="dots" role="status" aria-label="Writing"><i /><i /><i /></span>`}${live && m.text && html`<i class="caret" />`}
              ${m.image && html`<img class="pic" src=${m.image} alt="Picture of the scene" loading="lazy" />`}
              ${painting === m.id && html`<span class="picwait"><i class="spin" />Painting the scene...</span>`}
            </button>
            ${!mine && last && !live && !busy && html`<div class="swipes">
              ${m.alts && m.alts.length > 1 && html`<button type="button" class="iconbtn sm" aria-label="Previous version" disabled=${m.i === 0} onClick=${() => swipe(m, -1)}><${Icon} n="chevron-left" s=${16} /></button>
                <span>${m.i + 1}/${m.alts.length}</span>
                <button type="button" class="iconbtn sm" aria-label="Next version" disabled=${m.i === m.alts.length - 1} onClick=${() => swipe(m, 1)}><${Icon} n="chevron-right" s=${16} /></button>`}
              ${c && html`<button type="button" class="mini" disabled=${!!S.busy} onClick=${() => { stick.current = true; reply(chat.id, { regenerate: m.id }); }}><${Icon} n="refresh-cw" s=${14} />Try again</button>`}
            </div>`}
            ${mine && last && !busy && !sending && cs.length > 0 && html`<div class="swipes"><button type="button" class="mini" disabled=${!!S.busy} onClick=${() => { stick.current = true; reply(chat.id, {}); }}><${Icon} n="sparkles" s=${14} />Get a reply</button></div>`}
            ${isOpen && html`<div class="acts">
              ${!mine && html`<button type="button" class="mini" onClick=${() => listen(m, c)}><${Icon} n="volume-2" s=${14} />Listen${site.voice === 'service' ? ' · ' + site.costs.voice : ''}</button>`}
              ${!mine && c && site.pictures && html`<button type="button" class="mini" disabled=${!!painting} onClick=${() => picture(m)}><${Icon} n="image" s=${14} />Picture · ${site.costs.image}</button>`}
              <button type="button" class="mini" onClick=${() => copy(m)}><${Icon} n="copy" s=${14} />Copy</button>
              <button type="button" class="mini" disabled=${busy} onClick=${() => { setEdit({ id: m.id, text: m.text }); setOpen(null); }}><${Icon} n="pencil" s=${14} />Edit</button>
              <button type="button" class="mini" disabled=${busy} onClick=${() => remove(m)}><${Icon} n="trash-2" s=${14} />Delete</button>
              ${!mine && html`<button type="button" class="mini" onClick=${() => sheet({ type: 'report', kind: 'message', id: m.id })}><${Icon} n="flag" s=${14} />Report</button>`}
            </div>`}
          </div>
        </div>`;
      })}
    </div>
    ${group && html`<div class="nudge scroll-x"><span>Who speaks next?</span>${cs.map((c) => html`<button type="button" key=${c.id} class="nudge-btn" disabled=${!!S.busy} onClick=${() => { stick.current = true; reply(chat.id, { speaker: c.id }); }}><${Face} c=${c} s=${26} />${nick(c)}</button>`)}</div>`}
    ${!site.aiReady && html`<div class="chatnote"><${Icon} n="plug" s=${17} /><span>${me.role === 'owner' ? 'Connect an AI model to switch replies on.' : 'Replies switch on once the owner connects an AI model.'}</span>
      ${me.role === 'owner' && html`<${Btn} small kind="primary" onClick=${() => go('/admin/ai')}>Connect<//>`}</div>`}
    ${cs.length ? html`<form class="composer" onSubmit=${(e) => { e.preventDefault(); send(); }}>
        <textarea id="say" ref=${ta} rows="1" maxlength="4000" aria-label="Your message" placeholder=${'Message ' + (group ? 'the scene' : nick(cs[0]))} value=${draft} onInput=${grow} onKeyDown=${onKey} />
        ${busy ? html`<button type="button" class="sendbtn stop" aria-label="Stop the reply" onClick=${() => stopNow && stopNow()}><${Icon} n="square" s=${18} fill /></button>`
          : html`<button type="submit" class="sendbtn" disabled=${!!S.busy} aria-label=${draft.trim() ? 'Send' : 'Let them continue'}><${Icon} n=${draft.trim() ? 'arrow-up' : 'sparkles'} s=${20} /></button>`}
      </form>
      <div class="cost">${cost > 0 ? `${num(cost)} Spark${cost === 1 ? '' : 's'} a reply` : 'Replies are free'} · ${num(me.daily)} free today · ${num(me.sparks)} saved</div>`
      : html`<div class="chatnote"><${Icon} n="circle-alert" s=${17} /><span>The characters in this chat are no longer available. You can still read it.</span></div>`}
  </div>`;
}

// ------------------------------------------------------------------ chat options
function ChatMenu() {
  const chat = S.chat;
  const [title, setTitle] = useState(chat ? chat.title : '');
  const [notes, setNotes] = useState(chat ? chat.notes : '');
  const [busy, setBusy] = useState('');
  const [sure, setSure] = useState('');
  if (!chat) return null;
  const keep = (d) => { Object.assign(chat, { title: d.title, notes: d.notes, len: d.len, style: d.style, personaId: d.personaId }); S.chats = null; changed(); };
  const save = async (body, done) => {
    try { keep((await patch('/chats/' + chat.id, body)).chat); if (done) toast(done, 'ok'); } catch (e) { oops(e); }
  };
  const summarize = async () => {
    setBusy('sum');
    try { chat.summary = (await post(`/chats/${chat.id}/summary`)).summary; changed(); } catch (e) { oops(e); }
    setBusy('');
  };
  const restart = async () => {
    if (sure !== 'restart') return setSure('restart');
    try { const d = await post(`/chats/${chat.id}/restart`); set({ chat: d.chat, chats: null, sheet: null }); } catch (e) { oops(e); }
  };
  const remove = async () => {
    if (sure !== 'delete') return setSure('delete');
    try { await del('/chats/' + chat.id); set({ chat: null, chats: null }); go('/chats'); } catch (e) { oops(e); }
  };
  const dirty = title !== chat.title || notes !== chat.notes;
  const locked = S.busy === chat.id;
  return html`<${Sheet} title="Chat options">
    <div class="field"><span>You are</span><div class="row wrap">${S.personas.map((p) => html`<${Chip} key=${p.id} on=${chat.personaId === p.id} onClick=${() => save({ personaId: p.id })}>${p.name}<//>`)}</div>
      <small>Add personas under You.</small></div>
    <div class="field"><span>Reply length</span><div class="row wrap">${[['short', 'Short'], ['medium', 'Medium'], ['long', 'Long']].map(([k, l]) => html`<${Chip} key=${k} on=${chat.len === k} onClick=${() => save({ len: k })}>${l}<//>`)}</div></div>
    <div class="field"><span>Writing style</span><div class="row wrap">${[['chatty', 'Chatty'], ['story', 'Story']].map(([k, l]) => html`<${Chip} key=${k} on=${chat.style === k} onClick=${() => save({ style: k })}>${l}<//>`)}</div>
      <small>Chatty leads with dialogue. Story adds setting, action and mood.</small></div>
    <${Field} label="Chat name" id="chat-title" maxlength="60" value=${title} onInput=${(e) => setTitle(e.target.value)} placeholder=${chat.chars.map((c) => c.name).join(', ')} />
    <${Field} label="Things to always remember" id="notes" area="3" maxlength="800" value=${notes} onInput=${(e) => setNotes(e.target.value)} placeholder="We met on the night train. She owes me a favor." hint="Pinned memory. It goes into every reply." />
    ${dirty && html`<${Btn} kind="primary" onClick=${() => save({ title, notes }, 'Saved')}>Save<//>`}
    <div class="field"><span>Story so far</span>
      ${chat.summary ? html`<p class="quote">${chat.summary}</p>` : html`<p class="hint">Long chats get summed up on their own so characters keep the thread.</p>`}
      ${S.site.aiReady && html`<div><${Btn} small icon="book-open" busy=${busy === 'sum'} onClick=${summarize}>${chat.summary ? 'Update the summary' : 'Sum it up now'}<//></div>`}</div>
    <div class="row wrap"><${Btn} icon="rotate-ccw" disabled=${locked} onClick=${restart}>${sure === 'restart' ? 'Tap again to start over' : 'Start over'}<//>
      <${Btn} icon="trash-2" kind="danger" disabled=${locked} onClick=${remove}>${sure === 'delete' ? 'Tap again to delete' : 'Delete chat'}<//></div>
  <//>`;
}
SHEETS.chatmenu = () => html`<${ChatMenu} />`;
SHEETS.paused = () => html`<${Sheet} title="Mature access is paused"><p class="hint">Mature chats are only for adults. A message said you are under 18, so Mature content is switched off on your account until an admin has reviewed it.</p>
  <${Btn} kind="primary wide" onClick=${() => go('/you')}>Go to You<//><//>`;

// ------------------------------------------------------------------ a new scene with several characters
function GroupSheet() {
  const [pick, setPick] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!S.chars) loadChars(); if (!S.mine) loadMine(); }, []);
  const seen = new Set();
  const all = [...((S.chars && S.chars.items) || []), ...(S.mine || [])].filter((c) => !seen.has(c.id) && seen.add(c.id));
  const flip = (id) => setPick(pick.includes(id) ? pick.filter((x) => x !== id) : pick.length < 4 ? [...pick, id] : pick);
  const start = async () => { setBusy(true); await startChat(pick); setBusy(false); };
  return html`<${Sheet} title="New group scene">
    <p class="hint">Pick two to four characters. They talk to you and to each other. The first one you pick opens the scene.</p>
    ${!S.chars ? html`<${Spinner} />` : html`<div class="pickgrid">${all.map((c) => html`<button type="button" key=${c.id} class=${cls('pick', pick.includes(c.id) && 'on')} aria-pressed=${pick.includes(c.id)} onClick=${() => flip(c.id)}><${Face} c=${c} s=${52} /><small>${nick(c)}</small></button>`)}</div>`}
    <${Btn} kind="primary wide" disabled=${pick.length < 2} busy=${busy} icon="users" onClick=${start}>Start the scene<//>
  <//>`;
}
SHEETS.group = () => html`<${GroupSheet} />`;
