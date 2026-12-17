// Sizzle website: the interface library (htm with Preact), small helpers and the shared building blocks.
import { html, render, useState, useEffect, useRef, useErrorBoundary } from './vendor/htm-preact.js';
import { ICONS } from './icons.js';

export { html, render, useState, useEffect, useRef, useErrorBoundary };

export const cls = (...a) => a.filter(Boolean).join(' ');
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const num = (n) => Number(n || 0).toLocaleString('en-US');
export const fmtK = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n));
export const plural = (n, word) => `${num(n)} ${word}${Number(n) === 1 ? '' : 's'}`;
export const nick = (c) => (c && (c.short || String(c.name).split(' ')[0])) || 'Someone';
export const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};
export const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export const Icon = ({ n, s = 20, fill }) => html`<svg class="ic" width=${s} height=${s} viewBox="0 0 24 24" fill=${fill ? 'currentColor' : 'none'}
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
  dangerouslySetInnerHTML=${{ __html: ICONS[n] || '' }} />`;
export const Btn = ({ kind = '', icon, small, busy, children, ...rest }) => html`<button type="button" class=${cls('btn', kind, small && 'small')} ...${rest} disabled=${rest.disabled || busy}>
  ${busy ? html`<i class="spin" />` : icon && html`<${Icon} n=${icon} s=${small ? 15 : 18} />`}${children}</button>`;
export const Toggle = ({ on, onChange, disabled, label }) => html`<button type="button" role="switch" aria-checked=${!!on} aria-label=${label} disabled=${disabled}
  class=${cls('toggle', on && 'on')} onClick=${() => onChange(!on)}><i /></button>`;
export const Chip = ({ on, children, ...rest }) => html`<button type="button" class=${cls('chip', on && 'on')} ...${rest}>${children}</button>`;
export const Spinner = () => html`<div class="center"><i class="spin" role="status" aria-label="Loading" /></div>`;
// Story text: *actions* in asterisks are shown in a softer voice.
export function Rich({ text }) {
  return String(text).split(/(\*[^*\n]+\*)/g).filter(Boolean).map((p) => (p.length > 2 && p[0] === '*' && p[p.length - 1] === '*' ? html`<em>${p.slice(1, -1)}</em>` : p));
}
// A labelled text field. `area` makes it a multi-line box.
export const Field = ({ label, hint, area, grow, children, ...rest }) => html`<label class=${cls('field', grow && 'grow')}><span>${label}</span>
  ${children || (area ? html`<textarea rows=${area} ...${rest} />` : html`<input ...${rest} />`)}${hint && html`<small>${hint}</small>`}</label>`;
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    return false;
  }
}
