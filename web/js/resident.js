// Resident screens: home, guest passes, vehicles, bills.
import { sb, S, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, onLive, entryRow, plate, flatLabel, money, fmtDate, fmtDT, chip, empty, qrSvg, notify, loadPhotos, normPlate } from './core.js';

const myFlat = () => S.me.flat_id;
const flatName = () => S.me.flats ? flatLabel(S.me.flats) : '';

// ---------------------------------------------------------------- home

export async function home(el) {
  await renderHome(el);
  onLive('gate', (p) => { if (p.new?.flat_id === myFlat()) renderHome(el).then(() => loadPhotos(el)); });
}

async function renderHome(el) {
  const f = myFlat();
  const none = Promise.resolve([]);
  const [waiting, recent, notices, dues] = await Promise.all([
    f ? q(sb.from('gate_log').select('*').eq('flat_id', f).eq('status', 'waiting').order('created_at')) : none,
    f ? q(sb.from('gate_log').select('*').eq('flat_id', f).neq('status', 'waiting').order('created_at', { ascending: false }).limit(8)) : none,
    q(sb.from('notices').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(1)),
    f ? q(sb.from('bills').select('*').eq('flat_id', f).eq('status', 'unpaid')) : none,
  ]);
  const due = dues.reduce((t, b) => t + Number(b.amount), 0);
  const askPush = 'Notification' in window && Notification.permission === 'default';

  el.innerHTML = html`
    ${askPush ? html`<button class="banner info" data-act="push">${icon('bell')}<span><b>Turn on notifications</b><br>Get alerted when a visitor is at the gate</span></button>` : ''}
    ${waiting.map((e) => html`<div class="card waiting">
      <div class="card-head"><span class="pulse-dot"></span><b>At the gate now</b></div>
      ${entryRow(e)}
      <div class="row-btns"><button class="btn danger" data-act="deny" data-id="${e.id}">${icon('x')}Deny</button><button class="btn ok" data-act="allow" data-id="${e.id}">${icon('check')}Allow</button></div>
    </div>`)}
    <div class="tiles">
      <a class="tile" href="#/passes">${icon('ticket')}<span>Invite guest</span></a>
      <a class="tile" href="#/vehicles">${icon('car')}<span>My vehicles</span></a>
      <a class="tile" href="#/complaints">${icon('wrench')}<span>Raise issue</span></a>
      <button class="tile sos" data-act="sos">${icon('alert')}<span>SOS</span></button>
    </div>
    ${due ? html`<a class="banner warn" href="#/bills">${icon('rupee')}<span><b>${money(due)} maintenance due</b><br>Tap to pay by UPI</span>${icon('chevron')}</a>` : ''}
    ${notices[0] ? html`<a class="card notice" href="#/notices"><div class="card-head">${icon('megaphone')}<b>${notices[0].title}</b></div><p class="clamp">${notices[0].body}</p><div class="sub">${fmtDate(notices[0].created_at)}</div></a>` : ''}
    <h3 class="section">Recent gate activity</h3>
    <div class="card list">${recent.length ? recent.map((e) => entryRow(e)) : empty('shield', 'No visitors yet')}</div>`;

  on(el, {
    allow: async ({ id }) => { await q(sb.rpc('respond_entry', { entry_id: Number(id), allow: true })); toast('Visitor allowed', 'ok'); },
    deny: async ({ id }) => { await q(sb.rpc('respond_entry', { entry_id: Number(id), allow: false })); toast('Visitor denied'); },
    sos: sos,
    push: async () => { const { enablePush } = await import('./community.js'); await enablePush(); renderHome(el); },
  });
}

async function sos() {
  const yes = await confirmSheet('Send SOS?', 'All guards and committee members will be alerted immediately with your name and flat.', 'Send SOS now', 'danger');
  if (!yes) return;
  const s = await q(sb.from('sos').insert({ flat_id: myFlat() }).select('id').single());
  notify('sos', s.id);
  navigator.vibrate?.(300);
  toast('SOS sent. Guards have been alerted.', 'bad');
}

// ---------------------------------------------------------------- guest passes

export async function passes(el) {
  if (!myFlat()) { el.innerHTML = html`${empty('ticket', 'Guest passes are for residents with a flat.')}`; return; }
  const list = await q(sb.from('passes').select('*').eq('flat_id', myFlat()).gt('valid_to', new Date().toISOString()).order('created_at', { ascending: false }));
  el.innerHTML = html`
    <div class="page-head"><h2>Guest passes</h2><button class="btn primary" data-act="new">${icon('plus')}New pass</button></div>
    <p class="muted small">Your guest shows the code at the gate and walks in. No calls, no waiting.</p>
    <div class="card list">${list.length ? list.map((p) => html`<div class="row" data-act="show" data-id="${p.id}">
      <div class="avatar">${icon('ticket')}</div>
      <div class="grow"><div class="title">${p.guest_name}</div>
        <div class="sub">${plate(p.plate)} Valid till ${fmtDT(p.valid_to)}${p.needs_parking ? ' · Parking requested' : ''}</div></div>
      <div class="end"><span class="code-sm">${p.code}</span>${p.used_at && !p.multi_use ? chip('Used', '') : chip(p.multi_use ? 'Multi-use' : 'Active', 'ok')}</div>
    </div>`) : empty('ticket', 'No active passes. Create one before your guest arrives.')}</div>`;
  on(el, {
    new: () => newPass(() => passes(el)),
    show: ({ id }) => showPass(list.find((p) => p.id === Number(id)), () => passes(el)),
  });
}

function newPass(done) {
  const p = sheet(html`<h2>Invite a guest</h2><form class="stack">
    <label class="field"><span>Guest name</span><input name="guest_name" required></label>
    <label class="field"><span>Guest mobile (optional)</span><input name="guest_phone" type="tel" inputmode="tel"></label>
    <label class="field"><span>Vehicle number (optional)</span><input name="plate" class="upper" placeholder="KA 01 AB 1234" autocapitalize="characters"></label>
    <label class="field"><span>Valid for</span><select name="valid">
      <option value="today">Today</option><option value="1">24 hours</option><option value="7">7 days</option><option value="30">30 days</option></select></label>
    <label class="check"><input type="checkbox" name="needs_parking"> Guest needs visitor parking</label>
    <label class="check"><input type="checkbox" name="multi_use"> Can be used many times (e.g. a relative staying over)</label>
    <button class="btn primary big" type="submit">Create pass</button></form>`);
  onSubmit(p.querySelector('form'), async (v) => {
    const to = new Date();
    if (v.valid === 'today') to.setHours(23, 59, 59, 0); else to.setDate(to.getDate() + Number(v.valid));
    const row = await q(sb.from('passes').insert({
      flat_id: myFlat(), created_by: S.me.id, guest_name: v.guest_name.trim(), guest_phone: v.guest_phone || null,
      plate: normPlate(v.plate) || null, valid_to: to.toISOString(), multi_use: !!v.multi_use, needs_parking: !!v.needs_parking,
    }).select().single());
    p.close();
    showPass(row, done);
    done();
  });
}

function showPass(p, done) {
  const msg = `You're invited to ${S.settings.society_name}, flat ${flatName()}.\nShow this code at the gate: ${p.code}\nValid till ${fmtDT(p.valid_to)}.`;
  const s = sheet(html`<div class="center">
    <h2>${p.guest_name}</h2>
    <div class="qr">${qrSvg(p.code, 8)}</div>
    <div class="code-lg">${p.code.slice(0, 3)} ${p.code.slice(3)}</div>
    <p class="muted small">Valid till ${fmtDT(p.valid_to)}${p.multi_use ? ' · multi-use' : ''}${p.needs_parking ? ' · parking requested' : ''}</p>
    <div class="row-btns">
      <a class="btn ok" target="_blank" rel="noopener" href="https://wa.me/${(p.guest_phone || '').replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}?text=${encodeURIComponent(msg)}">${icon('share')}WhatsApp</a>
      ${navigator.share ? html`<button class="btn ghost" data-act="share">${icon('share')}Share</button>` : ''}
    </div>
    <button class="btn danger-ghost" data-act="del">${icon('trash')}Cancel this pass</button></div>`);
  on(s, {
    share: () => navigator.share({ text: msg }).catch(() => {}),
    del: async () => { await q(sb.from('passes').delete().eq('id', p.id)); s.close(); toast('Pass cancelled'); done(); },
  });
}

// ---------------------------------------------------------------- vehicles

export async function vehicles(el) {
  if (!myFlat()) { el.innerHTML = html`${empty('car', 'Vehicles are registered to a flat.')}`; return; }
  const [list, inside] = await Promise.all([
    q(sb.from('vehicles').select('*').eq('flat_id', myFlat()).order('created_at')),
    q(sb.from('gate_log').select('vehicle_id').eq('flat_id', myFlat()).eq('kind', 'resident_vehicle').eq('status', 'inside')),
  ]);
  const isIn = new Set(inside.map((r) => r.vehicle_id));
  el.innerHTML = html`
    <div class="page-head"><h2>My vehicles</h2><button class="btn primary" data-act="add">${icon('plus')}Add</button></div>
    <p class="muted small">Approved vehicles get a QR sticker. The guard scans it and you're in. Limit: ${S.settings.max_vehicles_per_flat} per flat.</p>
    <div class="vgrid">${list.length ? list.map((v) => html`<div class="card vehicle">
      <div class="vtop">${plate(v.plate)}${v.status === 'approved' ? chip(isIn.has(v.id) ? 'Inside' : 'Outside', isIn.has(v.id) ? 'ok' : '') : chip('Awaiting approval', 'warn')}</div>
      <div class="sub">${[v.kind, v.model, v.colour, v.slot && `Slot ${v.slot}`].filter(Boolean).join(' · ')}</div>
      <div class="row-btns">
        ${v.status === 'approved' ? html`<button class="btn ghost small" data-act="sticker" data-id="${v.id}">${icon('print')}QR sticker</button>` : ''}
        <button class="btn danger-ghost small" data-act="del" data-id="${v.id}">${icon('trash')}Remove</button>
      </div></div>`) : empty('car', 'No vehicles yet. Add your car or bike.')}</div>`;
  on(el, {
    add: () => addVehicle(() => vehicles(el)),
    sticker: ({ id }) => sticker(list.find((v) => v.id === Number(id))),
    del: async ({ id }) => {
      if (!await confirmSheet('Remove vehicle?', 'The guard will no longer recognise it.', 'Remove', 'danger')) return;
      await q(sb.from('vehicles').delete().eq('id', id)); vehicles(el);
    },
  });
}

function addVehicle(done) {
  const p = sheet(html`<h2>Add a vehicle</h2><form class="stack">
    <label class="field"><span>Number plate</span><input name="plate" required class="upper plate-input" placeholder="MH 12 AB 1234" autocapitalize="characters" minlength="4"></label>
    <div class="seg"><label><input type="radio" name="kind" value="car" checked><span>Car</span></label><label><input type="radio" name="kind" value="bike"><span>Bike</span></label><label><input type="radio" name="kind" value="other"><span>Other</span></label></div>
    <div class="grid2"><label class="field"><span>Model</span><input name="model" placeholder="Honda City"></label>
    <label class="field"><span>Colour</span><input name="colour" placeholder="White"></label></div>
    <label class="field"><span>Parking slot</span><input name="slot" placeholder="B1-24"></label>
    <button class="btn primary big" type="submit">Submit for approval</button></form>`);
  onSubmit(p.querySelector('form'), async (v) => {
    const pl = normPlate(v.plate);
    if (!/^[A-Z0-9]{4,12}$/.test(pl)) return toast('Enter a valid number plate', 'bad');
    await q(sb.from('vehicles').insert({ flat_id: myFlat(), plate: pl, kind: v.kind, model: v.model || null, colour: v.colour || null, slot: v.slot || null }));
    p.close(); toast('Sent to committee for approval', 'ok'); done();
  });
}

function sticker(v) {
  const s = sheet(html`<div class="sticker" id="sticker">
    <div class="st-society">${S.settings.society_name}</div>
    <div class="qr">${qrSvg(v.plate, 8)}</div>
    ${plate(v.plate)}
    <div class="st-flat">${flatName()} · ${v.kind === 'bike' ? 'Two-wheeler' : 'Resident vehicle'}</div>
  </div><button class="btn primary big" data-act="print">${icon('print')}Print sticker</button>`);
  on(s, { print: () => { document.body.classList.add('printing'); print(); document.body.classList.remove('printing'); } });
}

// ---------------------------------------------------------------- bills

export async function bills(el) {
  if (!myFlat()) { el.innerHTML = html`${empty('rupee', 'Bills are raised per flat.')}`; return; }
  const list = await q(sb.from('bills').select('*').eq('flat_id', myFlat()).order('period', { ascending: false }));
  const today = new Date().toISOString().slice(0, 10);
  const due = list.filter((b) => b.status === 'unpaid').reduce((t, b) => t + Number(b.amount), 0);
  el.innerHTML = html`
    <div class="card hero"><div class="sub">Outstanding</div><div class="big-num">${money(due)}</div><div class="sub">${flatName()}</div></div>
    <h3 class="section">Maintenance bills</h3>
    <div class="card list">${list.length ? list.map((b) => {
      const overdue = b.status === 'unpaid' && b.due_date < today;
      const st = b.status === 'paid' ? chip('Paid', 'ok') : b.status === 'submitted' ? chip('Confirming', 'warn') : chip(overdue ? 'Overdue' : 'Due', overdue ? 'bad' : 'warn');
      return html`<div class="row">
        <div class="avatar">${icon('rupee')}</div>
        <div class="grow"><div class="title">${monthName(b.period)}</div>
          <div class="sub">Due ${fmtDate(b.due_date)}${b.utr ? ` · UTR ${b.utr}` : ''}${b.paid_at ? ` · paid ${fmtDate(b.paid_at)}` : ''}</div></div>
        <div class="end"><b>${money(b.amount)}</b>${st}
          ${b.status !== 'paid' ? html`<button class="btn primary small" data-act="pay" data-id="${b.id}">${b.status === 'submitted' ? 'Edit UTR' : 'Pay'}</button>` : ''}</div></div>`;
    }) : empty('rupee', 'No bills yet')}</div>`;
  on(el, { pay: ({ id }) => pay(list.find((b) => b.id === Number(id)), () => bills(el)) });
}

export const monthName = (p) => new Date(p + '-01T00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

function pay(b, done) {
  const st = S.settings;
  const link = st.upi_id && `upi://pay?${new URLSearchParams({ pa: st.upi_id, pn: st.upi_name || st.society_name, am: Number(b.amount).toFixed(2), cu: 'INR', tn: `Maintenance ${flatName()} ${b.period}` })}`;
  const p = sheet(html`<h2>Pay ${money(b.amount)}</h2><p class="muted">${monthName(b.period)} maintenance · ${flatName()}</p>
    ${link ? html`<a class="btn primary big" href="${link}">${icon('rupee')}Pay with any UPI app</a>
      <details class="qr-pay"><summary>Paying from another phone? Show QR</summary><div class="qr">${qrSvg(link, 5)}</div><p class="small muted center">UPI ID: ${st.upi_id}</p></details>`
    : html`<div class="banner warn">${icon('alert')}<span>The treasurer hasn't added the society UPI ID yet.</span></div>`}
    <form class="stack">
      <label class="field"><span>After paying, enter the UPI reference (UTR / transaction ID)</span><input name="utr" required minlength="6" inputmode="numeric" value="${b.utr || ''}" placeholder="12-digit number"></label>
      <button class="btn ok big" type="submit">I've paid · send for confirmation</button></form>`);
  onSubmit(p.querySelector('form'), async ({ utr }) => {
    await q(sb.rpc('submit_payment', { p_bill: b.id, p_utr: utr }));
    p.close(); toast('Sent. The treasurer will confirm it.', 'ok'); done();
  });
}

