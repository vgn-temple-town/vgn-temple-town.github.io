// Admin panel: members, staff registry, flats, vehicles, bills & payments, blacklist, settings.
import { sb, S, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, flatLabel, flatOptions, flatById, money, fmtDate, chip, empty, plate, normPlate, notify, downloadCsv, ROLE_LABEL, DEPTS, roleLabel, TEAMS, avatar, uploadPhoto, loadPhotos, all, downloadFile } from './core.js';
import { monthName } from './resident.js';

const TABS = {
  members: ['Members', ['admin']],
  staff: ['Staff', ['admin']],
  flats: ['Flats', ['admin']],
  vehicles: ['Vehicles', ['admin', 'committee']],
  bills: ['Bills', ['admin', 'treasurer']],
  blacklist: ['Blacklist', ['admin', 'committee']],
  settings: ['Settings', ['admin']],
};

export async function admin(el, tab) {
  const mine = Object.keys(TABS).filter((t) => TABS[t][1].includes(S.me.role));
  if (!mine.length) { el.innerHTML = html`${empty('cog', 'Admin access only')}`; return; }
  if (!mine.includes(tab)) tab = mine[0];
  el.innerHTML = html`<h2>Admin</h2><div class="pills scroll">${mine.map((t) => html`<a href="#/admin/${t}" class="${t === tab ? 'on' : ''}">${TABS[t][0]}</a>`)}</div><div id="pane"></div>`;
  const pane = el.querySelector('#pane');
  await { members, staff, flats, vehicles, bills, blacklist, settings }[tab](pane);
}

// ---------------------------------------------------------------- members

const ROLES = ['resident', 'committee', 'treasurer', 'guard', 'staff', 'admin'];

async function members(el) {
  const list = await all(() => sb.from('members').select('*, flats(tower, number)').order('created_at', { ascending: false }).order('id'));
  const pending = list.filter((m) => m.status === 'pending');
  // match each sign-up's mobile against the KYR register
  await Promise.all(pending.map(async (m) => { if (m.phone) m.match = (await q(sb.rpc('kyr_match', { p_phone: m.phone })))[0]; }));
  const draw = (t = '') => {
    const rest = list.filter((m) => m.status !== 'pending' && (!t || `${m.name} ${m.email} ${m.flats ? flatLabel(m.flats) : ''}`.toLowerCase().includes(t)));
    el.querySelector('#mrows').innerHTML = html`${rest.slice(0, 150).map(memberRow)}`;
    loadPhotos(el);
  };
  const memberRow = (m) => html`<div class="row" data-act="edit" data-id="${m.id}">
    ${avatar(m)}
    <div class="grow"><div class="title">${m.name} <span class="muted">· ${m.flats ? flatLabel(m.flats) : 'no flat'}</span></div>
      <div class="sub">${m.email || ''} ${m.phone ? `· ${m.phone}` : ''} · ${m.is_owner ? 'Owner' : 'Tenant'}</div>
      ${m.status === 'pending' ? m.match ? html`<div class="sub ${m.match.flat_id === m.flat_id ? 'ok-text' : 'bad-text'}">${m.match.flat_id === m.flat_id ? '✓ Matches register' : '⚠ Register says'}: ${flatLabel(flatById(m.match.flat_id))} · ${m.match.name || ''}</div>`
        : html`<div class="sub bad-text">⚠ Mobile not in KYR register</div>` : ''}</div>
    <div class="end">${chip(roleLabel(m), m.role === 'resident' ? '' : 'brand')}${m.status === 'rejected' ? chip('Rejected', 'bad') : ''}</div></div>`;
  el.innerHTML = html`
    <h3 class="section">Waiting for approval <span class="count">${pending.length}</span></h3>
    <div class="card list">${pending.length ? pending.map(memberRow) : empty('check', 'No pending requests')}</div>
    <div class="page-head"><h3 class="section">All members · ${list.length - pending.length}</h3><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="card filters"><input id="mq" type="search" placeholder="Search name, email, flat"></div>
    <div class="card list" id="mrows"></div>`;
  el.querySelector('#mq').oninput = (e) => draw(e.target.value.trim().toLowerCase());
  draw();
  on(el, {
    csv: async () => {
      const cars = await all(() => sb.from('vehicles').select('flat_id, plate').eq('status', 'approved').order('id'));
      downloadCsv('members.csv', [['Flat', 'Name', 'Owner/Tenant', 'Phone', 'Email', 'Role', 'Status', 'Vehicles', 'Joined'],
        ...list.map((m) => [m.flats ? flatLabel(m.flats) : '', m.name, m.flat_id ? (m.is_owner ? 'Owner' : 'Tenant') : '', m.phone, m.email, roleLabel(m), m.status,
          cars.filter((c) => c.flat_id && c.flat_id === m.flat_id).map((c) => c.plate).join(' '), fmtDate(m.created_at)])]);
    },
    edit: ({ id }) => {
      const m = list.find((x) => x.id === id);
      if (m.is_super && m.id !== S.me.id) return sheet(html`<h2>${m.name}</h2>${chip('Super Admin', 'brand')}<p class="muted">The Super Admin can't be changed from the app.</p>`);
      if (m.is_super) {
        // the Super Admin can only pick their own flat; role stays locked (also enforced in the database)
        const p = sheet(html`<h2>${m.name}</h2>${chip('Super Admin', 'brand')}<p class="muted">Link your own flat to also use Guests, Vehicles and Bills as a resident.</p><form class="stack">
          <label class="field"><span>My flat</span><select name="flat_id"><option value="">No flat</option>${flatOptions(m.flat_id)}</select></label>
          <label class="field"><span>I am the</span><select name="is_owner"><option value="true" ${m.is_owner ? 'selected' : ''}>Owner</option><option value="false" ${m.is_owner ? '' : 'selected'}>Tenant</option></select></label>
          <button class="btn primary" type="submit">Save</button></form>`);
        return onSubmit(p.querySelector('form'), async (v) => {
          await q(sb.from('members').update({ flat_id: v.flat_id ? Number(v.flat_id) : null, is_owner: v.is_owner === 'true' }).eq('id', m.id));
          toast('Your flat is saved', 'ok'); setTimeout(() => location.reload(), 600);
        });
      }
      // only the Super Admin can grant or remove admin rights (also enforced in the database)
      const locked = m.role === 'admin' && !S.me.is_super;
      const roles = ROLES.filter((r) => r !== 'admin' || S.me.is_super || m.role === 'admin');
      const p = sheet(html`<h2>${m.name}</h2><p class="muted">${m.email || ''} · ${m.phone || ''}</p>
        ${locked ? html`<p class="banner warn">Only the Super Admin can change or remove an admin.</p>` : ''}<form class="stack">
        <label class="field"><span>Flat</span><select name="flat_id"><option value="">No flat (staff)</option>${flatOptions(m.flat_id ?? m.match?.flat_id)}</select></label>
        <label class="field"><span>Role</span><select name="role" ${locked ? 'disabled' : ''}>${roles.map((r) => html`<option value="${r}" ${r === m.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`)}</select></label>
        <label class="field" data-dept><span>Department</span><select name="department">${Object.entries(DEPTS).map(([k, t]) => html`<option value="${k}" ${k === m.department ? 'selected' : ''}>${t}</option>`)}</select></label>
        <div class="row-btns"><button class="btn danger" type="button" data-act="reject" ${locked ? 'disabled' : ''}>${m.status === 'pending' ? 'Reject' : 'Remove access'}</button>
        <button class="btn ok" type="submit">${m.status === 'approved' ? 'Save' : 'Approve'}</button></div></form>`);
      const form = p.querySelector('form');
      const showDept = () => { p.querySelector('[data-dept]').hidden = form.role.value !== 'staff'; };
      form.role.onchange = showDept; showDept();
      onSubmit(form, async (v) => {
        const role = v.role || m.role; // disabled select isn't submitted
        await q(sb.from('members').update({ status: 'approved', role, flat_id: v.flat_id ? Number(v.flat_id) : null, department: role === 'staff' ? v.department : null }).eq('id', m.id));
        p.close(); toast(`${m.name} approved`, 'ok'); members(el);
      });
      on(p, {
        reject: async () => {
          if (m.id === S.me.id) return toast("You can't remove yourself", 'bad');
          await q(sb.from('members').update({ status: 'rejected' }).eq('id', m.id));
          p.close(); members(el);
        },
      });
    },
  });
}

// ---------------------------------------------------------------- staff registry
// Everyone who works here, with or without the app. Security / Staff app users are added automatically.

async function staff(el) {
  const list = await q(sb.from('workers').select('*, members(photo, email)').order('active', { ascending: false }).order('name'));
  el.innerHTML = html`<div class="page-head"><h3 class="section">Staff registry · ${list.filter((w) => w.active).length}</h3>
      <div class="mini-btns"><button class="btn ghost small" data-act="csv">Export</button><button class="btn primary small" data-act="edit">${icon('plus')}Add</button></div></div>
    <p class="sub">Add housekeeping, security and other staff here, even if they don't use the app. People approved as Security or Staff in Members appear automatically.</p>
    ${Object.entries(TEAMS).map(([t, label]) => {
      const team = list.filter((w) => w.team === t);
      return team.length ? html`<h3 class="section">${label} <span class="count">${team.filter((w) => w.active).length}</span></h3>
        <div class="card list">${team.map((w) => html`<div class="row ${w.active ? '' : 'faded'}" data-act="edit" data-id="${w.id}">
          ${avatar({ name: w.name, photo: w.photo || w.members?.photo })}
          <div class="grow"><div class="title">${w.name}</div><div class="sub">${[w.phone, w.shift_start && `Shift ${w.shift_start.slice(0, 5)}–${(w.shift_end || '').slice(0, 5)}`, w.joined_on && `Since ${fmtDate(w.joined_on)}`].filter(Boolean).join(' · ')}</div></div>
          <div class="end">${w.member_id ? chip('App', 'brand') : ''}${w.active ? '' : chip('Left', '')}</div></div>`)}</div>` : '';
    })}
    ${list.length ? '' : html`<div class="card">${empty('users', 'No staff added yet')}</div>`}`;
  on(el, {
    csv: () => downloadCsv('staff.csv', [['Name', 'Team', 'Phone', 'ID proof no.', 'Joined', 'Shift start', 'Shift end', 'Uses app', 'Active'],
      ...list.map((w) => [w.name, TEAMS[w.team], w.phone, w.id_number, w.joined_on, w.shift_start, w.shift_end, w.member_id ? 'Yes' : 'No', w.active ? 'Yes' : 'No'])]),
    edit: ({ id }) => {
      const w = list.find((x) => x.id === Number(id)) || { active: true, team: 'housekeeping' };
      const p = sheet(html`<h2>${w.id ? w.name : 'Add staff'}</h2><form class="stack">
        <label class="profile-photo">${w.photo || w.members?.photo ? html`<img data-photo="${w.photo || w.members.photo}" alt="">` : html`<div class="avatar letter">${icon('user')}</div>`}
          <input type="file" name="photo" accept="image/*" capture="environment"><span class="btn ghost small">Take photo</span></label>
        <label class="field"><span>Name</span><input name="name" required value="${w.name || ''}"></label>
        <div class="grid2"><label class="field"><span>Team</span><select name="team">${Object.entries(TEAMS).map(([k, t]) => html`<option value="${k}" ${k === w.team ? 'selected' : ''}>${t}</option>`)}</select></label>
        <label class="field"><span>Mobile</span><input name="phone" type="tel" value="${w.phone || ''}"></label>
        <label class="field"><span>Shift starts</span><input name="shift_start" type="time" value="${(w.shift_start || '').slice(0, 5)}"></label>
        <label class="field"><span>Shift ends</span><input name="shift_end" type="time" value="${(w.shift_end || '').slice(0, 5)}"></label>
        <label class="field"><span>Joined on</span><input name="joined_on" type="date" value="${w.joined_on || ''}"></label>
        <label class="field"><span>ID proof no.</span><input name="id_number" value="${w.id_number || ''}" placeholder="Admins only"></label></div>
        ${w.member_id ? html`<p class="sub">Uses the app (${w.members?.email || ''}). Name and team follow their member account.</p>` : ''}
        ${w.id ? html`<label class="check"><input type="checkbox" name="active" ${w.active ? 'checked' : ''}> Currently working here</label>` : ''}
        <button class="btn primary big" type="submit">Save</button></form>`);
      loadPhotos(p);
      const form = p.querySelector('form');
      form.photo.onchange = () => { p.querySelector('.profile-photo .btn').textContent = '✓ Photo added'; };
      onSubmit(form, async (v) => {
        const row = { name: v.name.trim(), team: v.team, phone: v.phone.trim() || null, shift_start: v.shift_start || null, shift_end: v.shift_end || null,
          joined_on: v.joined_on || null, id_number: v.id_number.trim() || null, active: w.id ? !!v.active : true };
        const photo = await uploadPhoto(form.photo.files[0], 'avatars');
        if (photo) row.photo = photo;
        await q(w.id ? sb.from('workers').update(row).eq('id', w.id) : sb.from('workers').insert(row));
        p.close(); toast('Saved', 'ok'); staff(el).then(() => loadPhotos(el));
      });
    },
  });
}

// ---------------------------------------------------------------- flats

async function flats(el) {
  const list = await q(sb.from('flats').select('id, tower, number, sqft').order('tower').order('number'));
  const towers = Object.entries(list.reduce((a, f) => ({ ...a, [f.tower]: (a[f.tower] || 0) + 1 }), {}));
  el.innerHTML = html`
    <div class="stats">${towers.length ? towers.map(([t, n]) => html`<div class="stat"><b>${n}</b><span>Tower ${t}</span></div>`) : html`<div class="stat"><b>0</b><span>Flats</span></div>`}</div>
    <form class="card stack" id="gen"><h3>Add a tower quickly</h3>
      <div class="grid2"><label class="field"><span>Tower / block</span><input name="tower" required placeholder="A"></label>
      <label class="field"><span>Sq. ft (optional)</span><input name="sqft" type="number" min="0"></label>
      <label class="field"><span>Floors from</span><input name="f1" type="number" value="1" min="0" required></label>
      <label class="field"><span>Floors to</span><input name="f2" type="number" value="10" min="0" required></label></div>
      <label class="field"><span>Flats per floor</span><input name="per" type="number" value="4" min="1" max="30" required></label>
      <p class="sub">Creates numbers like 101, 102 … 1004.</p>
      <button class="btn primary" type="submit">Create flats</button></form>
    <form class="card stack" id="csv"><h3>Or paste a list</h3>
      <label class="field"><span>One flat per line: tower, number, sqft</span><textarea name="rows" rows="5" placeholder="A, 101, 1200&#10;A, 102, 1450&#10;Villa, 7, 2400"></textarea></label>
      <button class="btn primary" type="submit">Add flats</button></form>`;
  const add = async (rows) => {
    if (!rows.length) return toast('Nothing to add', 'bad');
    await q(sb.from('flats').upsert(rows, { onConflict: 'tower,number', ignoreDuplicates: true }));
    toast(`${rows.length} flats saved`, 'ok');
    S.flats = await q(sb.from('flats').select('id, tower, number, sqft').order('tower').order('number'));
    flats(el);
  };
  onSubmit(el.querySelector('#gen'), (v) => {
    const rows = [];
    for (let f = Number(v.f1); f <= Number(v.f2); f++) for (let n = 1; n <= Number(v.per); n++) rows.push({ tower: v.tower.trim().toUpperCase(), number: `${f}${String(n).padStart(2, '0')}`, sqft: v.sqft ? Number(v.sqft) : null });
    return add(rows);
  });
  onSubmit(el.querySelector('#csv'), (v) => add(v.rows.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((r) => r[0] && r[1])
    .map(([tower, number, sqft]) => ({ tower: tower.toUpperCase(), number, sqft: Number(sqft) || null }))));
}

// ---------------------------------------------------------------- vehicles

async function vehicles(el) {
  const list = await all(() => sb.from('vehicles').select('*, flats(tower, number)').order('created_at', { ascending: false }).order('id'));
  const pending = list.filter((v) => v.status === 'pending');
  const row = (v) => html`<div class="row"><div class="grow">${plate(v.plate)}<div class="sub"><b>${flatLabel(v.flats)}</b> · ${[v.kind, v.model, v.colour, v.slot].filter(Boolean).join(' · ')}</div></div>
    <div class="mini-btns">${v.status === 'pending' ? html`<button class="btn ok small" data-act="ok" data-id="${v.id}">${icon('check')}Approve</button>` : ''}
    <button class="btn danger-ghost small" data-act="del" data-id="${v.id}" aria-label="Remove">${icon('trash')}</button></div></div>`;
  el.innerHTML = html`<h3 class="section">Waiting for approval <span class="count">${pending.length}</span></h3>
    <div class="card list">${pending.length ? pending.map(row) : empty('check', 'Nothing to approve')}</div>
    <h3 class="section">All vehicles · ${list.length - pending.length}</h3>
    <div class="card filters"><input id="vq" type="search" placeholder="Search plate or flat"></div><div class="card list" id="vrows"></div>`;
  const draw = (t) => {
    const n = normPlate(t);
    el.querySelector('#vrows').innerHTML = html`${list.filter((v) => v.status === 'approved' && (!t || v.plate.includes(n) || flatLabel(v.flats).toUpperCase().includes(t.toUpperCase()))).slice(0, 150).map(row)}`;
  };
  el.querySelector('#vq').oninput = (e) => draw(e.target.value.trim());
  draw('');
  on(el, {
    ok: async ({ id }) => { await q(sb.from('vehicles').update({ status: 'approved' }).eq('id', id)); toast('Vehicle approved', 'ok'); vehicles(el); },
    del: async ({ id }) => { if (await confirmSheet('Remove vehicle?', 'It will no longer be recognised at the gate.', 'Remove', 'danger')) { await q(sb.from('vehicles').delete().eq('id', id)); vehicles(el); } },
  });
}

// ---------------------------------------------------------------- bills

async function bills(el) {
  const now = new Date();
  const period = localStorage.getItem('bill-period') || now.toISOString().slice(0, 7);
  const [list, submitted] = await Promise.all([
    q(sb.from('bills').select('*, flats(tower, number)').eq('period', period).order('flat_id')),
    q(sb.from('bills').select('*, flats(tower, number)').eq('status', 'submitted').order('period')),
  ]);
  const sum = (s) => list.filter((b) => !s || b.status === s).reduce((t, b) => t + Number(b.amount), 0);
  const today = now.toISOString().slice(0, 10);
  const defaulters = list.filter((b) => b.status === 'unpaid' && b.due_date < today);
  el.innerHTML = html`
    <div class="card filters"><label class="field grow"><span>Month</span><input type="month" id="per" value="${period}"></label></div>
    <div class="stats"><div class="stat"><b>${money(sum())}</b><span>Billed</span></div><div class="stat ok"><b>${money(sum('paid'))}</b><span>Collected</span></div>
      <div class="stat ${defaulters.length ? 'bad' : ''}"><b>${list.filter((b) => b.status !== 'paid').length}</b><span>Pending flats</span></div></div>

    <h3 class="section">Payments to confirm <span class="count">${submitted.length}</span></h3>
    <div class="card list">${submitted.length ? submitted.map((b) => html`<div class="row"><div class="grow"><div class="title">${flatLabel(b.flats)} · ${money(b.amount)}</div>
      <div class="sub">${monthName(b.period)} · UTR <b>${b.utr}</b></div><div class="sub">Check this UTR in the bank / UPI app before confirming</div></div>
      <div class="mini-btns"><button class="btn ok small" data-act="paid" data-id="${b.id}">${icon('check')}Received</button><button class="btn danger-ghost small" data-act="bounce" data-id="${b.id}">Not found</button></div></div>`)
      : empty('check', 'No payments waiting')}</div>

    ${list.length ? '' : html`<form class="card stack" id="gen"><h3>Generate bills for ${monthName(period)}</h3>
      <div class="grid2"><label class="field"><span>Rate per sq. ft (₹)</span><input name="rate" type="number" step="0.01" min="0" value="0" required></label>
      <label class="field"><span>Fixed per flat (₹)</span><input name="fixed" type="number" step="0.01" min="0" value="0" required></label></div>
      <label class="field"><span>Due date</span><input name="due" type="date" required value="${period}-10"></label>
      <p class="sub">Amount = sq. ft × rate + fixed. Flats without sq. ft pay only the fixed amount.</p>
      <button class="btn primary" type="submit">Generate</button></form>`}

    ${list.length ? html`<div class="page-head"><h3 class="section">${monthName(period)} · ${list.length} flats</h3>
      <div class="mini-btns"><button class="btn ghost small" data-act="remind">${icon('bell')}Remind unpaid</button><button class="btn ghost small" data-act="csv">Export</button></div></div>
      <div class="card list">${list.map((b) => html`<div class="row"><div class="grow"><div class="title">${flatLabel(b.flats)}</div><div class="sub">Due ${fmtDate(b.due_date)}${b.utr ? ` · UTR ${b.utr}` : ''}</div></div>
        <div class="end"><b>${money(b.amount)}</b>${b.status === 'paid' ? chip('Paid', 'ok') : b.status === 'submitted' ? chip('Confirming', 'warn') : chip(b.due_date < today ? 'Overdue' : 'Unpaid', b.due_date < today ? 'bad' : 'warn')}
        ${b.status === 'unpaid' ? html`<button class="btn ghost small" data-act="paid" data-id="${b.id}">Mark paid (cash)</button>` : ''}</div></div>`)}</div>` : ''}`;

  el.querySelector('#per').onchange = (e) => { localStorage.setItem('bill-period', e.target.value); bills(el); };
  const gen = el.querySelector('#gen');
  if (gen) onSubmit(gen, async (v) => {
    const n = await q(sb.rpc('generate_bills', { p_period: period, p_due: v.due, p_rate: Number(v.rate), p_fixed: Number(v.fixed) }));
    toast(`${n} bills created`, 'ok'); bills(el);
  });
  on(el, {
    paid: async ({ id }) => { await q(sb.from('bills').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', id)); toast('Marked as paid', 'ok'); bills(el); },
    bounce: async ({ id }) => {
      if (!await confirmSheet('Payment not found?', 'The bill goes back to unpaid so the resident can enter the correct UTR.', 'Mark unpaid', 'danger')) return;
      await q(sb.from('bills').update({ status: 'unpaid', utr: null }).eq('id', id)); bills(el);
    },
    remind: () => { notify('bills'); toast('Reminders sent to flats with unpaid bills', 'ok'); },
    csv: () => downloadCsv(`maintenance-${period}.csv`, [['Flat', 'Amount', 'Due', 'Status', 'UTR', 'Paid on'],
      ...list.map((b) => [flatLabel(b.flats), b.amount, b.due_date, b.status, b.utr, fmtDate(b.paid_at)])]),
  });
}

// ---------------------------------------------------------------- blacklist

async function blacklist(el) {
  const list = await q(sb.from('blacklist').select('*').order('created_at', { ascending: false }));
  el.innerHTML = html`<form class="card stack" id="bl"><h3>Block a vehicle</h3>
      <div class="grid2"><label class="field"><span>Plate</span><input name="plate" required class="upper" autocapitalize="characters"></label>
      <label class="field"><span>Reason</span><input name="reason" placeholder="Reason shown to guard"></label></div>
      <button class="btn danger" type="submit">Add to blacklist</button></form>
    <div class="card list">${list.length ? list.map((b) => html`<div class="row"><div class="grow">${plate(b.plate)}<div class="sub">${b.reason || ''} · ${fmtDate(b.created_at)}</div></div>
      <button class="btn ghost small" data-act="del" data-p="${b.plate}">Unblock</button></div>`) : empty('shield', 'No blocked vehicles')}</div>`;
  onSubmit(el.querySelector('#bl'), async (v) => {
    await q(sb.from('blacklist').insert({ plate: normPlate(v.plate), reason: v.reason || null }));
    blacklist(el);
  });
  on(el, { del: async ({ p }) => { await q(sb.from('blacklist').delete().eq('plate', p)); blacklist(el); } });
}

// ---------------------------------------------------------------- settings

// Every table with society data, and the key it is paged by. push_subs is left out: device addresses, useless in a restore.
const BACKUP = [['settings', ['id']], ['flats', ['id']], ['members', ['id']], ['kyr', ['flat_id']], ['vehicles', ['id']], ['blacklist', ['plate']], ['passes', ['id']],
  ['gate_log', ['id']], ['notices', ['id']], ['complaints', ['id']], ['bills', ['id']], ['sos', ['id']], ['workers', ['id']], ['posts', ['id']],
  ['attendance', ['id']], ['cheques', ['id']], ['invoices', ['id']], ['invoice_reviews', ['invoice_id', 'member_id']], ['ledger_entries', ['id']], ['contracts', ['id']], ['sports_entries', ['id']], ['solar_optins', ['flat_id']]];

// "V1-V3, G5" -> V1 V2 V3 G5 (a range keeps its letters; at most 300 slots)
export const parseSlots = (t) => [...new Set(t.toUpperCase().split(/[\s,]+/).filter(Boolean).flatMap((s) => {
  const m = s.match(/^([A-Z]*)(\d+)-\1?(\d+)$/);
  if (!m || +m[3] < +m[2] || +m[3] - +m[2] > 300) return [s];
  return Array.from({ length: +m[3] - +m[2] + 1 }, (_, i) => m[1] + (+m[2] + i));
}))].slice(0, 300);

function settings(el) {
  const s = S.settings;
  el.innerHTML = html`<form class="card stack" id="st">
    <label class="field"><span>Society name</span><input name="society_name" value="${s.society_name}" required></label>
    <div class="grid2"><label class="field"><span>Society UPI ID</span><input name="upi_id" value="${s.upi_id || ''}" placeholder="society@okhdfcbank"></label>
    <label class="field"><span>UPI payee name</span><input name="upi_name" value="${s.upi_name || ''}"></label>
    <label class="field"><span>Max vehicles per flat</span><input name="max_vehicles_per_flat" type="number" min="1" value="${s.max_vehicles_per_flat}"></label>
    <label class="field"><span>Overstay alert after (minutes)</span><input name="overstay_minutes" type="number" min="15" value="${s.overstay_minutes}"></label>
    <label class="field"><span>Visitor parking slots</span><input name="visitor_slots" value="${(s.visitor_slots || []).join(', ')}" placeholder="V1-V20, G1, G2" autocapitalize="characters"></label>
    <label class="field"><span>Opening bank balance (₹)</span><input name="opening_balance" type="number" step="0.01" value="${s.opening_balance ?? 0}"></label>
    <label class="field"><span>Balance as on date</span><input name="opening_date" type="date" value="${s.opening_date || ''}"></label>
    <label class="field"><span>EC approvals needed per invoice</span><input name="invoice_approvals" type="number" min="1" max="10" value="${s.invoice_approvals ?? 2}"></label></div>
    <button class="btn primary" type="submit">Save settings</button></form>
    ${S.me.role === 'admin' ? html`<div class="card stack"><h3>Backup everything</h3>
      <p class="sub">Downloads all society data (members, flats, vehicles, gate log, bills, complaints, staff, attendance, invoices, cheques, ledger, contracts) as one file. Keep it in Google Drive or email it to yourself. Photos are not included. Do this once a month.</p>
      <p class="sub" id="last-backup">Last backup from this phone: ${localStorage.getItem('last-backup') || 'never'}</p>
      <button class="btn primary" type="button" data-act="backup">Download backup</button></div>` : ''}
    <div class="card stack"><h3>Free up photo space</h3>
      <p class="sub">The free plan stores 1 GB of photos. Visitor photos and attendance selfies older than the days below are deleted; the entries themselves stay. Do this once a month.</p>
      <div class="row-btns"><input id="keep" type="number" min="7" value="60" aria-label="Keep days"><button class="btn danger" data-act="clean">Delete old photos</button></div></div>`;
  on(el, {
    backup: async (_, btn) => {
      btn.disabled = true;
      try {
        const data = {};
        for (const [table, key] of BACKUP) {
          btn.textContent = `Saving ${table.replace('_', ' ')}…`;
          data[table] = await all(() => key.reduce((qr, k) => qr.order(k), sb.from(table).select('*')));
        }
        const day = new Date().toLocaleDateString('en-CA');
        downloadFile(`vgn-backup-${day}.json`, JSON.stringify({ app: 'society-app', made: new Date().toISOString(), by: S.me.email,
          counts: Object.fromEntries(Object.entries(data).map(([t, r]) => [t, r.length])), data }), 'application/json');
        localStorage.setItem('last-backup', day);
        el.querySelector('#last-backup').textContent = `Last backup from this phone: ${day}`;
        toast(`Backup saved: ${Object.values(data).reduce((n, r) => n + r.length, 0)} records`, 'ok');
      } finally { btn.disabled = false; btn.textContent = 'Download backup'; }
    },
    clean: async () => {
      const days = Math.max(7, Number(el.querySelector('#keep').value) || 60);
      if (!await confirmSheet(`Delete photos older than ${days} days?`, 'Visitor photos and attendance selfies. This cannot be undone.', 'Delete', 'danger')) return;
      const cutoff = new Date(Date.now() - days * 864e5).toISOString();
      let n = 0;
      for (;;) { // batches of 100: remove the files, then clear the links
        const gate = await q(sb.from('gate_log').select('id, photo').not('photo', 'is', null).lt('created_at', cutoff).limit(100));
        const att = await q(sb.from('attendance').select('id, in_photo, out_photo').or('in_photo.not.is.null,out_photo.not.is.null').lt('in_at', cutoff).limit(100));
        const paths = [...gate.map((g) => g.photo), ...att.flatMap((a) => [a.in_photo, a.out_photo])].filter(Boolean);
        if (!paths.length) break;
        await q(sb.storage.from('photos').remove(paths));
        if (gate.length) await q(sb.from('gate_log').update({ photo: null }).in('id', gate.map((g) => g.id)));
        if (att.length) await q(sb.from('attendance').update({ in_photo: null, out_photo: null }).in('id', att.map((a) => a.id)));
        n += paths.length;
      }
      toast(n ? `${n} old photos deleted` : 'No old photos to delete', 'ok');
    },
  });
  onSubmit(el.querySelector('#st'), async (v) => {
    S.settings = await q(sb.from('settings').update({
      society_name: v.society_name.trim(), upi_id: v.upi_id.trim() || null, upi_name: v.upi_name.trim() || null,
      max_vehicles_per_flat: Number(v.max_vehicles_per_flat), overstay_minutes: Number(v.overstay_minutes), visitor_slots: parseSlots(v.visitor_slots), invoice_approvals: Number(v.invoice_approvals), opening_balance: Number(v.opening_balance) || 0, opening_date: v.opening_date || null,
    }).eq('id', 1).select().single());
    toast('Settings saved', 'ok');
  });
}
