// Japanese seat text for the Japanese versions' rooms (DOC '99, DOC 2000, DOC II Japanese), with the English kept
// underneath for English speakers who play them. John R Reeves III, MHA, 2026-12-07: "For all Japanese versions, we need
// Japanese menus and pop ups. And in Japanese versions, we need English accompanyments for the English people choosing
// to play Japanese versions."
//
// How: the seat pages keep writing their English exactly as before (their own code, the labs and the tests compare
// that text). On a Japanese room, a watcher puts the Japanese for each element's English in data-ja, and the page's
// CSS shows it above the English (::before), so the English stays the element's text and is shown under it. The same
// for title, aria-label and placeholder. English rooms never start the watcher.
//
// The words: room-lang-ja.js, one entry a sentence, English template to Japanese, {0} {1} for the parts filled in at
// run time (a horse name, a number). A message is split into sentences and each sentence translated on its own, so a
// message built from several sentences needs no entry of its own. A sentence with no entry shows in English only.

import { JA } from './room-lang-ja.js';

/** The room releases whose game is Japanese (DOC II English, Rev C and Rev D stay English). */
export const JA_RELEASES = Object.freeze(['doc99', 'doc2k', 'doc2']);
export const jaRoom = (release) => JA_RELEASES.includes(String(release || ''));

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Compile the table: exact sentences in a Map, templates as anchored patterns (longest first, so the most specific wins). */
export function compileTable(table) {
  const exact = new Map();
  const patterns = [];
  for (const [en, ja] of Object.entries(table)) {
    if (!/\{\d\}/.test(en)) { exact.set(en, ja); continue; }
    const order = [];
    const src = en.split(/(\{\d\})/).map((part) => {
      const m = /^\{(\d)\}$/.exec(part);
      if (!m) return escapeRe(part);
      order.push(Number(m[1]));
      return '(.+?)';
    }).join('');
    patterns.push({ re: new RegExp(`^${src}$`, 's'), order, ja, len: en.replace(/\{\d\}/g, '').length });
  }
  patterns.sort((a, b) => b.len - a.len);
  return { exact, patterns };
}

const TABLE = compileTable(JA);

/** Split a message into sentences: after . ! ? or a closing quote/bracket that follows one, before the next word. */
export function sentences(text) {
  return String(text).split(/(?<=[.!?]["')]?)\s+(?=["'(A-Z0-9{])/).map((s) => s.trim()).filter(Boolean);
}

/** One sentence in Japanese, or null when the table has none. A filled-in part is itself translated when it can be. */
export function sentenceJa(s, table = TABLE, depth = 0) {
  const hit = table.exact.get(s);
  if (hit !== undefined) return hit;
  if (depth > 1) return null;
  for (const p of table.patterns) {
    const m = p.re.exec(s);
    if (!m) continue;
    // A filled-in part never runs past the end of a sentence: 'Seat {0} in room {1}.' must not swallow the New horse
    // sentence after it (format pass finding #18, 2026-12-09); such a message is translated a sentence at a time.
    if (m.slice(1).some((v) => v !== undefined && sentences(v).length > 1)) continue;
    return p.ja.replace(/\{(\d)\}/g, (_, d) => {
      const v = m[p.order.indexOf(Number(d)) + 1];
      if (v === undefined) return '';
      const inner = sentenceJa(v, table, depth + 1);
      return inner !== null ? inner : v;
    });
  }
  return null;
}

/**
 * The Japanese for a whole message, or '' when no sentence of it has an entry. A sentence with no entry is left out of
 * the Japanese (it is in the English under it), so a half-known message still shows the part that is known.
 */
export function toJa(text, table = TABLE) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!t || /[぀-ヿ一-龯]/.test(t)) return '';
  const ja = messageJa(t, table);
  if (ja) return ja;
  // Emoji are decoration, not words: a line with no entry is tried again without them (finding #28, 2026-12-09).
  const plain = t.replace(/[\p{Extended_Pictographic}\p{Variation_Selector}\p{Join_Control}]/gu, '').replace(/\s+/g, ' ').trim();
  return plain && plain !== t ? messageJa(plain, table) : '';
}

function messageJa(t, table) {
  const whole = sentenceJa(t, table);
  if (whole !== null) return whole;
  const out = [];
  for (const s of sentences(t)) {
    const j = sentenceJa(s, table);
    if (j !== null) out.push(j);
  }
  return out.join('');
}

const ATTRS = ['title', 'aria-label', 'placeholder'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'CANVAS', 'VIDEO', 'AUDIO', 'svg', 'SVG', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION']);

/** The element whose text a text node belongs to, for the Japanese line: the nearest parent the page can style. */
function owner(node) {
  let el = node.nodeType === 1 ? node : node.parentElement;
  while (el && el.parentElement && getComputedStyleSafe(el) === 'inline' && el.tagName !== 'BUTTON' && el.tagName !== 'LABEL') el = el.parentElement;
  return el;
}
function getComputedStyleSafe(el) {
  try { return (el.ownerDocument.defaultView.getComputedStyle(el).display) || ''; } catch { return ''; }
}

/**
 * Put the Japanese on one element (data-ja), from its own text. An element whose text is only its children's (a box
 * of other elements) gets none: its children get their own. Returns the Japanese, '' for none.
 */
export function markElement(el, translate = toJa) {
  if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return '';
  // The on-screen pad's buttons already say their Japanese (room-seat-pad.js PAD_COPY) and have no room for two lines.
  if (typeof el.closest === 'function' && el.closest('.docpad, [data-ja-off]')) return '';
  let own = '';
  for (const n of el.childNodes) if (n.nodeType === 3) own += n.nodeValue;
  const hasBlockKids = [...el.children].some((c) => !/^(B|I|EM|STRONG|SPAN|SMALL|KBD|CODE|A|BR)$/.test(c.tagName));
  const text = own.trim() ? (hasBlockKids ? own : el.textContent) : '';
  const ja = text ? translate(text) : '';
  if (ja) { if (el.getAttribute('data-ja') !== ja) el.setAttribute('data-ja', ja); }
  else if (el.hasAttribute('data-ja')) el.removeAttribute('data-ja');
  return ja;
}

/** title, aria-label and placeholder: the Japanese first, then the English, in the attribute itself. */
export function markAttrs(el, translate = toJa) {
  if (!el || el.nodeType !== 1) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const key = `data-ja-${a}-en`;
    const en = el.getAttribute(key);
    if (en !== null && v.endsWith(en) && v !== en) continue; // already ours
    const ja = translate(v);
    if (!ja) { if (en !== null) el.removeAttribute(key); continue; }
    el.setAttribute(key, v);
    el.setAttribute(a, a === 'title' ? `${ja}\n${v}` : `${ja} / ${v}`);
  }
}

/** Mark everything under root now, then watch it. Returns stop(). */
export function startJa(root, { translate = toJa } = {}) {
  if (!root || typeof MutationObserver === 'undefined') return () => {};
  const doc = root.ownerDocument || root;
  if (doc.documentElement) { doc.documentElement.classList.add('room-ja'); if (!doc.documentElement.getAttribute('lang')) doc.documentElement.setAttribute('lang', 'en'); }
  const all = (r) => {
    const els = r.nodeType === 1 ? [r, ...r.querySelectorAll('*')] : [...r.querySelectorAll('*')];
    for (const el of els) { markElement(el, translate); markAttrs(el, translate); }
  };
  all(root.body || root);
  const pending = new Set();
  let queued = false;
  const flush = () => {
    queued = false;
    for (const el of pending) { if (el.isConnected) { markElement(el, translate); markAttrs(el, translate); if (el.children.length) for (const c of el.querySelectorAll('*')) { markElement(c, translate); markAttrs(c, translate); } } }
    pending.clear();
  };
  const obs = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') { if (!m.attributeName.startsWith('data-ja')) pending.add(m.target); continue; }
      const el = owner(m.target);
      if (el) pending.add(el);
      for (const n of m.addedNodes || []) if (n.nodeType === 1) pending.add(n);
    }
    if (!queued) { queued = true; (typeof queueMicrotask === 'function' ? queueMicrotask : (f) => Promise.resolve().then(f))(flush); }
  });
  obs.observe(root.body || root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  return () => obs.disconnect();
}

/** The CSS both seat pages carry for it (in the page, so it is there before the first message). */
export const JA_CSS = `
html.room-ja [data-ja]::before { content: attr(data-ja); display: block; font-size: 1.08em; font-weight: inherit; line-height: 1.35;
  font-family: "Hiragino Sans", "Yu Gothic UI", "Meiryo", "Noto Sans JP", system-ui, sans-serif; margin-bottom: .15em; }
html.room-ja [data-ja] { font-size: .92em; }
html.room-ja [data-ja] [data-ja] { font-size: 1em; }
html.room-ja button[data-ja]::before { font-size: 1.05em; margin-bottom: .05em; }
`;
