// Sizzle website: making a character, editing one, and the list of the ones you made.
import { html, useState, useEffect, cls, Icon, Btn, Chip, Field, Spinner } from './lib.js';
import { S, set, changed, get, post, patch, del, oops, toast, go, sheet, Face, loadMine, loadChars, unlocked, remember } from './store.js';
import { artURL, PALS, HAIRS, EXTRAS, shade, randomLook } from './art.js';

const VOICES = [['rounded', 'Deep'], ['buttery', 'Warm'], ['airy', 'Bright'], ['glassy', 'Crisp']];
const blank = () => ({ id: null, name: '', short: '', tagline: '', description: '', persona: '', greeting: '', tags: '', mature: false, visibility: 'public', adult: false, voice: 'rounded', avatar: null, art: randomLook() });
const fromServer = (c) => ({ id: c.id, name: c.name, short: c.short || '', tagline: c.tagline || '', description: c.description || '', persona: c.persona || '', greeting: c.greeting || '',
  tags: (c.tags || []).join(', '), mature: !!c.mature, visibility: c.visibility, adult: !!c.mature, voice: c.voice || 'rounded', avatar: c.avatar || null, art: c.art && c.art.bg ? c.art : randomLook() });

// Shrinks a chosen photo to portrait size in the browser, then stores it on the site.
function pickPicture(file, done) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onerror = () => { URL.revokeObjectURL(url); toast("That file isn't a picture this browser can read.", 'bad'); done(null); };
  img.onload = () => {
    const cv = document.createElement('canvas');
    cv.width = 600;
    cv.height = 800;
    const k = Math.max(600 / img.width, 800 / img.height), w = img.width * k, h = img.height * k;
    cv.getContext('2d').drawImage(img, (600 - w) / 2, (800 - h) / 2, w, h);
    URL.revokeObjectURL(url);
    cv.toBlob(async (blob) => {
      try {
        const res = await fetch('/api/upload', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || "The picture couldn't be uploaded.");
        done(d.url);
      } catch (e) {
        toast(e.message, 'bad');
        done(null);
      }
    }, 'image/jpeg', 0.86);
  };
  img.src = url;
}

export function Create({ id }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [sure, setSure] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    setErr('');
    setSure(false);
    if (id) {
      if (!S.draft || S.draft.id !== id) {
        S.draft = null;
        get('/characters/' + encodeURIComponent(id)).then((d) => (d.character.mine || S.me.staff ? set({ draft: fromServer(d.character) }) : setGone(true)), () => setGone(true));
      }
    } else {
      if (!S.draft || S.draft.id) set({ draft: blank() });
      loadMine();
    }
  }, [id]);
  const d = S.draft && (S.draft.id || null) === (id || null) ? S.draft : null;
  if (gone) return html`<div class="page narrow"><h1 class="title">Edit character</h1><p class="hint">That character isn't yours to change, or it is gone.</p><${Btn} onClick=${() => go('/create')}>Make a new one<//></div>`;
  if (!d) return html`<div class="page narrow"><h1 class="title">${id ? 'Edit character' : 'Make a character'}</h1><${Spinner} /></div>`;

  const up = (k) => (e) => { d[k] = e.target.value; changed(); };
  const put = (patchD) => { Object.assign(d, patchD); changed(); };
  const look = (p) => put({ art: { ...d.art, ...p }, avatar: null });
  const canMature = unlocked() || (S.me.staff && d.id && d.mature);
  const onFile = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy('pic');
    pickPicture(file, (url) => { if (url) put({ avatar: url }); setBusy(''); });
  };
  const save = async () => {
    if (!d.name.trim() || !d.persona.trim() || !d.greeting.trim()) return setErr('Give them a name, a personality and a first message.');
    if (d.mature && !d.adult) return setErr('Tick the box to confirm this character is an adult and not a real person.');
    setBusy('save');
    setErr('');
    const body = { name: d.name, short: d.short, tagline: d.tagline, description: d.description, persona: d.persona, greeting: d.greeting, tags: d.tags, mature: d.mature, adult: d.adult,
      visibility: d.visibility, voice: d.voice, avatar: d.avatar, art: d.art };
    try {
      const r = d.id ? await patch('/characters/' + d.id, body) : await post('/characters', body);
      remember(r.character);
      set({ draft: null, mine: null, found: null, chats: null });
      loadChars();
      toast(r.character.name + (d.id ? ' is saved' : ' is ready'), 'ok');
      go('/');
      sheet({ type: 'char', id: r.character.id });
    } catch (e) {
      setErr(e.message);
      setBusy('');
    }
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    try {
      await del('/characters/' + d.id);
      set({ draft: null, mine: null, found: null, chats: null });
      loadChars();
      toast('Character deleted');
      go('/create');
    } catch (e) { oops(e); }
  };
  const preview = { id: d.id || 'draft', art: d.art, avatar: d.avatar };
  const drawn = !d.avatar;
  return html`<div class="page narrow">
    <div class="row">${id && html`<button type="button" class="iconbtn" aria-label="Back" onClick=${() => history.back()}><${Icon} n="chevron-left" s=${24} /></button>`}<h1 class="title">${id ? 'Edit character' : 'Make a character'}</h1></div>
    <div class="maker">
      <img class="maker-art" src=${artURL(preview)} alt="Character picture preview" />
      <div class="maker-ctl">
        <div class="row wrap"><${Btn} small icon="shuffle" onClick=${() => put({ art: randomLook(), avatar: null })}>Shuffle look<//>
          ${S.me.canUpload && html`<label class=${cls('btn small', busy === 'pic' && 'busy')}>${busy === 'pic' ? html`<i class="spin" />` : html`<${Icon} n="upload" s=${15} />`}Upload<input id="c-file" type="file" accept="image/*" class="sr" disabled=${busy === 'pic'} onChange=${onFile} /></label>`}</div>
        <div class="swatches" role="group" aria-label="Colors">${PALS.map((p, i) => html`<button type="button" key=${i} aria-label=${'Color set ' + (i + 1)} class=${cls('swatch', d.art.pal === i && drawn && 'on')}
          style=${`background:linear-gradient(135deg,${p.bg[2]},${p.outfit})`} onClick=${() => look({ ...p, pal: i, hatColor: shade(p.outfit, 0.55) })} />`)}</div>
        <div class="row wrap" role="group" aria-label="Hair">${HAIRS.map((h) => html`<${Chip} key=${h} on=${d.art.style === h && drawn} onClick=${() => look({ style: h })}>${h}<//>`)}</div>
        <div class="row wrap" role="group" aria-label="Extras">${EXTRAS.map((x) => html`<${Chip} key=${x} on=${(d.art.extra || 'none') === x && drawn} onClick=${() => look({ extra: x })}>${x}<//>`)}</div>
      </div>
    </div>
    ${!S.me.canUpload && html`<p class="hint">Your own picture uploads open ${S.me.age === 'verified' ? 'when the admins switch them on' : 'once an admin has verified you as 18+'}. The drawn portraits work for everyone.</p>`}
    <${Field} label="Name" id="c-name" maxlength="40" value=${d.name} onInput=${up('name')} placeholder="Captain Mira Vale" />
    <div class="kv"><${Field} label="Short name" id="c-short" maxlength="20" value=${d.short} onInput=${up('short')} placeholder="Mira" />
      <div class="field"><span>Voice</span><div class="row wrap">${VOICES.map(([k, l]) => html`<${Chip} key=${k} on=${d.voice === k} onClick=${() => put({ voice: k })}>${l}<//>`)}</div></div></div>
    <${Field} label="One-line hook" id="c-tagline" maxlength="90" value=${d.tagline} onInput=${up('tagline')} placeholder="Smuggler captain. Terrible at staying out of trouble." />
    <${Field} label="What people see on their page" id="c-desc" area="2" maxlength="500" value=${d.description} onInput=${up('description')} />
    <${Field} label="Personality and voice" id="c-persona" area="4" maxlength="3000" value=${d.persona} onInput=${up('persona')} placeholder="How they talk, what they want, what they'd never do." hint="Only you and the admins see this. It steers every reply." />
    <${Field} label="Their first message" id="c-greeting" area="3" maxlength="1200" value=${d.greeting} onInput=${up('greeting')} placeholder="*She looks up from the map.* You're late." hint="Put actions in *asterisks*. Write {{user}} where the other person's name goes." />
    <${Field} label="Tags, separated by commas" id="c-tags" value=${d.tags} onInput=${up('tags')} placeholder="Adventure, Sci-fi" hint="Up to five." />
    <div class="field"><span>Who is it for?</span>
      <div class="row wrap"><${Chip} on=${!d.mature} onClick=${() => put({ mature: false })}>Everyone<//>
        <${Chip} on=${d.mature} onClick=${() => (canMature ? put({ mature: true }) : sheet({ type: 'locked' }))}><${Icon} n=${canMature ? 'lock-open' : 'lock'} s=${13} />Mature 18+<//>
        <${Chip} on=${d.visibility === 'private'} aria-pressed=${d.visibility === 'private'} onClick=${() => put({ visibility: d.visibility === 'private' ? 'public' : 'private' })}>${d.visibility === 'private' ? 'Only me' : 'Public'}<//></div>
      ${d.mature && html`<label class="check"><input id="c-adult" type="checkbox" checked=${d.adult} onChange=${(e) => put({ adult: e.target.checked })} /><span>This character is an adult (18+) and isn't a real person.</span></label>`}
      <small>${d.mature ? 'Mature characters are shown only to accounts verified as 18+.' : 'Everyone characters keep things PG. Explicit writing needs the Mature setting.'}</small>
    </div>
    ${err && html`<p class="err" role="alert">${err}</p>`}
    <${Btn} kind="primary wide" icon=${id ? 'check' : 'wand-sparkles'} busy=${busy === 'save'} onClick=${save}>${id ? 'Save changes' : 'Create character'}<//>
    ${id && html`<${Btn} kind="danger" icon="trash-2" onClick=${remove}>${sure ? 'Tap again to delete for good' : 'Delete character'}<//>`}
    ${!id && S.mine && S.mine.length > 0 && html`<h2 class="h">Yours</h2>
      <div class="list">${S.mine.map((c) => html`<button type="button" key=${c.id} class="rowitem" onClick=${() => sheet({ type: 'char', id: c.id })}>
        <${Face} c=${c} s=${46} /><span class="rowtxt"><b>${c.name}${c.mature && html`<i class="tagline">18+</i>`}${c.visibility === 'private' && html`<i class="tagline">Only you</i>`}${c.status === 'hidden' && html`<i class="tagline">Hidden for review</i>`}</b>
          <small>${c.tagline || 'No hook yet'}</small></span><${Icon} n="chevron-right" s=${18} /></button>`)}</div>`}
  </div>`;
}
