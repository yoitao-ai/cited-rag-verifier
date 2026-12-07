// Tiny DOM builder. Children are always inserted as text nodes or existing
// elements, so bundle strings can never be parsed as HTML.
import { statusMeta } from './render.mjs';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

export const srOnly = (text) => h('span', { class: 'sr-only' }, text);

/** Status pill: a text label plus a tone class, never color alone. */
export function statusPill(status) {
  const meta = statusMeta(status);
  return h('span', { class: `pill tone-${meta.tone}` }, h('span', { class: 'pill-dot', 'aria-hidden': 'true' }), meta.label);
}

const LIFECYCLE_LABELS = { active: 'Active', superseded: 'Superseded', withdrawn: 'Withdrawn' };

export function lifecyclePill(state) {
  return h('span', { class: `pill lifecycle-${state}` }, LIFECYCLE_LABELS[state] ?? String(state));
}

export function passPill(pass) {
  return h('span', { class: `pill ${pass ? 'tone-verified' : 'tone-mismatch'}` }, pass ? 'Pass' : 'Flagged');
}
