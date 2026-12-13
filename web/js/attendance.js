// Staff attendance: my check-in (scan the duty-post QR + selfie), live board,
// monthly timesheet, and duty posts with printable QR codes.
import { sb, S, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, onLive, chip, empty, fmtTime, fmtDate, ago, avatar, uploadPhoto, loadPhotos, downloadCsv, qrSvg, scan, TEAMS, all } from './core.js';

const GRACE = 15 * 60000; // minutes after shift start before someone counts as late
const isManager = () => ['admin', 'committee', 'guard'].includes(S.me.role);
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const atTime = (day, hhmm) => { const d = new Date(day); const [h, m] = hhmm.split(':'); d.setHours(h, m, 0, 0); return d; };
export const isLate = (row, w) => !!w?.shift_start && new Date(row.in_at) - atTime(row.in_at, w.shift_start) > GRACE;
const hours = (ms) => `${Math.floor(ms / 3600000)}h ${String(Math.round(ms / 60000) % 60).padStart(2, '0')}m`;

export async function attendance(el, tab) {
  const tabs = [['now', 'On duty'], ...(['admin', 'committee'].includes(S.me.role) ? [['month', 'Timesheet']] : []), ...(S.me.role === 'admin' ? [['posts', 'Duty posts']] : [])];
  if (!tabs.some(([t]) => t === tab)) tab = 'now';
  const me = await q(sb.from('workers').select('*').eq('member_id', S.me.id).eq('active', true).maybeSingle());
  el.innerHTML = html`<h2>Staff attendance</h2><div id="mine"></div>
    ${isManager() && tabs.length > 1 ? html`<div class="pills">${tabs.map(([t, l]) => html`<a href="#/attendance/${t}" class="${t === tab ? 'on' : ''}">${l}</a>`)}</div>` : ''}
    <div id="pane"></div>`;
  if (me) await myDuty(el.querySelector('#mine'), me);
  const pane = el.querySelector('#pane');
  if (!isManager()) { if (!me) pane.innerHTML = html`${empty('clock', 'You are not in the staff registry yet. Ask the admin.')}`; return; }
  await { now: board, month: timesheet, posts }[tab](pane);
  onLive('attendance', () => { if (tab === 'now') board(pane).then(() => loadPhotos(pane)); if (me) myDuty(el.querySelector('#mine'), me); });
}

// ---------------------------------------------------------------- my check-in

async function myDuty(el, me) {
  const [open] = await q(sb.from('attendance').select('*').eq('worker_id', me.id).is('out_at', null));
  el.innerHTML = html`<div class="card duty ${open ? 'on' : ''}">
    <div class="grow"><div class="sub">${open ? 'On duty since' : 'You are'}</div><div class="big-num">${open ? fmtTime(open.in_at) : 'Off duty'}</div>
      <div class="sub">${open ? `${ago(open.in_at)} so far` : me.shift_start ? `Shift ${me.shift_start.slice(0, 5)}–${(me.shift_end || '').slice(0, 5)}` : ''}</div></div>
    <button class="btn ${open ? 'danger' : 'ok'} big" data-act="mark">${icon(open ? 'out' : 'in')}${open ? 'Check out' : 'Check in'}</button></div>`;
  on(el, {
    mark: () => {
      const p = sheet(html`<h2>${open ? 'Check out' : 'Check in'}</h2><form class="stack">
        <p class="muted">1. Scan the QR code at your duty post.</p>
        <div class="row-btns">${'BarcodeDetector' in window ? html`<button class="btn primary" type="button" data-act="scan">${icon('scan')}Scan QR</button>` : ''}
          <input name="code" required class="upper" autocapitalize="characters" placeholder="or type the code under the QR" aria-label="Post code"></div>
        <p class="muted">2. Take a selfie.</p>
        <label class="photo-pick"><input type="file" name="photo" accept="image/*" capture="user" required>${icon('user')}<span>Take selfie</span></label>
        <button class="btn ${open ? 'danger' : 'ok'} big" type="submit">${open ? 'Check out' : 'Check in'}</button></form>`);
      const form = p.querySelector('form');
      form.photo.onchange = () => { p.querySelector('.photo-pick span').textContent = '✓ Selfie added'; };
      on(p, { scan: () => scan((text) => { form.code.value = text; }, 'Point at the QR code at your duty post') });
      onSubmit(form, async (v) => {
        const photo = await uploadPhoto(form.photo.files[0], 'attendance');
        const r = await q(sb.rpc('mark_attendance', { p_worker: null, p_post: v.code, p_photo: photo }));
        p.close(); toast(r === 'in' ? 'Checked in. Have a good shift!' : 'Checked out. Thank you!', 'ok'); myDuty(el, me);
      });
    },
  });
}

// ---------------------------------------------------------------- live board

async function board(el) {
  const [workers, rows] = await Promise.all([
    q(sb.from('workers').select('*, members(photo)').eq('active', true).order('name')),
    q(sb.from('attendance').select('*').or(`in_at.gte.${today0().toISOString()},out_at.is.null`).order('in_at')),
  ]);
  const now = Date.now();
  const state = (w) => {
    const mine = rows.filter((r) => r.worker_id === w.id);
    const open = mine.find((r) => !r.out_at);
    if (open) return { k: 'on', row: open, late: isLate(open, w) };
    if (mine.length) return { k: 'done', row: mine[mine.length - 1], late: isLate(mine[0], w) };
    if (w.shift_start && now - atTime(today0(), w.shift_start) > GRACE) return { k: 'missing' };
    return { k: 'off' };
  };
  const all = workers.map((w) => ({ w, s: state(w) }));
  const count = (k) => all.filter((x) => x.s.k === k).length;
  const status = ({ s }) => s.k === 'on' ? html`${s.late ? chip('Late', 'warn') : ''}${chip(`In ${fmtTime(s.row.in_at)}`, 'ok')}`
    : s.k === 'done' ? chip(`${fmtTime(s.row.in_at)}–${fmtTime(s.row.out_at)}`, '')
    : s.k === 'missing' ? chip('Not in yet', 'bad') : chip('Off', '');
  el.innerHTML = html`<div class="stats"><div class="stat ok"><b>${count('on')}</b><span>On duty</span></div>
      <div class="stat ${all.some((x) => x.s.late) ? 'warn' : ''}"><b>${all.filter((x) => x.s.late).length}</b><span>Late today</span></div>
      <div class="stat ${count('missing') ? 'bad' : ''}"><b>${count('missing')}</b><span>Not in yet</span></div></div>
    ${Object.entries(TEAMS).map(([t, label]) => {
      const team = all.filter((x) => x.w.team === t);
      return team.length ? html`<h3 class="section">${label} <span class="count">${team.filter((x) => x.s.k === 'on').length}/${team.length}</span></h3>
        <div class="card list">${team.map((x) => html`<button class="row" data-act="mark" data-id="${x.w.id}">${avatar({ name: x.w.name, photo: x.w.photo || x.w.members?.photo })}
          <div class="grow"><div class="title">${x.w.name}</div><div class="sub">${x.w.shift_start ? `Shift ${x.w.shift_start.slice(0, 5)}–${(x.w.shift_end || '').slice(0, 5)}` : 'No fixed shift'}</div></div>
          <div class="end">${status(x)}</div></button>`)}</div>` : '';
    })}
    ${workers.length ? '' : html`<div class="card">${empty('users', S.me.role === 'admin' ? 'Add staff in Admin → Staff first' : 'No staff in the registry yet')}</div>`}`;
  on(el, {
    mark: ({ id }) => {
      const { w, s } = all.find((x) => x.w.id === Number(id));
      const isIn = s.k === 'on';
      const p = sheet(html`<div class="center">${avatar({ name: w.name, photo: w.photo || w.members?.photo })}<h2>${w.name}</h2>
        <p class="muted">${TEAMS[w.team]}${isIn ? ` · on duty since ${fmtTime(s.row.in_at)}` : ''}</p></div>
        ${s.row?.in_photo ? html`<img class="photo-lg" data-photo="${s.row.in_photo}" alt="Check-in selfie">` : ''}
        <form class="stack"><label class="photo-pick"><input type="file" name="photo" accept="image/*" capture="environment">${icon('user')}<span>Photo (optional)</span></label>
        <div class="row-btns">${w.phone ? html`<a class="btn ghost" href="tel:${w.phone}">${icon('phone')}Call</a>` : ''}
        <button class="btn ${isIn ? 'danger' : 'ok'}" type="submit">${icon(isIn ? 'out' : 'in')}Mark ${isIn ? 'OUT' : 'IN'}</button></div></form>`);
      loadPhotos(p);
      const form = p.querySelector('form');
      form.photo.onchange = () => { p.querySelector('.photo-pick span').textContent = '✓ Photo added'; };
      onSubmit(form, async () => {
        const photo = await uploadPhoto(form.photo.files[0], 'attendance');
        const r = await q(sb.rpc('mark_attendance', { p_worker: w.id, p_post: null, p_photo: photo }));
        p.close(); toast(`${w.name} marked ${r.toUpperCase()}`, 'ok'); board(el).then(() => loadPhotos(el));
      });
    },
  });
}

// ---------------------------------------------------------------- monthly timesheet

export function summarise(workers, rows) {
  return workers.map((w) => {
    const mine = rows.filter((r) => r.worker_id === w.id);
    const days = new Set(mine.map((r) => new Date(r.in_at).toDateString())).size;
    const ms = mine.filter((r) => r.out_at).reduce((t, r) => t + (new Date(r.out_at) - new Date(r.in_at)), 0);
    return { w, days, ms, late: mine.filter((r) => isLate(r, w)).length, open: mine.some((r) => !r.out_at) };
  });
}

async function timesheet(el) {
  const month = localStorage.getItem('ts-month') || new Date().toISOString().slice(0, 7);
  const from = new Date(`${month}-01T00:00:00`);
  const to = new Date(from); to.setMonth(to.getMonth() + 1);
  const [workers, rows] = await Promise.all([
    q(sb.from('workers').select('*').order('team').order('name')),
    all(() => sb.from('attendance').select('*').gte('in_at', from.toISOString()).lt('in_at', to.toISOString()).order('in_at').order('id')),
  ]);
  const sum = summarise(workers, rows).filter((x) => x.w.active || x.days);
  el.innerHTML = html`<div class="card filters"><label class="field grow"><span>Month</span><input type="month" id="mon" value="${month}"></label></div>
    <div class="page-head"><h3 class="section">${sum.length} staff</h3><div class="mini-btns"><button class="btn ghost small" data-act="csv">Summary CSV</button><button class="btn ghost small" data-act="raw">All entries CSV</button></div></div>
    <div class="card list">${sum.length ? sum.map((x) => html`<div class="row"><div class="grow"><div class="title">${x.w.name}</div><div class="sub">${TEAMS[x.w.team]}</div></div>
      <div class="end"><b>${x.days} days</b><span class="sub">${hours(x.ms)}${x.late ? ` · ${x.late} late` : ''}${x.open ? ' · on duty' : ''}</span></div></div>`) : empty('clock', 'No staff')}</div>
    <p class="sub">Hours count completed shifts only. Late = more than 15 minutes after shift start.</p>`;
  el.querySelector('#mon').onchange = (e) => { localStorage.setItem('ts-month', e.target.value); timesheet(el); };
  const byId = Object.fromEntries(workers.map((w) => [w.id, w]));
  on(el, {
    csv: () => downloadCsv(`attendance-${month}.csv`, [['Name', 'Team', 'Days present', 'Hours', 'Late days'],
      ...sum.map((x) => [x.w.name, TEAMS[x.w.team], x.days, (x.ms / 3600000).toFixed(2), x.late])]),
    raw: () => downloadCsv(`attendance-entries-${month}.csv`, [['Name', 'Team', 'Date', 'In', 'Out', 'Hours', 'Late'],
      ...rows.map((r) => { const w = byId[r.worker_id]; return [w?.name, TEAMS[w?.team], fmtDate(r.in_at), fmtTime(r.in_at), fmtTime(r.out_at), r.out_at ? ((new Date(r.out_at) - new Date(r.in_at)) / 3600000).toFixed(2) : '', isLate(r, w) ? 'Yes' : '']; })]),
  });
}

// ---------------------------------------------------------------- duty posts

async function posts(el) {
  const list = await q(sb.from('posts').select('*').order('name'));
  el.innerHTML = html`<form class="card stack" id="np"><h3>Add a duty post</h3>
      <p class="sub">Print its QR and stick it at that spot (Main Gate, STP room, Clubhouse…). Staff scan it to check in, which proves they are there.</p>
      <div class="row-btns"><input name="name" required placeholder="e.g. Main Gate" aria-label="Post name"><button class="btn primary" type="submit">Add</button></div></form>
    <div class="card list">${list.length ? list.map((p) => html`<div class="row"><div class="avatar">${icon('scan')}</div><div class="grow"><div class="title">${p.name}</div><div class="sub">Code ${p.code}</div></div>
      <div class="mini-btns"><button class="btn ghost small" data-act="print" data-id="${p.id}">${icon('print')}QR</button><button class="btn danger-ghost small" data-act="del" data-id="${p.id}" aria-label="Remove">${icon('trash')}</button></div></div>`) : empty('scan', 'No duty posts yet')}</div>`;
  onSubmit(el.querySelector('#np'), async (v) => { await q(sb.from('posts').insert({ name: v.name.trim() })); posts(el); });
  on(el, {
    print: ({ id }) => {
      const p = list.find((x) => x.id === Number(id));
      const s = sheet(html`<div class="sticker"><div class="st-society">${S.settings.society_name}</div><div class="st-flat">Staff check-in · ${p.name}</div>
        <div class="qr">${qrSvg(p.code, 8)}</div><div class="st-flat">Code ${p.code}</div></div>
        <button class="btn primary big" data-act="go">${icon('print')}Print</button>`);
      on(s, { go: () => { document.body.classList.add('printing'); print(); document.body.classList.remove('printing'); } });
    },
    del: async ({ id }) => {
      if (await confirmSheet('Remove this post?', 'Its QR code stops working. Past attendance is kept.', 'Remove', 'danger')) { await q(sb.from('posts').delete().eq('id', id)); posts(el); }
    },
  });
}
