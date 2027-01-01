// Sports 2027 dashboard for Admin/EC. Residents enrol on the public page sports.html.
import { sb, S, html, icon, toast, on, q, all, empty, onSubmit, flatLabel, fmtDT, confirmSheet, downloadCsv } from './core.js';
import { SPORTS, ALL_SPORTS, GROUPS, groupOf } from './sports-list.js';

const LINK = new URL('sports.html', location.href).href;

export async function sports(el) {
  if (!['admin', 'committee'].includes(S.me.role)) {
    el.innerHTML = html`<div class="card stack"><h2>Sports 2027</h2><p class="muted">Enrol yourself and your family. Prizes on 26 January.</p><a class="btn primary big" href="sports.html">Enrol now</a></div>`;
    return;
  }
  const rows = await all(() => sb.from('sports_entries').select('*, flats(tower, number)').order('id', { ascending: false }));
  rows.forEach((r) => { r.group = groupOf(r.category, r.age); });
  const blocks = [...new Set(S.flats.map((f) => f.tower))];
  const count = (c, s) => rows.filter((r) => (!c || r.group === c) && (!s || r.sport === s)).length;
  const players = new Set(rows.map((r) => `${r.flat_id}|${r.name.toLowerCase()}`)).size;

  // two tables, because six groups side by side don't fit a phone
  const table = (title, groups) => html`<div class="card"><b>${title}</b><table class="tbl"><thead><tr><th>Game</th>${groups.map((c) => html`<th>${c.replace('–', '\u2060–\u2060')}</th>`)}</tr></thead>
      <tbody>${ALL_SPORTS.map((s) => html`<tr><td>${s}</td>${groups.map((c) => html`<td>${SPORTS[c.split(' ')[0]].includes(s) ? count(c, s) : '–'}</td>`)}</tr>`)}</tbody>
      <tfoot><tr><th>All</th>${groups.map((c) => html`<th>${count(c)}</th>`)}</tr></tfoot></table></div>`;

  el.innerHTML = html`<div class="page-head"><h2>Sports 2027</h2><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="stats"><div class="stat"><b>${players}</b><span>Players</span></div><div class="stat"><b>${rows.length}</b><span>Entries</span></div>
      <div class="stat"><b>${new Set(rows.map((r) => r.flat_id)).size}</b><span>Homes</span></div></div>
    <div class="card"><b>Enrolment link</b><p class="sub" style="overflow-wrap:anywhere">${LINK}</p>
      <div class="row-btns"><button class="btn" data-act="copy">Copy link</button><a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Temple Town Sports 2027: enrol here. Prizes on 26 January.\n${LINK}`)}">${icon('share')}WhatsApp</a></div></div>
    ${S.me.role === 'admin' ? html`<form class="card stack" id="wa"><label class="field"><span>WhatsApp group invite link (residents see a Join button after enrolling)</span>
      <input name="link" type="url" placeholder="https://chat.whatsapp.com/..." value="${S.settings.sports_whatsapp || ''}"></label><button class="btn" type="submit">Save link</button></form>` : ''}
    ${table('Kids and Girls', GROUPS.slice(0, 4))}${table('Men and Women', GROUPS.slice(4))}
    <div class="card stack"><div class="grid2"><select id="sc" aria-label="Category"><option value="">All categories</option>${GROUPS.map((c) => html`<option>${c}</option>`)}</select>
      <select id="ss" aria-label="Game"><option value="">All games</option>${ALL_SPORTS.map((s) => html`<option>${s}</option>`)}</select></div>
      <div class="grid2"><select id="sb" aria-label="Block"><option value="">All blocks</option>${blocks.map((b) => html`<option>${b}</option>`)}</select>
      <input id="sq" type="search" aria-label="Search" placeholder="Name, phone, door"></div></div>
    <h3 class="section">Players <span class="count" id="sn"></span></h3><div class="card list" id="srows"></div>`;

  const val = (id) => el.querySelector(id).value;
  const filtered = () => {
    const c = val('#sc'), s = val('#ss'), b = val('#sb'), t = val('#sq').trim().toLowerCase();
    return rows.filter((r) => (!c || r.group === c) && (!s || r.sport === s) && (!b || r.flats.tower === b)
      && (!t || `${r.name} ${r.phone} ${flatLabel(r.flats)}`.toLowerCase().includes(t)));
  };
  const draw = () => {
    const shown = filtered();
    el.querySelector('#sn').textContent = shown.length;
    el.querySelector('#srows').innerHTML = html`${shown.length ? shown.slice(0, 200).map((r) => html`<div class="row"><div class="grow">
        <div class="title">${r.name}, ${r.age} <span class="muted">· ${flatLabel(r.flats)}</span></div>
        <div class="sub">${r.group} · ${r.sport} · ${fmtDT(r.created_at)}</div></div>
      <a class="btn small" href="tel:${r.phone}" aria-label="Call ${r.name}">${icon('phone')}${r.phone}</a>
      <button class="btn danger-ghost small" data-act="del" data-id="${r.id}" aria-label="Remove ${r.name} from ${r.sport}">${icon('trash')}</button></div>`) : empty('users', rows.length ? 'No entries match' : 'No entries yet. Share the link to start.')}
      ${shown.length > 200 ? html`<p class="sub center">Showing 200 of ${shown.length}. Filter to narrow, or export.</p>` : ''}`;
  };
  ['#sc', '#ss', '#sb', '#sq'].forEach((id) => { el.querySelector(id).oninput = draw; });
  draw();

  const wa = el.querySelector('#wa');
  if (wa) onSubmit(wa, async ({ link }) => {
    const url = link.trim().split(/[?#]/)[0].replace(/\/$/, '') || null; // WhatsApp adds ?mode=... when sharing
    if (url && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(url)) return toast('Paste the invite link that starts with https://chat.whatsapp.com/', 'bad');
    await q(sb.from('settings').update({ sports_whatsapp: url }).eq('id', S.settings.id));
    S.settings.sports_whatsapp = url;
    toast(url ? 'Link saved. Residents will see the Join button' : 'Join button removed', 'ok');
  });

  on(el, {
    copy: async () => { try { await navigator.clipboard.writeText(LINK); toast('Link copied', 'ok'); } catch { toast('Press and hold the link to copy it', 'bad'); } },
    csv: () => downloadCsv('sports-2027.csv', [['Category', 'Game', 'Name', 'Age', 'Block', 'Door', 'Phone', 'Enrolled'],
      // names come from a public form: a leading quote stops Excel running them as formulas
      ...filtered().map((r) => [r.group, r.sport, r.name.replace(/^[=+\-@]/, "'$&"), r.age, r.flats.tower, r.flats.number, r.phone, fmtDT(r.created_at)])]),
    del: async ({ id }) => {
      const r = rows.find((x) => x.id === Number(id));
      if (!await confirmSheet('Remove entry?', `${r.name} (${flatLabel(r.flats)}) will be removed from ${r.group} ${r.sport}.`, 'Remove', 'danger')) return;
      await q(sb.from('sports_entries').delete().eq('id', r.id));
      toast('Entry removed', 'ok'); sports(el);
    },
  });
}
