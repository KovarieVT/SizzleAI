// Sizzle website: the frame around every page (top bar, tabs, sheets, toasts) and start-up.
import { html, render, useState, useEffect, useErrorBoundary, cls, num, Icon, Btn } from './lib.js';
import { S, subscribe, get, putSession, go, SHEETS, changed } from './store.js';
import { Gate } from './gate.js';
import { Discover } from './discover.js';
import { Chats, ChatView } from './chat.js';
import { Create } from './create.js';
import { Sparks } from './sparks.js';
import { Me } from './me.js';
import { Admin } from './admin.js';

const TABS = [['discover', '/', 'compass', 'Discover'], ['chats', '/chats', 'message-circle', 'Chats'], ['create', '/create', 'plus', 'Create'], ['sparks', '/sparks', 'zap', 'Sparks'], ['me', '/you', 'user', 'You']];

function App() {
  const [, tick] = useState(0);
  useEffect(() => subscribe(() => tick((n) => n + 1)), []);
  useEffect(() => { if (S.site) document.title = S.site.name; });
  if (!S.site) return html`<div class="gate"><div class="gate-in">
    <div class="gate-top"><span class="brand"><span class="word">Sizzle</span><span class="ai">AI</span></span></div>
    <p class="err" role="alert">${S.bootError || "Sizzle couldn't start."}</p><div><${Btn} icon="refresh-cw" onClick=${() => location.reload()}>Try again<//></div></div></div>`;
  if (!S.me) return html`<${Gate} />`;
  const r = S.route, me = S.me;
  const inChat = r.name === 'chat';
  const on = r.name === 'admin' ? 'me' : r.name;
  const total = me.sparks + me.daily;
  const view = inChat ? html`<${ChatView} key=${r.id} id=${r.id} />` : r.name === 'chats' ? html`<${Chats} />` : r.name === 'create' ? html`<${Create} key=${r.id || 'new'} id=${r.id} />`
    : r.name === 'sparks' ? html`<${Sparks} />` : r.name === 'me' ? html`<${Me} />` : r.name === 'admin' ? html`<${Admin} tab=${r.tab} />` : html`<${Discover} />`;
  return html`<div class=${cls('app', inChat && 'in-chat')}>
    <header class="top">
      <button type="button" class="brand" aria-label=${S.site.name + ', back to Discover'} onClick=${() => go('/')}><span class="word">Sizzle</span><span class="ai">AI</span></button>
      <span class="grow"></span>
      <button type="button" class="sparkchip" aria-label=${num(total) + ' Sparks to spend'} onClick=${() => go('/sparks')}><${Icon} n="zap" s=${15} fill />${num(total)}</button>
    </header>
    <main class="stage" id="stage">${view}</main>
    <nav class="tabs" aria-label="Sections">${TABS.map(([id, path, icon, label]) => html`<button type="button" key=${id} class=${cls('tab', id === 'create' && 'make', on === id && !inChat && 'on')}
      aria-current=${on === id && !inChat ? 'page' : undefined} onClick=${() => go(path)}><span class="tab-ic"><${Icon} n=${icon} s=${id === 'create' ? 24 : 22} /></span><span>${label}</span></button>`)}</nav>
    ${S.sheet && SHEETS[S.sheet.type] && SHEETS[S.sheet.type](S.sheet)}
    <div class="toasts" aria-live="polite">${S.toasts.map((t) => html`<div key=${t.id} class=${cls('toast', t.kind)}>${t.text}</div>`)}</div>
  </div>`;
}

// If a page ever fails to draw, say so and offer a way back instead of going blank.
function Safe() {
  const [error] = useErrorBoundary((e) => console.error(e));
  if (error) return html`<div class="gate"><div class="gate-in">
    <div class="gate-top"><span class="brand"><span class="word">Sizzle</span><span class="ai">AI</span></span></div>
    <p class="err" role="alert">Something on this page broke. Your chats are safe.</p>
    <div class="row wrap"><${Btn} kind="primary" icon="refresh-cw" onClick=${() => location.reload()}>Reload<//><${Btn} onClick=${() => { location.href = '/'; }}>Back to Discover<//></div></div></div>`;
  return html`<${App} />`;
}

async function start() {
  try {
    const d = await get('/session');
    S.site = d.site;
    if (d.me) putSession(d);
  } catch (e) {
    S.bootError = e.message;
  }
  const root = document.getElementById('root');
  root.textContent = '';
  render(html`<${Safe} />`, root);
  changed();
}
start();
