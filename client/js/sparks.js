// Sizzle website: Sparks. Your balance, packs to buy, gift codes, plans and history.
import { html, useState, useEffect, cls, num, Icon, Btn, Field, Spinner } from './lib.js';
import { S, set, get, post, oops, toast, go, sheet, Sheet, SHEETS, putMe } from './store.js';

const priceOf = (p) => parseFloat(String(p.price).replace(/[^0-9.]/g, ''));
// How much more a pack gives per dollar than the smallest deal, as a whole percent.
function packBonus(p, packs) {
  const rates = packs.filter((x) => priceOf(x) > 0 && x.sparks > 0).map((x) => x.sparks / priceOf(x));
  if (!(priceOf(p) > 0) || rates.length < 2) return 0;
  const b = Math.round((p.sparks / priceOf(p) / Math.min(...rates) - 1) * 100);
  return b >= 5 ? b : 0;
}
const keep = (d) => { putMe(d.me); set({ wallet: d }); };

export function Sparks() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { get('/wallet').then(keep, oops); }, []);
  const w = S.wallet, me = S.me;
  // The server's day turns over at midnight UTC. Show that moment in the member's own time.
  const now = new Date();
  const refill = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (!w) return html`<div class="page narrow"><h1 class="title">Sparks</h1><${Spinner} /></div>`;
  const redeem = async (e) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    try {
      const d = await post('/wallet/redeem', { code });
      keep(d);
      setCode('');
      toast('+' + num(d.added) + ' Sparks', 'ok');
    } catch (x) { oops(x); }
    setBusy(false);
  };
  return html`<div class="page narrow">
    <h1 class="title">Sparks</h1>
    <div class="wallet"><span class="wallet-n"><${Icon} n="zap" s=${30} fill />${num(me.sparks)}</span>
      <span class="wallet-sub">saved Sparks, plus ${num(me.daily)} of ${num(me.dailySize)} free today</span>
      <span class="wallet-sub soft">${me.tierName} plan. Free Sparks refill every day at ${refill} and are spent first.</span></div>
    <div class="costs">${[['message-circle', 'Reply', w.costs.message], ['image', 'Picture', w.costs.image], ['volume-2', 'Voice reply', w.costs.voice]].map(([ic, l, n]) =>
      html`<div key=${l}><${Icon} n=${ic} s=${18} /><b>${n}</b><span>${l}</span></div>`)}</div>
    ${w.packs.length > 0 && html`<h2 class="h">Buy Sparks</h2>
      <div class="packs">${w.packs.map((p) => {
        const b = packBonus(p, w.packs);
        return html`<button type="button" key=${p.id} class="pack" aria-label=${'Buy ' + num(p.sparks) + ' Sparks for ' + p.price} onClick=${() => sheet({ type: 'buy', id: p.id })}>
          <span class="pack-n"><${Icon} n="zap" s=${20} fill />${num(p.sparks)}</span>
          <small>Sparks${b > 0 && html`<i class="pack-tag">+${b}%</i>`}</small>
          <span class="pack-price">${p.price}</span></button>`;
      })}</div>
      <p class="hint">One-time packs. They never expire and stack on top of your free daily Sparks.</p>`}
    <form class="redeem" onSubmit=${redeem}><${Field} grow label="Have a gift code?" id="code" value=${code} onInput=${(e) => setCode(e.target.value)} placeholder="Type it here" autocapitalize="characters" autocomplete="off" spellcheck=${false} />
      <${Btn} kind="primary" type="submit" icon="gift" busy=${busy}>Redeem<//></form>
    <h2 class="h">Plans</h2>
    <div class="tiers">${w.tiers.map((t) => html`<div key=${t.id} class=${cls('tier', me.tier === t.id && 'on')}>
      <b>${t.name}</b><ul>${t.perks.map((p) => html`<li key=${p}><${Icon} n="check" s=${14} />${p}</li>`)}</ul>
      ${me.tier === t.id && html`<span class="pill ok">Your plan</span>`}</div>`)}</div>
    ${w.tiers.length > 1 && html`<p class="hint">Plans are switched by the admins for now. Ask them if you'd like a different one.</p>`}
    <h2 class="h">History</h2>
    <div class="ledger">${w.ledger.map((l, i) => html`<div key=${i}><span>${l.why}</span><b class=${l.d > 0 ? 'plus' : ''}>${l.d > 0 ? '+' : ''}${num(l.d)}</b></div>`)}
      ${!w.ledger.length && html`<p class="hint">Nothing yet.</p>`}</div>
  </div>`;
}

function BuySheet({ id }) {
  const [busy, setBusy] = useState(false);
  const p = S.wallet && S.wallet.packs.find((x) => x.id === id);
  if (!p) return null;
  const checkout = async () => {
    setBusy(true);
    try {
      const d = await post('/wallet/buy', { pack: p.id });
      location.href = d.url;
    } catch (e) {
      oops(e);
      setBusy(false);
    }
  };
  return html`<${Sheet} title=${'Buy ' + num(p.sparks) + ' Sparks'}>
    <div class="row between line"><span>${num(p.sparks)} Sparks, one time</span><b>${p.price}</b></div>
    ${p.link ? html`<p class="hint">You pay on our payment partner's page, not here. Your Sparks land as soon as the payment is confirmed.</p>
        <${Btn} kind="primary wide" icon="zap" busy=${busy} onClick=${checkout}>Continue to checkout<//>`
      : html`<p class="hint">Card payments aren't switched on yet. Gift codes work in the meantime: ask the admins for one.</p>
        ${S.me.role === 'owner' && html`<${Btn} wide onClick=${() => go('/admin/sparks')}>Add a checkout link for this pack<//>`}`}
  <//>`;
}
SHEETS.buy = (s) => html`<${BuySheet} id=${s.id} />`;
