// Guard screens: gate (vehicles, passes, visitors), inside now, log.
// Vehicle list and flats are cached on the phone so plate search is instant
// and resident in/out still works with no internet (queued, synced later).
import { sb, S, html, icon, toast, sheet, on, q, onSubmit, onLive, entryRow, plate, flatLabel, flatById, ago, fmtDT, chip, empty, notify, uploadPhoto, normPlate, isNetErr, friendly, downloadCsv, loadPhotos, KINDS, scan, all } from './core.js';

const gateName = () => localStorage.getItem('gate') || 'Main Gate';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let cache = load('vcache', { vehicles: [], blacklist: [] });
async function refreshCache() {
  const [vehicles, blacklist] = await Promise.all([
    all(() => sb.from('vehicles').select('id, plate, kind, model, colour, slot, flat_id, flats(tower, number)').eq('status', 'approved').order('id')),
    q(sb.from('blacklist').select('plate, reason')),
  ]);
  cache = { vehicles, blacklist };
  save('vcache', cache);
}

// ---------- offline queue of resident vehicle moves
const queue = () => load('queue', []);
async function flush() {
  let items = queue();
  while (items.length) {
    const m = items[0];
    const { error } = await sb.rpc('vehicle_move', { p_vehicle: m.vehicle, p_dir: m.dir, p_gate: m.gate, p_at: m.at });
    if (error && isNetErr(error)) return;
    if (error) toast(`Could not sync ${m.plate}: ${friendly(error)}`, 'bad');
    items = queue().slice(1);
    save('queue', items);
  }
  document.querySelectorAll('[data-queue]').forEach((e) => { e.hidden = true; });
}
addEventListener('online', flush);
setInterval(() => navigator.onLine && queue().length && flush(), 30000);

async function move(v, dir) {
  const m = { vehicle: v.id, dir, gate: gateName(), at: new Date().toISOString(), plate: v.plate };
  const { error } = navigator.onLine ? await sb.rpc('vehicle_move', { p_vehicle: m.vehicle, p_dir: dir, p_gate: m.gate, p_at: m.at }) : { error: { message: 'offline' } };
  if (error && !isNetErr(error) && error.message !== 'offline') return toast(friendly(error), 'bad');
  if (error) { save('queue', [...queue(), m]); toast(`Saved offline: ${v.plate} ${dir.toUpperCase()}`, 'warn'); return; }
  navigator.vibrate?.(80);
  toast(`${dir === 'in' ? '⬇ IN' : '⬆ OUT'} · ${v.plate} · ${flatLabel(v.flats)}`, 'ok');
}

// ---------------------------------------------------------------- gate

export async function gate(el) {
  if (navigator.onLine) refreshCache().catch(() => {});
  if (!S.flats.length) S.flats = load('flats', []);
  const waitingList = await sb.from('gate_log').select('*, flats(tower, number)').eq('status', 'waiting').order('created_at').then((r) => r.data || []);
  const n = queue().length;
  el.innerHTML = html`
    <div class="card search-card">
      <label class="sr" for="gq">Plate number or pass code</label>
      <div class="search-row">
        <input id="gq" class="gate-input" placeholder="Plate no. or 6-digit code" autocomplete="off" autocapitalize="characters" spellcheck="false">
        ${'BarcodeDetector' in window ? html`<button class="btn primary icon-btn" data-act="scan" aria-label="Scan QR">${icon('scan')}</button>` : ''}
      </div>
      <div id="results"></div>
      <div class="sub gate-name">${icon('shield')} ${gateName()} ${n ? html`<span data-queue>· ${n} offline entries waiting to sync</span>` : ''}</div>
    </div>
    <h3 class="section">New visitor</h3>
    <div class="tiles four">${['guest', 'delivery', 'cab', 'service'].map((k) => html`<button class="tile k-${k}" data-act="visitor" data-kind="${k}">${icon(KINDS[k][1])}<span>${KINDS[k][0]}</span></button>`)}</div>
    <h3 class="section">Waiting for approval <span class="count">${waitingList.length}</span></h3>
    <div class="card list" id="waiting">${waitingRows(waitingList)}</div>`;

  const input = el.querySelector('#gq');
  const results = el.querySelector('#results');
  input.oninput = () => search(input.value, results);
  input.focus();
  on(el, {
    scan: () => scan((text) => { input.value = text; search(text, results); }),
    visitor: ({ kind }) => visitorForm(kind, ''),
    unknown: () => visitorForm('guest', normPlate(input.value)),
    pass: async () => {
      const e = await q(sb.rpc('use_pass', { p_code: input.value.trim(), p_gate: gateName() }));
      navigator.vibrate?.(80);
      toast(`✓ Pass OK · ${e.name} → ${flatLabel(flatById(e.flat_id))}`, 'ok');
      if ((e.plate || e.note === 'Parking requested') && slots().length) parkSheet(e);
      input.value = ''; results.innerHTML = ''; input.focus();
    },
    move: ({ id, dir }) => {
      move(cache.vehicles.find((v) => v.id === Number(id)), dir);
      input.value = ''; results.innerHTML = ''; input.focus();
    },
    call: ({ flat }) => callFlat(Number(flat)),
    allow: ({ id }) => guardRespond(id, 'inside'),
    deny: ({ id }) => guardRespond(id, 'denied'),
  });
  onLive('gate', async () => {
    const { data } = await sb.from('gate_log').select('*, flats(tower, number)').eq('status', 'waiting').order('created_at');
    const w = el.querySelector('#waiting');
    if (w && data) { w.innerHTML = waitingRows(data); el.querySelector('.count').textContent = data.length; loadPhotos(w); }
  });
}

const waitingRows = (list) => list.length ? list.map((e) => entryRow(e, html`<div class="mini-btns">
  <button class="btn ghost small" data-act="call" data-flat="${e.flat_id}" aria-label="Call flat">${icon('phone')}</button>
  <button class="btn ok small" data-act="allow" data-id="${e.id}" aria-label="Allow">${icon('check')}</button>
  <button class="btn danger small" data-act="deny" data-id="${e.id}" aria-label="Deny">${icon('x')}</button></div>
  <div class="sub">${ago(e.created_at)}</div>`)) : empty('check', 'Nobody waiting');

function search(text, out) {
  const t = normPlate(text);
  if (/^\d{6}$/.test(text.trim())) {
    out.innerHTML = html`<button class="btn primary big" data-act="pass">${icon('ticket')}Verify guest pass ${text.trim()}</button>`;
    return;
  }
  if (t.length < 2) { out.innerHTML = ''; return; }
  const banned = t.length >= 4 ? cache.blacklist.filter((b) => b.plate.includes(t)) : [];
  const hits = cache.vehicles.filter((v) => v.plate.includes(t)).sort((a, b) => (a.plate === t ? -1 : b.plate === t ? 1 : a.plate.endsWith(t) ? -1 : 0)).slice(0, 6);
  out.innerHTML = html`
    ${banned.map((b) => html`<div class="banner bad">${icon('alert')}<span><b>BLACKLISTED ${b.plate}</b><br>${b.reason || 'Do not allow entry'}</span></div>`)}
    ${hits.map((v) => html`<div class="row hit">
      <div class="grow">${plate(v.plate)}<div class="sub"><b>${flatLabel(v.flats)}</b> · ${[v.model, v.colour, v.slot && `slot ${v.slot}`].filter(Boolean).join(' · ')}</div></div>
      <div class="mini-btns"><button class="btn ok" data-act="move" data-dir="in" data-id="${v.id}">${icon('in')}IN</button><button class="btn ghost" data-act="move" data-dir="out" data-id="${v.id}">${icon('out')}OUT</button></div>
    </div>`)}
    ${!hits.some((v) => v.plate === t) ? html`<button class="btn ghost wide" data-act="unknown">${icon('plus')}Not a resident vehicle · log ${t} as visitor</button>` : ''}`;
}

const QUICK = { delivery: ['Swiggy', 'Zomato', 'Amazon', 'Flipkart', 'Blinkit', 'Zepto', 'BigBasket'], cab: ['Uber', 'Ola', 'Rapido'], service: ['Plumber', 'Electrician', 'Maid', 'Cook', 'Carpenter'] };

// ---------------------------------------------------------------- visitor parking

const slots = () => S.settings.visitor_slots || [];
async function freeSlots() {
  const taken = await q(sb.from('gate_log').select('parking').in('status', ['waiting', 'inside']).not('parking', 'is', null));
  const t = new Set(taken.map((r) => r.parking));
  return slots().filter((s) => !t.has(s));
}
const slotPicker = (free, cur = '') => html`<label class="field"><span>Visitor parking · ${free.length} of ${slots().length} free</span><select name="parking">
  <option value="">No parking needed</option>${[...new Set([cur, ...free].filter(Boolean))].map((s) => html`<option ${s === cur ? 'selected' : ''}>${s}</option>`)}</select></label>`;

async function parkSheet(e, done) {
  const free = await freeSlots();
  const p = sheet(html`<h2>Parking for ${e.name || 'visitor'}</h2><form class="stack">${plate(e.plate)}
    ${e.note === 'Parking requested' ? html`<div class="banner info">${icon('car')}<span><b>Resident asked for visitor parking</b></span></div>` : ''}
    ${free.length || e.parking ? '' : html`<div class="banner bad">${icon('alert')}<span><b>Visitor parking is full</b></span></div>`}
    ${slotPicker(free, e.parking)}<button class="btn primary big" type="submit">Save</button></form>`);
  onSubmit(p.querySelector('form'), async (v) => {
    await q(sb.from('gate_log').update({ parking: v.parking || null }).eq('id', e.id));
    p.close(); toast(v.parking ? `Park in ${v.parking}` : 'No parking', 'ok'); done?.();
  });
}

async function visitorForm(kind, plateNo) {
  const free = slots().length ? await freeSlots() : null;
  const [label] = KINDS[kind];
  const p = sheet(html`<h2>${label} entry</h2><form class="stack">
    <label class="field"><span>Flat</span><input name="flat" list="flat-list" required placeholder="e.g. A-101" autocapitalize="characters" autocomplete="off">
      <datalist id="flat-list">${S.flats.map((f) => html`<option value="${flatLabel(f)}">`)}</datalist></label>
    <label class="field"><span>${kind === 'guest' ? 'Visitor name' : kind === 'service' ? 'Name / service' : 'Company'}</span><input name="name" required></label>
    ${QUICK[kind] ? html`<div class="quick">${QUICK[kind].map((c) => html`<button type="button" class="chip-btn" data-act="pick" data-v="${c}">${c}</button>`)}</div>` : ''}
    <div class="grid2"><label class="field"><span>Mobile</span><input name="phone" type="tel" inputmode="tel"></label>
    <label class="field"><span>Vehicle no.</span><input name="plate" class="upper" value="${plateNo}" autocapitalize="characters"></label></div>
    ${free ? slotPicker(free) : ''}
    <label class="photo-pick"><input type="file" name="photo" accept="image/*" capture="environment">${icon('scan')}<span>Take visitor photo</span></label>
    <button class="btn primary big" type="submit">Ask resident for approval</button></form>`);
  const form = p.querySelector('form');
  on(p, { pick: ({ v }) => { form.name.value = v; } });
  form.photo.onchange = () => { p.querySelector('.photo-pick span').textContent = '✓ Photo added'; };
  onSubmit(form, async (v) => {
    const flat = S.flats.find((f) => flatLabel(f).toUpperCase() === v.flat.trim().toUpperCase());
    if (!flat) return toast('Pick a flat from the list', 'bad');
    const photo = await uploadPhoto(form.photo.files[0], 'gate', flat.id);
    const e = await q(sb.from('gate_log').insert({ kind, name: v.name.trim(), phone: v.phone || null, plate: v.plate || null, parking: v.parking || null, flat_id: flat.id, photo, gate: gateName(), status: 'waiting' }).select('id').single());
    notify('entry', e.id);
    p.close();
    toast(`Asked ${flatLabel(flat)} for approval`, 'ok');
  });
}

async function guardRespond(id, status) {
  const note = status === 'inside' ? 'allowed by guard' : 'denied by guard';
  await q(sb.from('gate_log').update({ status, in_at: status === 'inside' ? new Date().toISOString() : null, note }).eq('id', id));
}

async function callFlat(flatId) {
  const people = await q(sb.from('directory').select('name, phone').eq('flat_id', flatId));
  sheet(html`<h2>Call ${flatLabel(flatById(flatId))}</h2><div class="list">${people.filter((m) => m.phone).map((m) => html`<a class="row" href="tel:${m.phone}"><div class="avatar">${icon('phone')}</div><div class="grow"><div class="title">${m.name}</div><div class="sub">${m.phone}</div></div></a>`)}
    ${people.some((m) => m.phone) ? '' : empty('phone', 'No phone number on file')}</div>`);
}

// ---------------------------------------------------------------- inside now

export async function inside(el) {
  const list = await q(sb.from('gate_log').select('*, flats(tower, number)').eq('status', 'inside').order('in_at'));
  const limit = S.settings.overstay_minutes * 60000;
  const visitors = list.filter((e) => e.kind !== 'resident_vehicle');
  const cars = list.filter((e) => e.kind === 'resident_vehicle');
  const over = visitors.filter((e) => e.in_at && Date.now() - new Date(e.in_at) > limit);
  const parked = slots().length ? (await freeSlots()).length : null;
  el.innerHTML = html`
    <div class="stats"><div class="stat"><b>${visitors.length}</b><span>Visitors inside</span></div>
      <div class="stat ${over.length ? 'bad' : ''}"><b>${over.length}</b><span>Overstaying</span></div>
      <div class="stat"><b>${cars.length}</b><span>Resident vehicles</span></div>
      ${parked === null ? '' : html`<div class="stat ${parked ? '' : 'bad'}"><b>${parked}/${slots().length}</b><span>Visitor parking free</span></div>`}</div>
    <h3 class="section">Visitors</h3>
    <div class="card list">${visitors.length ? visitors.map((e) => {
      const late = over.includes(e);
      return html`<div class="${late ? 'late' : ''}">${entryRow(e, html`${late ? chip(`Over ${ago(e.in_at)}`, 'bad') : html`<div class="sub">${ago(e.in_at)}</div>`}${parked === null ? '' : html`<button class="btn ghost small" data-act="park" data-id="${e.id}">${e.parking ? `P ${e.parking}` : 'Park'}</button>`}<button class="btn ghost small" data-act="exit" data-id="${e.id}">${icon('out')}Exit</button>`)}</div>`;
    }) : empty('users', 'No visitors inside')}</div>
    <h3 class="section">Resident vehicles inside</h3>
    <div class="card list">${cars.length ? cars.map((e) => html`<div class="row"><div class="grow">${plate(e.plate)}<div class="sub">${flatLabel(e.flats)} · in since ${fmtDT(e.in_at)}</div></div>
      <button class="btn ghost small" data-act="vout" data-id="${e.vehicle_id}">${icon('out')}Out</button></div>`) : empty('car', 'None recorded')}</div>`;
  on(el, {
    exit: async ({ id }) => { await q(sb.from('gate_log').update({ status: 'out', out_at: new Date().toISOString() }).eq('id', id)); inside(el).then(() => loadPhotos(el)); },
    park: ({ id }) => parkSheet(visitors.find((e) => e.id === Number(id)), () => inside(el).then(() => loadPhotos(el))),
    vout: async ({ id }) => { const e = cars.find((c) => c.vehicle_id === Number(id)); await move({ id: Number(id), plate: e.plate, flats: e.flats }, 'out'); inside(el); },
  });
}

// ---------------------------------------------------------------- log

export async function log(el) {
  el.innerHTML = html`<div class="page-head"><h2>Gate log</h2><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="card filters"><input id="lq" type="search" placeholder="Search plate or name"><input id="ld" type="date" value="${new Date().toLocaleDateString('en-CA')}"></div>
    <div class="card list" id="rows"></div>`;
  const rows = el.querySelector('#rows');
  let data = [];
  const run = async () => {
    const term = el.querySelector('#lq').value.replace(/[^\w ]/g, '').trim();
    const day = el.querySelector('#ld').value;
    let qr = sb.from('gate_log').select('*, flats(tower, number)').order('created_at', { ascending: false }).limit(300);
    if (term) {
      const pl = normPlate(term);
      qr = qr.or(`name.ilike.%${term}%${pl ? `,plate.ilike.%${pl}%` : ''}`);
    } else if (day) {
      const from = new Date(day + 'T00:00');
      qr = qr.gte('created_at', from.toISOString()).lt('created_at', new Date(from.getTime() + 864e5).toISOString());
    }
    data = await q(qr);
    rows.innerHTML = data.length ? html`${data.map((e) => entryRow(e))}` : html`${empty('list', 'No entries')}`;
    loadPhotos(rows);
  };
  let t;
  el.querySelector('#lq').oninput = () => { clearTimeout(t); t = setTimeout(run, 300); };
  el.querySelector('#ld').onchange = run;
  on(el, {
    csv: () => downloadCsv(`gate-log-${el.querySelector('#ld').value || 'search'}.csv`, [
      ['Type', 'Name', 'Plate', 'Flat', 'Status', 'In', 'Out', 'Gate', 'Note'],
      ...data.map((e) => [KINDS[e.kind]?.[0], e.name, e.plate, flatLabel(e.flats), e.status, fmtDT(e.in_at), fmtDT(e.out_at), e.gate, e.note]),
    ]),
  });
  await run();
}

