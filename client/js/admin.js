// Sizzle website: the admin panel. Admins approve 18+ requests, handle reports and suspend accounts.
// The owner also makes gift codes, sets prices, connects the AI services and runs the site settings.
import { html, useState, useEffect, cls, num, day, ago, plural, Icon, Btn, Chip, Field, Spinner, copyText } from './lib.js';
import { S, set, get, post, patch, put, del, oops, toast, go, sheet, Sheet, SHEETS } from './store.js';

const refreshCounts = () => get('/admin/overview').then((d) => set({ counts: d }), () => {});
const refreshSite = () => get('/site').then((d) => set({ site: d }), () => {});
const clone = (v) => JSON.parse(JSON.stringify(v));

export function Admin({ tab }) {
  useEffect(() => { if (S.me.staff) refreshCounts(); }, [tab]);
  const me = S.me, owner = me.role === 'owner', n = S.counts || {};
  if (!me.staff) return html`<div class="page narrow"><h1 class="title">Admin</h1><p class="hint">Only admins can open this page.</p></div>`;
  const tabs = [['approvals', '18+ approvals', n.waiting], ['reports', 'Reports', n.reports], ['members', 'Members', 0],
    ...(owner ? [['codes', 'Gift codes', 0], ['sparks', 'Sparks', 0], ['ai', 'AI models', 0], ['site', 'Site', 0]] : []), ['log', 'Log', 0]];
  const cur = tabs.some((t) => t[0] === tab) ? tab : 'approvals';
  const View = { approvals: Approvals, reports: Reports, members: Members, codes: Codes, sparks: SparksAdmin, ai: AiAdmin, site: SiteAdmin, log: Log }[cur];
  return html`<div class="page narrow">
    <div class="row"><button type="button" class="iconbtn" aria-label="Back to You" onClick=${() => go('/you')}><${Icon} n="chevron-left" s=${24} /></button><h1 class="title">Admin</h1></div>
    <div class="chips scroll-x" role="tablist" aria-label="Admin sections">${tabs.map(([id, label, count]) =>
      html`<${Chip} key=${id} role="tab" aria-selected=${cur === id} on=${cur === id} onClick=${() => go('/admin/' + id)}>${label}${count > 0 && html`<i class="count">${count}</i>`}<//>`)}</div>
    <${View} key=${cur} />
  </div>`;
}

// ------------------------------------------------------------------ 18+ approvals
const decided = (r) => (r.status === 'approved' ? ['Verified 18+', r.method, r.reviewNote, r.reviewer && 'by ' + r.reviewer]
  : r.status === 'revoked' ? ['Verification removed'] : ['Not approved', r.reviewNote, r.reviewer && 'by ' + r.reviewer]).filter(Boolean).join(' · ');
function Approvals() {
  const [d, setD] = useState(null);
  const load = () => { get('/admin/verifications').then(setD, oops); refreshCounts(); };
  useEffect(() => { load(); }, []);
  if (!d) return html`<${Spinner} />`;
  const unverify = async (r) => { try { await patch('/admin/members/' + r.userId, { unverify: true }); toast('Verification removed'); load(); } catch (e) { oops(e); } };
  return html`
    ${!d.pending.length && html`<div class="empty"><${Icon} n="badge-check" s=${26} /><p>No one is waiting.</p></div>`}
    ${d.pending.map((r) => html`<div key=${r.id} class="panel">
      <div class="row between"><b>${r.displayName} <small class="sub">@${r.username}</small></b><small class="hint">Joined ${day(r.joined)}</small></div>
      <p class="says">Says born in ${r.born}</p><p class="quote">${r.note || 'No note.'}</p>
      <div class="row end"><${Btn} small icon="x" onClick=${() => sheet({ type: 'decide', r, approve: false, methods: d.methods, done: load })}>Not approved<//>
        <${Btn} small kind="primary" icon="check" onClick=${() => sheet({ type: 'decide', r, approve: true, methods: d.methods, done: load })}>Approve<//></div>
    </div>`)}
    ${d.decided.length > 0 && html`<h2 class="h">Decided</h2>${d.decided.map((r) => html`<div key=${r.id} class="row between line"><span><b>${r.displayName}</b> <small class="sub">@${r.username}</small><br /><small class="hint">${decided(r)}</small></span>
      ${r.status === 'approved' && html`<${Btn} small onClick=${() => unverify(r)}>Remove<//>`}</div>`)}`}
    <p class="hint">Sizzle never stores ID photos. You check age your own way, and the site records who approved it and how.</p>`;
}
function DecideSheet({ r, approve, methods, done }) {
  const keys = Object.keys(methods);
  const [how, setHow] = useState(keys[0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async () => {
    setBusy(true);
    try {
      await post('/admin/verifications/' + r.id, approve ? { decision: 'approve', method: how, note } : { decision: 'deny', note });
      sheet(null);
      toast(approve ? r.displayName + ' is verified 18+' : r.displayName + ' was not approved', approve ? 'ok' : '');
      done();
    } catch (e) {
      oops(e);
      setBusy(false);
    }
  };
  return html`<${Sheet} title=${(approve ? 'Approve ' : 'Turn down ') + r.displayName}>
    ${approve ? html`<div class="field"><span>How did you check their age?</span>
        ${keys.map((k) => html`<label key=${k} class="check"><input type="radio" name="how" id=${'how-' + k} checked=${how === k} onChange=${() => setHow(k)} /><span>${methods[k]}</span></label>`)}</div>`
      : html`<p class="hint">They stay on Everyone content and can ask again.</p>`}
    <${Field} label=${approve ? 'Note (kept in the admin log)' : 'Reason (they see this)'} id="d-note" maxlength="140" value=${note} onInput=${(e) => setNote(e.target.value)} />
    <${Btn} kind="primary wide" icon=${approve ? 'check' : 'x'} busy=${busy} onClick=${decide}>${approve ? 'Verify as 18+' : 'Not approved'}<//>
  <//>`;
}
SHEETS.decide = (s) => html`<${DecideSheet} ...${s} />`;

// ------------------------------------------------------------------ reports
function Reports() {
  const [list, setList] = useState(null);
  const [sure, setSure] = useState(null);
  const load = () => { get('/admin/reports').then((d) => setList(d.reports), oops); refreshCounts(); };
  useEffect(() => { load(); }, []);
  if (!list) return html`<${Spinner} />`;
  const act = async (r, action, done) => {
    if (action === 'remove' && sure !== r.id) return setSure(r.id);
    try { await post('/admin/reports/' + r.id, { action }); toast(done, action === 'remove' ? 'ok' : ''); setSure(null); load(); } catch (e) { oops(e); }
  };
  const find = (r) => { S.admin.q = r.label; go('/admin/members'); };
  return html`
    ${!list.length && html`<div class="empty"><${Icon} n="flag" s=${26} /><p>No open reports.</p></div>`}
    ${list.map((r) => html`<div key=${r.id} class="panel">
      <div class="row between start"><b>${r.kind === 'character' ? 'Character: ' + r.label : r.kind === 'message' ? 'A reply from ' + (r.charName || 'a removed character') : 'Member @' + r.label}</b>
        ${r.state === 'hidden' && html`<span class="pill wait">Hidden for now</span>`}</div>
      <p class="says">${r.reason}</p>
      ${r.kind === 'message' && html`<p class="quote">${r.label}</p>`}
      ${r.details && html`<p class="quote">${r.details}</p>`}
      <small class="hint">${r.by === 'Sizzle' ? 'Flagged by a safety check' : r.by ? 'Reported by @' + r.by : 'Reported by an account that has since been deleted'} · ${ago(r.at) === 'now' ? 'just now' : ago(r.at) + ' ago'}</small>
      <div class="row end wrap">
        ${r.charId && html`<${Btn} small icon="eye" onClick=${() => sheet({ type: 'char', id: r.charId })}>Open<//>`}
        ${r.kind === 'member' && html`<${Btn} small icon="user" onClick=${() => find(r)}>Find member<//>`}
        <${Btn} small onClick=${() => act(r, 'dismiss', 'Report dismissed')}>Dismiss<//>
        ${r.kind === 'character' && r.state === 'hidden' && html`<${Btn} small icon="check" onClick=${() => act(r, 'restore', 'Character kept')}>Keep it up<//>`}
        ${r.charId && html`<${Btn} small kind="primary" icon="ban" onClick=${() => act(r, 'remove', 'Character removed')}>${sure === r.id ? 'Tap again to remove' : 'Remove character'}<//>`}
      </div></div>`)}
    <p class="hint">Two rules hold for every account, verified or not: no sexual content involving anyone under 18 or anyone childlike, and none about real people.</p>`;
}

// ------------------------------------------------------------------ members
const AGES = { none: 'Not verified', pending: 'Asked for 18+', verified: 'Verified 18+', denied: 'Not approved' };
function Members() {
  const [q, setQ] = useState(S.admin.q || '');
  const [d, setD] = useState(null);
  const load = (text) => get('/admin/members?q=' + encodeURIComponent(text)).then(setD, oops);
  useEffect(() => {
    S.admin.q = q;
    const t = setTimeout(() => load(q), q ? 260 : 0);
    return () => clearTimeout(t);
  }, [q]);
  return html`
    <label class="search"><${Icon} n="search" s=${18} /><input id="m-q" type="search" placeholder="Search by name" aria-label="Search members" value=${q} onInput=${(e) => setQ(e.target.value)} /></label>
    ${!d ? html`<${Spinner} />` : html`<p class="hint">${q ? num(d.members.length) + (d.members.length === 1 ? ' match' : ' matches') : plural(d.total, 'member')}${!q && d.total > d.members.length ? ', newest first' : ''}</p>
      <div class="list">${d.members.map((m) => html`<button type="button" key=${m.id} class="rowitem slim" onClick=${() => sheet({ type: 'member', m, done: () => load(q) })}>
        <span class="rowtxt"><b>${m.displayName}${m.role !== 'member' && html`<i class="tagline">${m.role === 'owner' ? 'Owner' : 'Admin'}</i>`}${m.age === 'verified' && html`<i class="tagline">18+</i>`}${m.banned && html`<i class="tagline">Suspended</i>`}</b>
          <small>@${m.username} · ${num(m.sparks)} Sparks · joined ${day(m.joined)}</small></span><${Icon} n="chevron-right" s=${18} /></button>`)}</div>`}`;
}
function MemberSheet({ m: first, done }) {
  const [m, setM] = useState(first);
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('100');
  const [tiers, setTiers] = useState(null);
  const me = S.me, owner = me.role === 'owner';
  useEffect(() => { if (owner) get('/wallet').then((d) => setTiers(d.tiers), () => {}); }, []);
  const act = async (body, said) => {
    try { setM((await patch('/admin/members/' + m.id, body)).member); toast(said, 'ok'); done(); } catch (e) { oops(e); }
  };
  const self = m.id === me.id, isOwner = m.role === 'owner';
  const mayModerate = !isOwner && !self && (owner || m.role === 'member');
  return html`<${Sheet} title=${m.displayName}>
    <p class="hint">@${m.username} · ${m.role === 'owner' ? 'Owner' : m.role === 'admin' ? 'Admin' : 'Member'} · ${AGES[m.age]} · ${num(m.sparks)} Sparks saved · joined ${day(m.joined)}${m.seen ? ' · last seen ' + day(m.seen) : ''}</p>
    ${m.banned && html`<p class="quote">Suspended${m.banReason ? ': ' + m.banReason : '.'}</p>`}
    ${mayModerate && (m.banned ? html`<${Btn} icon="rotate-ccw" onClick=${() => act({ banned: false }, 'Suspension lifted')}>Lift the suspension<//>`
      : html`<div class="redeem"><${Field} grow label="Suspend this account" id="ban-why" maxlength="140" value=${reason} onInput=${(e) => setReason(e.target.value)} placeholder="Reason (they see it when they sign in)" />
          <${Btn} kind="danger" icon="ban" onClick=${() => act({ banned: true, reason }, m.displayName + ' is suspended')}>Suspend<//></div>`)}
    ${m.age === 'verified' && mayModerate && html`<${Btn} icon="shield-off" onClick=${() => act({ unverify: true }, '18+ verification removed')}>Remove 18+ verification<//>`}
    ${owner && !isOwner && !self && html`<${Btn} icon="crown" onClick=${() => act({ role: m.role === 'admin' ? 'member' : 'admin' }, m.role === 'admin' ? 'No longer an admin' : m.displayName + ' is an admin')}>${m.role === 'admin' ? 'Remove admin' : 'Make admin'}<//>
      ${m.role === 'member' && m.age !== 'verified' && html`<small class="hint">Verify them as 18+ before making them an admin. Admins review Mature content.</small>`}`}
    ${owner && tiers && tiers.length > 1 && html`<div class="field"><span>Plan</span><div class="row wrap">${tiers.map((t) => html`<${Chip} key=${t.id} on=${m.tier === t.id} onClick=${() => act({ tier: t.id }, 'Plan set to ' + t.name)}>${t.name}<//>`)}</div></div>`}
    ${owner && html`<div class="redeem"><${Field} grow label="Give Sparks (a minus number takes them back)" id="grant" type="number" inputmode="numeric" value=${amount} onInput=${(e) => setAmount(e.target.value)} />
      <${Btn} kind="primary" icon="zap" onClick=${() => act({ grant: Number(amount) }, 'Sparks updated')}>Give<//></div>`}
  <//>`;
}
SHEETS.member = (s) => html`<${MemberSheet} key=${s.m.id} m=${s.m} done=${s.done} />`;

// ------------------------------------------------------------------ gift codes (owner)
function Codes() {
  const [list, setList] = useState(null);
  const [f, setF] = useState({ code: '', sparks: '250', maxUses: '' });
  const [err, setErr] = useState('');
  useEffect(() => { get('/admin/codes').then((d) => setList(d.codes), oops); }, []);
  const make = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const d = await post('/admin/codes', { code: f.code, sparks: Number(f.sparks), maxUses: f.maxUses === '' ? null : Number(f.maxUses) });
      setList(d.codes);
      toast('Code ' + d.codes[0].code + ' gives ' + num(d.codes[0].sparks) + ' Sparks', 'ok');
      setF({ code: '', sparks: f.sparks, maxUses: f.maxUses });
    } catch (x) { setErr(x.message); }
  };
  const remove = async (c) => { try { setList((await del('/admin/codes/' + encodeURIComponent(c.code))).codes); toast('Code ' + c.code + ' deleted'); } catch (e) { oops(e); } };
  return html`<div class="panel"><b class="ph"><${Icon} n="ticket" s=${18} />New gift code</b>
      <form class="codeform" novalidate onSubmit=${make}>
        <${Field} label="Code name" id="gc-name" maxlength="24" autocapitalize="characters" autocomplete="off" spellcheck=${false} placeholder="WELCOME250" value=${f.code} onInput=${(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
        <${Field} label="Sparks it gives" id="gc-amt" type="number" min="1" max="1000000" inputmode="numeric" value=${f.sparks} onInput=${(e) => setF({ ...f, sparks: e.target.value })} />
        <label class="field wide2"><span>Total uses</span><input id="gc-uses" type="number" min="1" inputmode="numeric" placeholder="No limit" value=${f.maxUses} onInput=${(e) => setF({ ...f, maxUses: e.target.value })} /></label>
        <${Btn} kind="primary" type="submit" icon="plus">Create code<//>
      </form>
      ${err && html`<p class="err" role="alert">${err}</p>`}
      <small class="hint">Each member can use a code once. Leave total uses empty to let every member use it.</small></div>
    ${!list ? html`<${Spinner} />` : html`<div class="panel"><b class="ph">Your codes</b>
      ${list.map((c) => html`<div key=${c.code} class="row between line"><span><span class="mono">${c.code}</span><br /><small class="hint">${num(c.sparks)} Sparks · used ${plural(c.uses, 'time')}${c.maxUses ? ' of ' + num(c.maxUses) : ''}</small></span>
        <span class="row"><button type="button" class="iconbtn sm" aria-label=${'Copy the code ' + c.code} onClick=${async () => toast((await copyText(c.code)) ? 'Copied' : "Couldn't copy here")}><${Icon} n="copy" s=${16} /></button>
          <button type="button" class="iconbtn sm" aria-label=${'Delete the code ' + c.code} onClick=${() => remove(c)}><${Icon} n="trash-2" s=${16} /></button></span></div>`)}
      ${!list.length && html`<p class="hint">No codes yet.</p>`}</div>`}
    <p class="hint">Members type a code on their Sparks page. Hand codes out on stream, or sell them however you like.</p>`;
}

// ------------------------------------------------------------------ settings (owner)
function useSettings(pick) {
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const take = (s) => setF(pick(clone(s)));
  useEffect(() => { get('/admin/settings').then((d) => take(d.settings), oops); }, []);
  const save = async (body) => {
    setBusy(true);
    try {
      take((await put('/admin/settings', body)).settings);
      refreshSite();
      toast('Saved', 'ok');
    } catch (e) { oops(e); }
    setBusy(false);
  };
  // edit('chat', 'model') gives the onInput handler for that value.
  const edit = (group, key) => (e) => setF((old) => ({ ...old, [group]: { ...old[group], [key]: e.target.value } }));
  return { f, setF, busy, save, edit };
}
const SaveBar = ({ busy, onSave, children }) => html`<div class="savebar"><span>${children}</span><${Btn} kind="primary" icon="check" busy=${busy} onClick=${onSave}>Save<//></div>`;
const Key = ({ id, saved, value, onInput, label = 'Key' }) => html`<${Field} label=${label} id=${id} type="password" autocomplete="off" value=${value} onInput=${onInput}
  placeholder=${saved ? 'Saved. Type a new one to replace it.' : 'Paste it here'} hint=${saved ? 'A key is saved. It is never shown again.' : 'Leave empty if the service needs none.'} />`;

function SparksAdmin() {
  const { f, setF, busy, save } = useSettings((s) => ({ costs: s.costs, welcome: s.welcome, packs: s.packs, secretSet: s.payments.secretSet, secret: '',
    tiers: s.tiers.map((t) => ({ ...t, perks: t.perks.join('\n') })) }));
  if (!f) return html`<${Spinner} />`;
  const price = (k, d) => setF({ ...f, costs: { ...f.costs, [k]: Math.max(0, Math.min(99, f.costs[k] + d)) } });
  const pack = (i, k, v) => setF({ ...f, packs: f.packs.map((p, j) => (j === i ? { ...p, [k]: v } : p)) });
  const tier = (i, k, v) => setF({ ...f, tiers: f.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) });
  const newSecret = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    setF({ ...f, secret: Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('') });
  };
  const hook = location.origin + '/api/hooks/credit';
  const send = () => save({ costs: f.costs, welcome: { sparks: Number(f.welcome.sparks) },
    packs: f.packs.map((p) => ({ id: p.id, sparks: Number(p.sparks), price: p.price, url: p.url })),
    tiers: f.tiers.map((t) => ({ name: t.name, daily: Number(t.daily), perks: t.perks })), payments: f.secret ? { secret: f.secret } : {} });
  return html`
    <div class="panel"><b class="ph"><${Icon} n="zap" s=${18} />What things cost</b>
      ${[['message', 'Reply'], ['image', 'Picture'], ['voice', 'Voice reply']].map(([k, l]) => html`<div key=${k} class="row between line"><span><b>${l}</b></span>
        <span class="stepper"><button type="button" class="iconbtn sm" aria-label=${'Lower the price of a ' + l} onClick=${() => price(k, -1)}>−</button><b>${f.costs[k]}</b>
          <button type="button" class="iconbtn sm" aria-label=${'Raise the price of a ' + l} onClick=${() => price(k, 1)}>+</button></span></div>`)}
      <${Field} label="Welcome Sparks for a new member" id="welcome" type="number" min="0" inputmode="numeric" value=${f.welcome.sparks} onInput=${(e) => setF({ ...f, welcome: { sparks: e.target.value } })} /></div>
    <div class="panel"><div class="row between"><b class="ph">Spark packs</b><${Btn} small icon="plus" onClick=${() => setF({ ...f, packs: [...f.packs, { sparks: 5000, price: '$35', url: '' }] })}>Add a pack<//></div>
      ${f.packs.map((p, i) => html`<div key=${i} class="packrow line">
        <${Field} label="Sparks" id=${'pk-s-' + i} type="number" min="1" inputmode="numeric" value=${p.sparks} onInput=${(e) => pack(i, 'sparks', e.target.value)} />
        <${Field} label="Price shown" id=${'pk-p-' + i} maxlength="12" value=${p.price} onInput=${(e) => pack(i, 'price', e.target.value)} />
        <button type="button" class="iconbtn sm" aria-label=${'Remove the ' + num(p.sparks) + ' Sparks pack'} onClick=${() => setF({ ...f, packs: f.packs.filter((_, j) => j !== i) })}><${Icon} n="trash-2" s=${16} /></button>
        <label class="field url"><span>Checkout link</span><input id=${'pk-u-' + i} type="url" placeholder="https://... from your payment provider" value=${p.url} onInput=${(e) => pack(i, 'url', e.target.value)} /></label></div>`)}
      <small class="hint">A pack with no checkout link shows "payments aren't switched on yet" when a member taps it.</small></div>
    <div class="panel"><b class="ph"><${Icon} n="credit-card" s=${18} />Card payments</b>
      <p class="hint">Sizzle never sees card details. Members pay on your payment provider's page, and the provider tells Sizzle about each sale at this address:</p>
      <p class="url-box" id="hook-url">${hook}</p>
      <p class="hint">It expects the shared secret below (as <span class="mono">key</span>), the member (<span class="mono">ref</span>, which Sizzle adds to every checkout link), the pack (<span class="mono">pack</span>) and a sale id (<span class="mono">sale</span>).</p>
      <div class="redeem"><${Field} grow label="Shared secret" id="hook-secret" autocomplete="off" value=${f.secret} onInput=${(e) => setF({ ...f, secret: e.target.value })} placeholder=${f.secretSet ? 'Saved. Type a new one to replace it.' : 'None yet'} />
        <${Btn} icon="dices" onClick=${newSecret}>Make one<//></div>
      ${f.secret && html`<small class="hint">Copy this secret into your provider's settings now, then save. It isn't shown again.</small>`}</div>
    <div class="panel"><div class="row between"><b class="ph">Plans</b>${f.tiers.length < 6 && html`<${Btn} small icon="plus" onClick=${() => setF({ ...f, tiers: [...f.tiers, { name: 'New plan', daily: 500, perks: '' }] })}>Add a plan<//>`}</div>
      ${f.tiers.map((t, i) => html`<div key=${i} class="line" style="display:flex;flex-direction:column;gap:8px">
        <div class="packrow"><${Field} label="Name" id=${'t-n-' + i} maxlength="24" value=${t.name} onInput=${(e) => tier(i, 'name', e.target.value)} />
          <${Field} label="Free Sparks a day" id=${'t-d-' + i} type="number" min="0" inputmode="numeric" value=${t.daily} onInput=${(e) => tier(i, 'daily', e.target.value)} />
          ${i > 0 ? html`<button type="button" class="iconbtn sm" aria-label=${'Remove the plan ' + t.name} onClick=${() => setF({ ...f, tiers: f.tiers.filter((_, j) => j !== i) })}><${Icon} n="trash-2" s=${16} /></button>` : html`<span />`}</div>
        <${Field} label="What it includes, one per line" id=${'t-p-' + i} area="3" value=${t.perks} onInput=${(e) => tier(i, 'perks', e.target.value)} /></div>`)}
      <small class="hint">The first plan is what every new member starts on. You move a member to another plan from Members.</small></div>
    <${SaveBar} busy=${busy} onSave=${send}>Prices, packs and plans<//>`;
}

const PRESETS = [['OpenRouter', 'https://openrouter.ai/api/v1'], ['Ollama on this server', 'http://127.0.0.1:11434/v1'], ['LM Studio on this server', 'http://127.0.0.1:1234/v1']];
function AiAdmin() {
  const blankKeys = (s) => ({ chat: { ...s.chat, apiKey: '' }, image: { ...s.image, apiKey: '' }, voice: { ...s.voice, apiKey: '' }, moderation: { ...s.moderation, apiKey: '' } });
  const { f, setF, busy, save, edit } = useSettings(blankKeys);
  const [models, setModels] = useState([]);
  const [work, setWork] = useState('');
  const [result, setResult] = useState(null);
  if (!f) return html`<${Spinner} />`;
  const c = f.chat;
  const typed = () => ({ baseUrl: c.baseUrl, apiKey: c.apiKey || undefined });
  const load = async () => {
    setWork('models');
    setResult(null);
    try {
      const d = await post('/admin/ai/models', typed());
      setModels(d.models);
      setResult({ ok: true, text: d.models.length ? `Connected. ${plural(d.models.length, 'model')} to choose from: start typing in the boxes below.` : 'Connected, but the service listed no models. Type the model name yourself.' });
    } catch (e) { setResult({ ok: false, text: e.message }); }
    setWork('');
  };
  const test = async () => {
    setWork('test');
    setResult(null);
    try {
      const d = await post('/admin/ai/test', { ...typed(), model: c.model });
      setResult({ ok: true, text: 'It answered: ' + d.sample });
    } catch (e) { setResult({ ok: false, text: e.message }); }
    setWork('');
  };
  const send = () => save({
    chat: { ...c, temperature: Number(c.temperature), maxTokens: Number(c.maxTokens), contextTokens: Number(c.contextTokens) },
    image: f.image, voice: f.voice, moderation: f.moderation,
  });
  return html`
    <div class="panel"><b class="ph"><${Icon} n="message-circle" s=${18} />Chat model</b>
      <p class="hint">Any service that speaks the OpenAI chat format works. Replies are written by the model you pick here.</p>
      <div class="row wrap">${PRESETS.map(([l, u]) => html`<${Chip} key=${l} on=${c.baseUrl === u} onClick=${() => setF({ ...f, chat: { ...c, baseUrl: u } })}>${l}<//>`)}</div>
      <${Field} label="Service address" id="ai-url" type="url" autocomplete="off" placeholder="https://.../v1" value=${c.baseUrl} onInput=${edit('chat', 'baseUrl')} />
      <${Key} id="ai-key" saved=${c.apiKeySet} value=${c.apiKey} onInput=${edit('chat', 'apiKey')} />
      <div class="row wrap"><${Btn} small icon="list" busy=${work === 'models'} disabled=${!c.baseUrl} onClick=${load}>Load its models<//></div>
      <datalist id="ai-models">${models.map((m) => html`<option key=${m} value=${m} />`)}</datalist>
      <${Field} label="Model for everyday chats" id="ai-model" list="ai-models" autocomplete="off" spellcheck=${false} value=${c.model} onInput=${edit('chat', 'model')} placeholder="Pick from the list or type its name" />
      <${Field} label="Model for Mature chats" id="ai-mature" list="ai-models" autocomplete="off" spellcheck=${false} value=${c.matureModel} onInput=${edit('chat', 'matureModel')} placeholder="Optional. Empty means the everyday model."
        hint="Use a model whose provider allows adult content, or Mature scenes will be refused or cut short." />
      <label class="field"><span>Creativity: ${Number(c.temperature).toFixed(2)}</span><input id="ai-temp" type="range" min="0" max="1.5" step="0.05" value=${c.temperature} onInput=${edit('chat', 'temperature')} /><small>Lower is steadier, higher is more surprising. Around 0.9 suits stories.</small></label>
      <div class="kv"><${Field} label="Reply limit" id="ai-max" type="number" min="50" max="4000" inputmode="numeric" value=${c.maxTokens} onInput=${edit('chat', 'maxTokens')} />
        <${Field} label="Memory limit" id="ai-ctx" type="number" min="1000" max="200000" inputmode="numeric" value=${c.contextTokens} onInput=${edit('chat', 'contextTokens')} /></div>
      <small class="hint">Both are counted in tokens, roughly three-quarters of a word each. The reply limit caps one reply. The memory limit is how much of the chat the model rereads each time.</small>
      <div class="row wrap"><${Btn} small icon="flask-conical" busy=${work === 'test'} disabled=${!c.baseUrl || !c.model} onClick=${test}>Test with what's typed<//></div>
      ${result && html`<p class=${result.ok ? 'quote' : 'err'} role="status">${result.text}</p>`}</div>
    <div class="panel"><b class="ph"><${Icon} n="image" s=${18} />Pictures in chat</b>
      <label class="field"><span>Made by</span><select id="img-kind" value=${f.image.kind} onChange=${edit('image', 'kind')}><option value="off">Off</option><option value="openai">An image service (OpenAI format)</option><option value="a1111">Stable Diffusion web UI</option></select></label>
      ${f.image.kind !== 'off' && html`<${Field} label="Service address" id="img-url" type="url" autocomplete="off" value=${f.image.baseUrl} onInput=${edit('image', 'baseUrl')} placeholder=${f.image.kind === 'a1111' ? 'http://127.0.0.1:7860' : 'https://.../v1'} />
        <${Key} id="img-key" saved=${f.image.apiKeySet} value=${f.image.apiKey} onInput=${edit('image', 'apiKey')} />
        <div class="kv">${f.image.kind === 'openai' && html`<${Field} label="Model" id="img-model" autocomplete="off" value=${f.image.model} onInput=${edit('image', 'model')} />`}
          <label class="field"><span>Size</span><select id="img-size" value=${f.image.size} onChange=${edit('image', 'size')}>${['768x1024', '1024x1024', '512x768', '1024x1536'].map((z) => html`<option key=${z} value=${z}>${z.replace('x', ' × ')}</option>`)}</select></label></div>`}
      <small class="hint">Pictures follow a safe-for-work brief in every chat, Mature ones included.</small></div>
    <div class="panel"><b class="ph"><${Icon} n="volume-2" s=${18} />Voices</b>
      <label class="field"><span>Read aloud by</span><select id="tts-kind" value=${f.voice.kind} onChange=${edit('voice', 'kind')}><option value="device">The member's own device (free)</option><option value="openai">A voice service (OpenAI format)</option></select></label>
      ${f.voice.kind === 'openai' && html`<${Field} label="Service address" id="tts-url" type="url" autocomplete="off" value=${f.voice.baseUrl} onInput=${edit('voice', 'baseUrl')} placeholder="https://.../v1" />
        <${Key} id="tts-key" saved=${f.voice.apiKeySet} value=${f.voice.apiKey} onInput=${edit('voice', 'apiKey')} />
        <${Field} label="Model" id="tts-model" autocomplete="off" value=${f.voice.model} onInput=${edit('voice', 'model')} placeholder="tts-1" />`}</div>
    <div class="panel"><b class="ph"><${Icon} n="shield-check" s=${18} />Second safety check</b>
      <p class="hint">Optional. A moderation service (OpenAI format) that also checks Mature chats for anything involving minors. The built-in checks and the rules in every prompt run either way.</p>
      <${Field} label="Service address" id="mod-url" type="url" autocomplete="off" value=${f.moderation.baseUrl} onInput=${edit('moderation', 'baseUrl')} placeholder="https://.../v1" />
      ${f.moderation.baseUrl && html`<${Key} id="mod-key" saved=${f.moderation.apiKeySet} value=${f.moderation.apiKey} onInput=${edit('moderation', 'apiKey')} />
        <${Field} label="Model" id="mod-model" autocomplete="off" value=${f.moderation.model} onInput=${edit('moderation', 'model')} placeholder="Optional" />`}</div>
    <${SaveBar} busy=${busy} onSave=${send}>AI services<//>`;
}

function SiteAdmin() {
  const { f, setF, busy, save, edit } = useSettings((s) => ({ site: s.site }));
  if (!f) return html`<${Spinner} />`;
  const s = f.site;
  const pick = (k, v) => setF({ site: { ...s, [k]: v } });
  return html`
    <div class="panel">
      <${Field} label="Site name" id="site-name" maxlength="40" value=${s.name} onInput=${edit('site', 'name')} />
      <div class="field"><span>Who can join</span><div class="row wrap">${[['open', 'Anyone 18+'], ['invite', 'Invite code only'], ['closed', 'Nobody new']].map(([k, l]) => html`<${Chip} key=${k} on=${s.signups === k} onClick=${() => pick('signups', k)}>${l}<//>`)}</div></div>
      ${s.signups === 'invite' && html`<${Field} label="Invite code" id="site-invite" maxlength="40" autocomplete="off" value=${s.inviteCode} onInput=${edit('site', 'inviteCode')} hint="People type this when they join." />`}
      <div class="field"><span>Who can upload character pictures</span><div class="row wrap">${[['verified', 'Verified 18+ accounts'], ['everyone', 'Everyone'], ['off', 'Only admins']].map(([k, l]) => html`<${Chip} key=${k} on=${s.uploads === k} onClick=${() => pick('uploads', k)}>${l}<//>`)}</div>
        <small>Uploaded pictures aren't checked automatically. Everyone else uses the drawn portraits.</small></div>
      <${Field} label="Announcement" id="site-note" maxlength="200" value=${s.announcement} onInput=${edit('site', 'announcement')} placeholder="Shown at the top of Discover. Empty hides it." />
      <${Field} label="Care note" id="site-care" area="4" maxlength="500" value=${s.care} onInput=${edit('site', 'care')} hint="Shown in a chat when a message sounds like real distress. Add crisis lines for where your members live." />
    </div>
    <${SaveBar} busy=${busy} onSave=${() => save({ site: s })}>Site settings<//>`;
}

function Log() {
  const [log, setLog] = useState(null);
  useEffect(() => { get('/admin/log').then((d) => setLog(d.log), oops); }, []);
  if (!log) return html`<${Spinner} />`;
  return html`<div class="panel">${log.map((l, i) => html`<div key=${i} class="logrow"><span><b>${l.action}</b>${l.target && ': ' + l.target}</span>
      <small>${l.actor === 'system' ? 'Sizzle' : '@' + l.actor} · ${day(l.at)}${l.details && ' · ' + l.details}</small></div>`)}
    ${!log.length && html`<p class="hint">Nothing yet.</p>`}</div>
    <p class="hint">The last 150 admin actions.</p>`;
}
