// Small page helpers shared by the app, the team dashboard and the practice planner.
// Browser only (they build page elements); the pure logic lives in game.js, connect.js and friends.

// Text made safe to put inside HTML (element content or a quoted attribute).
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Builds an element: h('button', { class: 'x', onclick: fn, text: 'Go' }, child, [more children]).
// Text always goes in as text, never as HTML, so nothing needs escaping. Attributes that are
// null, undefined or false are left out; true gives an empty attribute.
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}
