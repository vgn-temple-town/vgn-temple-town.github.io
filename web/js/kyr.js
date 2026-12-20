// Know Your Resident register: Admin/EC see every flat; a resident fills in their own flat's form.
import { sb, S, html, icon, toast, sheet, on, q, onSubmit, flatLabel, fmtDate, chip, empty, all, downloadCsv } from './core.js';

const STATUS = { submitted: ['Submitted', 'ok'], pending: ['Pending', 'warn'], vacant: ['Vacant', ''] };
const manager = () => ['admin', 'committee'].includes(S.me.role);

export async function kyr(el, tab) {
  if (!manager()) return myForm(el);
  const rows = new Map((await all(() => sb.from('kyr').select('*').order('flat_id'))).map((k) => [k.flat_id, k]));
  const list = S.flats.map((f) => ({ f, k: rows.get(f.id) || { flat_id: f.id, status: 'pending' } }));
  const blocks = [...new Set(S.flats.map((f) => f.tower))];
  const count = (b, s) => list.filter(({ f, k }) => (!b || f.tower === b) && (!s || k.status === s)).length;
  const status = STATUS[tab] ? tab : '';
  const reload = () => kyr(el, tab);

  el.innerHTML = html`<div class="page-head"><h2>Residents register</h2><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="stats"><div class="stat ok"><b>${count('', 'submitted')}</b><span>Submitted</span></div>
      <div class="stat warn"><b>${count('', 'pending')}</b><span>Pending</span></div><div class="stat"><b>${count('', 'vacant')}</b><span>Vacant</span></div></div>
    <details class="card"><summary><b>Block-wise summary</b></summary><table class="tbl"><thead><tr><th>Block</th><th>Flats</th><th>Submitted</th><th>Pending</th><th>Vacant</th></tr></thead>
      <tbody>${blocks.map((b) => html`<tr><td>${b}</td><td>${count(b)}</td><td>${count(b, 'submitted')}</td><td>${count(b, 'pending')}</td><td>${count(b, 'vacant')}</td></tr>`)}</tbody>
      <tfoot><tr><th>All</th><th>${count()}</th><th>${count('', 'submitted')}</th><th>${count('', 'pending')}</th><th>${count('', 'vacant')}</th></tr></tfoot></table></details>
    <div class="pills scroll">${[['', 'All'], ['pending', 'Pending'], ['submitted', 'Submitted'], ['vacant', 'Vacant']].map(([s, t]) => html`<a href="#/kyr${s ? '/' + s : ''}" class="${s === status ? 'on' : ''}">${t}</a>`)}</div>
    <div class="card filters"><select id="kb"><option value="">All blocks</option>${blocks.map((b) => html`<option>${b}</option>`)}</select><input id="kq" type="search" placeholder="Name, phone or flat"></div>
    <div class="card list" id="krows"></div>`;

  const draw = () => {
    const b = el.querySelector('#kb').value, t = el.querySelector('#kq').value.trim().toLowerCase();
    const shown = list.filter(({ f, k }) => (!b || f.tower === b) && (!status || k.status === status)
      && (!t || [flatLabel(f), k.occupant_name, k.occupant_phone, k.owner_name, k.owner_phone, k.alt_phone].join(' ').toLowerCase().includes(t)));
    el.querySelector('#krows').innerHTML = html`${shown.length ? shown.slice(0, 200).map(({ f, k }) => html`<div class="row" data-act="open" data-id="${f.id}">
      <div class="grow"><div class="title">${flatLabel(f)} <span class="muted">· ${k.occupant_name || k.owner_name || 'No details'}</span></div>
        <div class="sub">${[k.occupant_phone, k.occupancy === 'tenant' ? `Tenant · owner ${k.owner_name || '?'}` : k.occupancy === 'owner' ? 'Owner' : ''].filter(Boolean).join(' · ')}</div></div>
      <div class="end">${chip(...STATUS[k.status])}</div></div>`) : empty('users', 'No flats match')}
      ${shown.length > 200 ? html`<p class="sub center">Showing 200 of ${shown.length}. Pick a block or search to narrow.</p>` : ''}`;
  };
  el.querySelector('#kb').onchange = draw; el.querySelector('#kq').oninput = draw; draw();

  on(el, {
    open: ({ id }) => editKyr(list.find(({ f }) => f.id === Number(id)), reload),
    csv: () => downloadCsv('kyr-register.csv', [['Flat', 'Status', 'Occupancy', 'Occupant', 'Occupant phone', 'Owner', 'Owner phone', 'Alternate phone', 'EB bill name', 'Property tax name', 'Form issued', 'Submitted', 'Note'],
      ...list.map(({ f, k }) => [flatLabel(f), STATUS[k.status][0], k.occupancy || '', k.occupant_name, k.occupant_phone, k.owner_name, k.owner_phone, k.alt_phone, k.eb_name, k.tax_name, k.issued_on, k.submitted_on, k.note])]),
  });
}

const fields = (k) => html`
  <label class="field"><span>Living here as</span><select name="occupancy"><option value="">—</option><option value="owner" ${k.occupancy === 'owner' ? 'selected' : ''}>Owner</option><option value="tenant" ${k.occupancy === 'tenant' ? 'selected' : ''}>Tenant</option></select></label>
  <div class="grid2"><label class="field"><span>Occupant name</span><input name="occupant_name" value="${k.occupant_name || ''}" maxlength="100"></label>
    <label class="field"><span>Occupant mobile</span><input name="occupant_phone" type="tel" inputmode="tel" value="${k.occupant_phone || ''}" maxlength="15"></label></div>
  <div class="grid2"><label class="field"><span>Owner name</span><input name="owner_name" value="${k.owner_name || ''}" maxlength="100"></label>
    <label class="field"><span>Owner mobile</span><input name="owner_phone" type="tel" inputmode="tel" value="${k.owner_phone || ''}" maxlength="15"></label></div>
  <label class="field"><span>Alternate mobile</span><input name="alt_phone" type="tel" inputmode="tel" value="${k.alt_phone || ''}" maxlength="15"></label>
  <label class="field"><span>Name on EB bill</span><input name="eb_name" value="${k.eb_name || ''}" maxlength="100"></label>
  <label class="field"><span>Name on property tax bill</span><input name="tax_name" value="${k.tax_name || ''}" maxlength="100"></label>`;

const values = (v) => Object.fromEntries(['occupancy', 'occupant_name', 'occupant_phone', 'owner_name', 'owner_phone', 'alt_phone', 'eb_name', 'tax_name']
  .map((n) => [n, (v[n] || '').trim() || null]));

function editKyr({ f, k }, reload) {
  const p = sheet(html`<h2>${flatLabel(f)}</h2>${k.updated_at ? html`<p class="muted">Updated ${fmtDate(k.updated_at)}</p>` : ''}<form class="stack">
    <label class="field"><span>Status</span><select name="status">${Object.entries(STATUS).map(([s, [t]]) => html`<option value="${s}" ${s === k.status ? 'selected' : ''}>${t}</option>`)}</select></label>
    ${fields(k)}
    <div class="grid2"><label class="field"><span>Form issued on</span><input type="date" name="issued_on" value="${k.issued_on || ''}"></label>
      <label class="field"><span>Submitted on</span><input type="date" name="submitted_on" value="${k.submitted_on || ''}"></label></div>
    <label class="field"><span>Note</span><input name="note" value="${k.note || ''}" maxlength="200"></label>
    <button class="btn primary big" type="submit">Save</button></form>`);
  onSubmit(p.querySelector('form'), async (v) => {
    await q(sb.from('kyr').upsert({ flat_id: f.id, status: v.status, ...values(v), issued_on: v.issued_on || null, submitted_on: v.submitted_on || null, note: v.note.trim() || null }));
    p.close(); toast(`${flatLabel(f)} saved`, 'ok'); reload();
  });
}

async function myForm(el) {
  const f = S.flats.find((x) => x.id === S.me.flat_id);
  if (!f) { el.innerHTML = html`${empty('users', 'The KYR form is for residents with a flat.')}`; return; }
  const k = (await q(sb.from('kyr').select('*').eq('flat_id', f.id))).at(0) || {};
  el.innerHTML = html`<h2>KYR form · ${flatLabel(f)}</h2>
    <p class="muted">Know Your Resident details for the society office. Only Admin and EC members can see them.</p>
    ${k.status === 'submitted' ? html`<p class="banner ok">Submitted${k.submitted_on ? ` on ${fmtDate(k.submitted_on)}` : ''}. Update anything that has changed.</p>` : ''}
    <form class="card stack">${fields({ occupant_name: S.me.name, occupant_phone: S.me.phone, ...k })}
      <button class="btn primary big" type="submit">${icon('check')}Submit KYR</button></form>`;
  onSubmit(el.querySelector('form'), async (v) => {
    const row = values(v);
    if (!row.occupancy || !row.occupant_name || !row.occupant_phone) return toast('Please fill in owner/tenant, your name and mobile', 'bad');
    await q(sb.from('kyr').upsert({ flat_id: f.id, ...row }));
    toast('KYR submitted. Thank you!', 'ok'); myForm(el);
  });
}
