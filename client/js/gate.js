// Sizzle website: what you see before you are signed in. Joining, signing in, first-time setup, and the house rules.
import { html, useState, Btn, Icon, Field, cls } from './lib.js';
import { S, post, putSession, sheet, Sheet, SHEETS, Portrait, ApiError } from './store.js';

// Four drawn faces for the welcome page. Decoration only: the real cast loads after you sign in.
const FACES = [
  { id: 'w1', name: 'Mira Vale', art: { bg: ['#0d3140', '#050d16', '#29c7c0'], skin: '#dba077', hair: '#8b2f1c', style: 'ponytail', outfit: '#1e4a5c', extra: 'captain', hatColor: '#16263d', pop: '#f0b64a', motif: 'stars' } },
  { id: 'w2', name: 'Juniper Ashgrove', art: { bg: ['#23401f', '#0a1208', '#c9e265'], skin: '#f0c4a0', hair: '#d9d2e8', style: 'long', outfit: '#3d2a55', extra: 'witch', hatColor: '#2b1d42', pop: '#e0b44c', motif: 'sparkles' } },
  { id: 'w3', name: 'Dex Marlowe', art: { bg: ['#1c2a44', '#070a14', '#ffb347'], skin: '#bd7f52', hair: '#20141c', style: 'short', outfit: '#3a3530', extra: 'fedora', hatColor: '#4a4038', motif: 'rain' } },
  { id: 'w4', name: 'Nyx', art: { bg: ['#3d0b14', '#0d0306', '#ff5a3c'], skin: '#f6dcc8', hair: '#1b1020', style: 'hood', outfit: '#241420', hatColor: '#241420', motif: 'embers' } },
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 101 }, (_, i) => THIS_YEAR - i);
const pad = (n) => String(n).padStart(2, '0');

export function Rules() {
  return html`<ul class="facts">
    <li><b>Adults only.</b> Sizzle is for people who are 18 or older.</li>
    <li><b>Characters are AI.</b> Everything they say is made up. Don't treat it as fact or advice.</li>
    <li><b>Mature content is locked.</b> It opens only for accounts an admin has verified as 18+, and only when you switch it on.</li>
    <li><b>Two rules hold for everyone, verified or not.</b> No sexual content involving anyone under 18 or anyone childlike. No sexual content about real people.</li>
    <li><b>Report what breaks the rules.</b> Admins can remove characters and suspend accounts.</li>
    <li><b>Your chats.</b> They are saved on this site so you can pick them up on any device, and they are sent to the AI service that writes the replies. Admins see a message only when you report it or a safety check flags it.</li>
  </ul>`;
}
SHEETS.rules = () => html`<${Sheet} title="House rules"><${Rules} /><${Btn} kind="primary wide" onClick=${() => sheet(null)}>Got it<//><//>`;

function JoinForm({ owner }) {
  const site = S.site;
  const [f, setF] = useState({ username: '', password: '', m: '', d: '', y: '', invite: '', setupKey: '', agree: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [young, setYoung] = useState(false);
  const up = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  if (young) return html`<div class="lockpanel"><b><${Icon} n="lock" s=${18} />Sizzle is for adults</b><p class="hint">You need to be 18 or older to make an account here.</p></div>`;
  if (!owner && site.signups === 'closed') return html`<p class="hint">Sign-ups are closed right now. If you already have an account, sign in.</p>`;
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!f.m || !f.d || !f.y) return setErr('Enter your date of birth.');
    setBusy(true);
    setErr('');
    try {
      putSession(await post('/auth/register', { username: f.username.trim(), password: f.password, birthdate: `${f.y}-${pad(f.m)}-${pad(f.d)}`, agree: f.agree,
        invite: f.invite.trim() || undefined, setupKey: f.setupKey.trim() || undefined }));
    } catch (x) {
      if (x instanceof ApiError && x.code === 'too_young') setYoung(true);
      else setErr(x.message);
      setBusy(false);
    }
  };
  return html`<form class="list" style="gap:12px" onSubmit=${submit}>
    ${owner && html`<p class="hint">This first account runs the place. It approves 18+ requests, connects the AI model and sets the prices.</p>`}
    ${owner && site.setupKey && html`<${Field} label="Setup key" id="j-key" type="password" autocomplete="off" value=${f.setupKey} onInput=${up('setupKey')} hint="The key you chose when you put Sizzle online." />`}
    <${Field} label="Username" id="j-name" autocomplete="username" autocapitalize="none" spellcheck=${false} maxlength="20" value=${f.username} onInput=${up('username')} hint="3 to 20 letters, numbers, dots, dashes or underscores." />
    <${Field} label="Password" id="j-pass" type="password" autocomplete="new-password" maxlength="200" value=${f.password} onInput=${up('password')} hint="At least 8 characters." />
    <div class="field"><span>Date of birth</span>
      <div class="dob">
        <select id="j-m" aria-label="Month of birth" value=${f.m} onChange=${up('m')}><option value="">Month</option>${MONTHS.map((m, i) => html`<option key=${m} value=${i + 1}>${m}</option>`)}</select>
        <select id="j-d" aria-label="Day of birth" value=${f.d} onChange=${up('d')}><option value="">Day</option>${Array.from({ length: 31 }, (_, i) => html`<option key=${i} value=${i + 1}>${i + 1}</option>`)}</select>
        <select id="j-y" aria-label="Year of birth" value=${f.y} onChange=${up('y')}><option value="">Year</option>${YEARS.map((y) => html`<option key=${y} value=${y}>${y}</option>`)}</select>
      </div></div>
    ${!owner && site.signups === 'invite' && html`<${Field} label="Invite code" id="j-invite" autocomplete="off" value=${f.invite} onInput=${up('invite')} />`}
    <label class="check"><input id="j-agree" type="checkbox" checked=${f.agree} onChange=${up('agree')} />
      <span>I'm 18 or older and I accept the <button type="button" class="linkbtn" onClick=${() => sheet({ type: 'rules' })}>house rules</button>.</span></label>
    ${err && html`<p class="err" role="alert">${err}</p>`}
    <${Btn} kind="primary wide" type="submit" busy=${busy}>${owner ? 'Create the owner account' : 'Create account'}<//>
  </form>`;
}

function SignInForm() {
  const [f, setF] = useState({ username: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      putSession(await post('/auth/login', { username: f.username.trim(), password: f.password }));
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };
  return html`<form class="list" style="gap:12px" onSubmit=${submit}>
    <${Field} label="Username" id="s-name" autocomplete="username" autocapitalize="none" spellcheck=${false} value=${f.username} onInput=${(e) => setF({ ...f, username: e.target.value })} />
    <${Field} label="Password" id="s-pass" type="password" autocomplete="current-password" value=${f.password} onInput=${(e) => setF({ ...f, password: e.target.value })} />
    ${err && html`<p class="err" role="alert">${err}</p>`}
    <${Btn} kind="primary wide" type="submit" busy=${busy}>Sign in<//>
    <p class="hint">Forgot your password? Ask an admin of this site to help you.</p>
  </form>`;
}

export function Gate() {
  const site = S.site;
  const owner = site.needsOwner;
  const [mode, setMode] = useState('join');
  return html`<div class="gate"><div class="gate-in">
    <div class="gate-top"><span class="brand"><span class="word">Sizzle</span><span class="ai">AI</span></span><span class="pill">18+ only</span></div>
    <div class="gate-main">
      <section class="hero">
        <svg class="heatlines" viewBox="0 0 90 120" aria-hidden="true"><path d="M20 112c-14-22 14-34 0-56s14-34 0-52" /><path d="M46 112c-14-22 14-34 0-56s14-34 0-52" /><path d="M72 112c-14-22 14-34 0-56s14-34 0-52" /></svg>
        <h1>Pick someone.<br />Start something.</h1>
        <p>Characters with a voice, a memory and a mood. Or make your own.</p>
      </section>
      <div class="gate-art" aria-hidden="true">${FACES.map((c) => html`<span key=${c.id} class="card"><${Portrait} c=${c} /><span class="card-txt"><b>${c.name}</b></span></span>`)}</div>
      <ul class="points">
        <li><${Icon} n="message-circle" s=${18} /><span>One-on-one chats and group scenes that remember the story so far.</span></li>
        <li><${Icon} n="wand-sparkles" s=${18} /><span>Make your own characters, private or shared.</span></li>
        <li><${Icon} n="shield-check" s=${18} /><span>Mature content stays behind 18+ verification by a real admin.</span></li>
      </ul>
    </div>
    <div class="gate-side"><div class="gate-form">
      ${owner ? html`<h2>Set up ${site.name}</h2>`
        : html`<div class="seg" role="tablist"><button type="button" role="tab" aria-selected=${mode === 'join'} class=${cls(mode === 'join' && 'on')} onClick=${() => setMode('join')}>Join</button>
            <button type="button" role="tab" aria-selected=${mode === 'in'} class=${cls(mode === 'in' && 'on')} onClick=${() => setMode('in')}>Sign in</button></div>`}
      ${owner || mode === 'join' ? html`<${JoinForm} key="join" owner=${owner} />` : html`<${SignInForm} key="in" />`}
    </div></div>
  </div>
  ${S.sheet && S.sheet.type === 'rules' && SHEETS.rules()}
  </div>`;
}
