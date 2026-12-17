// Sizzle website: You. Your profile, 18+ verification, Mature settings, personas, look and account.
import { html, useState, useEffect, cls, Icon, Btn, Chip, Toggle, Field } from './lib.js';
import { S, set, get, post, patch, del, oops, toast, go, sheet, Sheet, SHEETS, putSession, saveMe, signedOut, loadChars } from './store.js';

const HEATS = [['suggestive', 'Suggestive', 'Desire and tension, then fade to black.'], ['steamy', 'Steamy', 'Love scenes stay on the page, without graphic detail.'], ['explicit', 'Explicit', 'Fully explicit, nothing held back.']];
const SKINS = [['sizzle', 'Sizzle'], ['midnight', 'Midnight'], ['daylight', 'Daylight']];
const AGE = { none: 'Not verified', pending: 'Waiting for an admin', verified: 'Verified 18+', denied: 'Not approved' };

export function Me() {
  const me = S.me;
  const [name, setName] = useState(me.displayName);
  const [about, setAbout] = useState(me.about);
  useEffect(() => {
    get('/me').then(putSession, () => {});
    if (me.staff) get('/admin/overview').then((d) => set({ counts: d }), () => {});
  }, []);
  const step = { none: 0, denied: 0, pending: 1, verified: 2 }[me.age];
  const dirty = name !== me.displayName || about !== me.about;
  const mature = async (v) => { if (await saveMe({ mature: v }, v ? 'Mature content is on' : 'Mature content is off')) { set({ found: null, chats: null }); loadChars(); } };
  const signOut = async () => { try { await post('/auth/logout'); } catch (e) {} signedOut(); go('/', { replace: true }); };
  const waiting = S.counts ? S.counts.waiting + S.counts.reports : 0;
  const service = S.site.voice === 'service';
  return html`<div class="page narrow">
    <h1 class="title">You</h1>
    <div class="panel">
      <${Field} label="Display name" id="me-name" maxlength="30" value=${name} onInput=${(e) => setName(e.target.value)} />
      <${Field} label="About you (characters read this)" id="me-about" area="2" maxlength="300" value=${about} placeholder="A night-shift nurse who loves bad puns." onInput=${(e) => setAbout(e.target.value)} />
      ${dirty && html`<${Btn} kind="primary" onClick=${() => saveMe({ displayName: name, about }, 'Saved')}>Save<//>`}
    </div>
    <div class="panel">
      <div class="row between"><b class="ph"><${Icon} n="shield-check" s=${18} />18+ verification</b>
        <span class=${cls('pill', me.age === 'verified' && 'ok', me.age === 'pending' && 'wait', me.age === 'denied' && 'bad')}>${AGE[me.age]}</span></div>
      <ol class="steps"><li class=${step >= 1 ? 'done' : ''}>You ask</li><li class=${step >= 2 ? 'done' : ''}>An admin checks your age</li><li class=${step >= 2 ? 'done' : ''}>Mature unlocks</li></ol>
      ${me.ageNote && me.age !== 'verified' && html`<p class="quote">${me.ageNote}</p>`}
      ${me.age === 'none' || me.age === 'denied' ? html`<p class="hint">Mature characters and chats are only for accounts an admin has confirmed are 18 or older.</p>
          <${Btn} kind="primary" onClick=${() => sheet({ type: 'verify' })}>${me.age === 'denied' ? 'Ask again' : 'Ask to be verified'}<//>`
        : me.age === 'pending' ? html`<p class="hint">Your request is with the admins. You'll see the answer here.</p>`
        : html`<div class="row between start"><span><b>Show Mature content</b><br /><small class="hint">Unlocks 18+ characters and Mature chats.</small></span>
            <${Toggle} on=${me.mature} label="Show Mature content" onChange=${mature} /></div>
          ${me.mature && html`<div class="field"><span>Mature detail</span><div class="row wrap">${HEATS.map(([k, l]) => html`<${Chip} key=${k} on=${me.heat === k} onClick=${() => saveMe({ heat: k })}>${l}<//>`)}</div>
            <small>${(HEATS.find((h) => h[0] === me.heat) || HEATS[2])[2]} It applies to your Mature chats from the next reply.</small></div>`}`}
    </div>
    <div class="panel">
      <div class="row between"><span><b>Read replies aloud</b><br /><small class="hint">${service ? `Each new reply is spoken. That costs ${S.site.costs.voice} Sparks a reply.` : "Each new reply is spoken with your device's voice. Free."}</small></span>
        <${Toggle} on=${me.autoRead} label="Read replies aloud" onChange=${(v) => saveMe({ autoRead: v })} /></div>
      <div class="field"><span>Look</span><div class="row wrap">${SKINS.map(([id, label]) => html`<${Chip} key=${id} on=${me.skin === id} onClick=${() => saveMe({ skin: id })}><i class=${'dot ' + id} />${label}<//>`)}</div></div>
    </div>
    <div class="panel">
      <div class="row between"><b class="ph"><${Icon} n="drama" s=${18} />Personas</b><${Btn} small icon="plus" onClick=${() => sheet({ type: 'persona' })}>Add<//></div>
      <p class="hint">Who you are in a chat. Switch personas from a chat's menu.</p>
      ${S.personas.map((p) => html`<div key=${p.id} class="row between line"><span><b>${p.name}</b>${p.id === 'me' && html` <small class="sub">you, by default</small>`}${p.about && html`<br /><small class="hint">${p.about}</small>`}</span>
        ${p.id !== 'me' && html`<button type="button" class="iconbtn sm" aria-label=${'Remove ' + p.name} onClick=${async () => { try { set({ personas: (await del('/personas/' + p.id)).personas }); } catch (e) { oops(e); } }}><${Icon} n="trash-2" s=${16} /></button>`}</div>`)}
    </div>
    ${me.staff && html`<button type="button" class="panel go" onClick=${() => go('/admin')}><${Icon} n="crown" s=${20} />
      <span><b>Admin panel${waiting > 0 && html` <i class="count">${waiting}</i>`}</b><br /><small class="hint">${me.role === 'owner' ? 'Approve 18+ requests, handle reports, connect AI, set prices.' : 'Approve 18+ requests and handle reports.'}</small></span><${Icon} n="chevron-right" s=${20} /></button>`}
    <div class="panel">
      <div class="row between"><span><b>@${me.username}</b><br /><small class="hint">${me.role === 'owner' ? 'Owner of this site' : me.role === 'admin' ? 'Admin' : 'Member'}</small></span><${Btn} small icon="log-out" onClick=${signOut}>Sign out<//></div>
      <div class="row wrap"><${Btn} small icon="key-round" onClick=${() => sheet({ type: 'password' })}>Change password<//>
        <${Btn} small icon="scroll-text" onClick=${() => sheet({ type: 'rules' })}>House rules<//>
        ${me.role !== 'owner' && html`<${Btn} small kind="danger" icon="trash-2" onClick=${() => sheet({ type: 'deleteme' })}>Delete account<//>`}</div>
    </div>
  </div>`;
}

function VerifySheet() {
  const [note, setNote] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      putSession(await post('/verification', { note, agree: ok }));
      sheet(null);
      toast('Request sent to the admins', 'ok');
    } catch (e) {
      oops(e);
      setBusy(false);
    }
  };
  return html`<${Sheet} title="Ask to be verified 18+">
    <p class="hint">An admin confirms your age before anything Mature unlocks. Tell them how to reach you.</p>
    <${Field} label="Note for the admins" id="v-note" area="3" maxlength="300" value=${note} onInput=${(e) => setNote(e.target.value)} placeholder="My Discord is ... and I'm free for a quick call tonight." />
    <p class="hint">Don't send ID photos or numbers here. Sizzle never stores them.</p>
    <label class="check"><input id="v-ok" type="checkbox" checked=${ok} onChange=${(e) => setOk(e.target.checked)} /><span>I'm 18 or older.</span></label>
    <${Btn} kind="primary wide" disabled=${!ok} busy=${busy} onClick=${send}>Send request<//>
  <//>`;
}
SHEETS.verify = () => html`<${VerifySheet} />`;

function PersonaSheet() {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const add = async () => {
    try {
      set({ personas: (await post('/personas', { name, about })).personas });
      sheet(null);
      toast('Persona added', 'ok');
    } catch (e) { oops(e); }
  };
  return html`<${Sheet} title="New persona">
    <${Field} label="Name" id="p-name" maxlength="30" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Captain Rook" />
    <${Field} label="Who they are" id="p-about" area="3" maxlength="300" value=${about} onInput=${(e) => setAbout(e.target.value)} placeholder="A retired pirate with a bad knee and a good heart." />
    <${Btn} kind="primary wide" disabled=${!name.trim()} onClick=${add}>Add persona<//>
  <//>`;
}
SHEETS.persona = () => html`<${PersonaSheet} />`;

function PasswordSheet() {
  const [f, setF] = useState({ password: '', newPassword: '' });
  const [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      putSession(await patch('/me', f));
      sheet(null);
      toast('Password changed. Other devices were signed out.', 'ok');
    } catch (x) { setErr(x.message); }
  };
  return html`<${Sheet} title="Change password"><form class="list" style="gap:12px" onSubmit=${save}>
    <${Field} label="Current password" id="pw-old" type="password" autocomplete="current-password" value=${f.password} onInput=${(e) => setF({ ...f, password: e.target.value })} />
    <${Field} label="New password" id="pw-new" type="password" autocomplete="new-password" value=${f.newPassword} onInput=${(e) => setF({ ...f, newPassword: e.target.value })} hint="At least 8 characters." />
    ${err && html`<p class="err" role="alert">${err}</p>`}
    <${Btn} kind="primary wide" type="submit">Change password<//></form><//>`;
}
SHEETS.password = () => html`<${PasswordSheet} />`;

function DeleteSheet() {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const remove = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      await post('/me/delete', { password });
      signedOut();
      go('/', { replace: true });
    } catch (x) { setErr(x.message); }
  };
  return html`<${Sheet} title="Delete your account?"><form class="list" style="gap:12px" onSubmit=${remove}>
    <p class="hint">This removes your account, your chats, your personas and every character you made, for good. It can't be undone.</p>
    <${Field} label="Your password" id="del-pass" type="password" autocomplete="current-password" value=${password} onInput=${(e) => setPassword(e.target.value)} />
    ${err && html`<p class="err" role="alert">${err}</p>`}
    <${Btn} kind="danger wide" type="submit" icon="trash-2">Delete my account for good<//></form><//>`;
}
SHEETS.deleteme = () => html`<${DeleteSheet} />`;
