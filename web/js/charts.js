// Bar charts that double as filters, used by the sports and solar dashboards.
// dims: { id: { title, keys, of(row), cols?, label?(key), axis?(key) } }; pick: { id: chosen key }; passing(...skip): rows left, ignoring the named filters.
import { html, sheet, on } from './core.js';

const label = (dims, d, k) => dims[d].label?.(k) ?? k;

export const chart = (dims, d) => { const { title, keys, cols, axis } = dims[d]; return html`<div class="card"><h3>${title}</h3><div class="${cols ? 'vcols' : 'vbars'}" role="group" aria-label="${title}">
    ${keys.map((k) => html`<button data-act="pick" data-d="${d}" data-k="${k}">${cols ? html`<b></b><i></i><span>${axis ? axis(k) : k}</span>` : html`<span>${label(dims, d, k)}</span><i></i><b></b>`}</button>`)}</div></div>`; };

export function drawCharts(el, dims, pick, passing) {
  for (const d of Object.keys(dims)) {
    const pool = passing(d), n = {};
    pool.forEach((r) => { const k = dims[d].of(r); n[k] = (n[k] || 0) + 1; });
    const max = Math.max(1, ...Object.values(n));
    el.querySelectorAll(`.card [data-d="${d}"]`).forEach((b) => {
      const k = b.dataset.k, c = n[k] || 0;
      b.style.setProperty('--v', c / max);
      b.querySelector('b').textContent = c;
      b.title = `${label(dims, d, k)}: ${c} of ${pool.length}`;
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', pick[d] === k);
      b.classList.toggle('faded', !!pick[d] && pick[d] !== k);
    });
  }
}

export const chips = (dims, pick, hint) => {
  const on = Object.keys(dims).filter((d) => pick[d]);
  return html`${on.length ? html`${on.map((d) => html`<button class="chip-btn" data-act="drop" data-d="${d}" aria-label="Remove filter ${label(dims, d, pick[d])}">${label(dims, d, pick[d])} ✕</button>`)}<button class="chip-btn" data-act="clear">Clear all</button>`
    : html`<span class="sub">${hint}</span>`}`;
};

// Pop-up with the people behind a tapped number. Its buttons use the page's own handlers; it closes after a removal.
export function details(title, body, handlers) {
  const panel = sheet(html`<h2>${title}</h2>${body}`);
  on(panel, { ...handlers, del: async (d) => { if (await handlers.del(d)) panel.close(); } });
}
export const chosen = (dims, pick, none) => Object.keys(dims).filter((d) => pick[d]).map((d) => label(dims, d, pick[d])).join(' · ') || none;
