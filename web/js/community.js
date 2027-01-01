// Shared screens: More menu, notices, complaints, directory, profile, push setup.
import { sb, S, cfg, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, flatLabel, fmtDate, fmtDT, chip, empty, notify, uploadPhoto, isStaff, isGuard, isWorker, roleLabel, DEPTS, TEAMS, avatar, loadPhotos, all } from './core.js';

export function more(el) {
  const items = [
    ['notices', 'megaphone', 'Notices', 'Announcements from the committee'],
    ...(!['guard', 'staff'].includes(S.me.role) ? [['complaints', 'wrench', 'Complaints', 'Raise and track issues']] : []),
    ['sports', 'ticket', 'Sports 2027', ['admin', 'committee'].includes(S.me.role) ? 'Entries, counts and the enrolment link' : 'Enrol for the New Year games'],
    ['solar', 'sun', 'Rooftop solar', ['admin', 'committee'].includes(S.me.role) ? 'Owners opting in, NOC status and roof load' : 'Opt in and give your NOC status'],
    ['directory', 'users', 'Directory', 'Find neighbours and staff'],
    ...(['admin', 'committee', 'guard', 'staff'].includes(S.me.role) ? [['attendance', 'clock', 'Staff attendance', 'Check in, on duty now, timesheets']] : []),
    ...(['admin', 'committee'].includes(S.me.role) ? [['kyr', 'list', 'Residents register (KYR)', 'Every flat: occupant, owner, contacts, KYR status']]
      : S.me.flat_id ? [['kyr', 'list', 'My KYR form', 'Know Your Resident details for the office']] : []),
    ['profile', 'user', 'Profile & settings', 'Notifications, privacy, sign out'],
    ...(['admin', 'committee', 'treasurer'].includes(S.me.role) ? [['invoices', 'rupee', 'Invoices & cheques', 'Approve vendor bills, record signed cheques']] : []),
    ...(['admin', 'committee', 'treasurer'].includes(S.me.role) ? [['ledger', 'list', 'Accounts ledger', 'Money in and out, bank balance, yearly report'], ['contracts', 'clock', 'AMC & contracts', 'Expiry and service reminders']] : []),
    ...(['admin', 'committee', 'treasurer'].includes(S.me.role) ? [['admin', 'cog', 'Admin panel', 'Members, flats, vehicles, bills, settings']] : []),
  ];
  el.innerHTML = html`<h2>More</h2><div class="card list">${items.map(([r, ic, t, s]) => html`<a class="row" href="#/${r}">
    <div class="avatar">${icon(ic)}</div><div class="grow"><div class="title">${t}</div><div class="sub">${s}</div></div>${icon('chevron')}</a>`)}</div>`;
}

// ---------------------------------------------------------------- notices

export async function notices(el) {
  const list = await q(sb.from('notices').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(100));
  el.innerHTML = html`<div class="page-head"><h2>Notices</h2>${isStaff() ? html`<button class="btn primary" data-act="new">${icon('plus')}Post</button>` : ''}</div>
    ${list.length ? list.map((n) => html`<article class="card notice">
      <div class="card-head">${n.pinned ? chip('Pinned', 'brand') : ''}<b>${n.title}</b></div>
      <p class="pre">${n.body}</p><div class="sub">${fmtDT(n.created_at)}</div>
      ${isStaff() ? html`<div class="row-btns"><button class="btn ghost small" data-act="pin" data-id="${n.id}">${n.pinned ? 'Unpin' : 'Pin'}</button><button class="btn danger-ghost small" data-act="del" data-id="${n.id}">Delete</button></div>` : ''}
    </article>`) : html`<div class="card">${empty('megaphone', 'No notices yet')}</div>`}`;
  on(el, {
    new: () => {
      const p = sheet(html`<h2>New notice</h2><form class="stack">
        <label class="field"><span>Title</span><input name="title" required maxlength="120"></label>
        <label class="field"><span>Message</span><textarea name="body" rows="6" required></textarea></label>
        <label class="check"><input type="checkbox" name="pinned"> Pin to top</label>
        <button class="btn primary big" type="submit">Post &amp; notify everyone</button></form>`);
      onSubmit(p.querySelector('form'), async (v) => {
        const n = await q(sb.from('notices').insert({ title: v.title.trim(), body: v.body.trim(), pinned: !!v.pinned }).select('id').single());
        notify('notice', n.id);
        p.close(); toast('Notice posted', 'ok'); notices(el);
      });
    },
    pin: async ({ id }) => { const n = list.find((x) => x.id === Number(id)); await q(sb.from('notices').update({ pinned: !n.pinned }).eq('id', id)); notices(el); },
    del: async ({ id }) => { if (await confirmSheet('Delete notice?', 'This cannot be undone.', 'Delete', 'danger')) { await q(sb.from('notices').delete().eq('id', id)); notices(el); } },
  });
}

// ---------------------------------------------------------------- complaints

const CATS = ['Plumbing', 'Electrical', 'Lift', 'Security', 'Cleaning', 'Parking', 'Water supply', 'Noise', 'Other'];
const CST = { open: ['Open', 'warn'], in_progress: ['In progress', 'brand'], resolved: ['Resolved', 'ok'] };

export async function complaints(el, filter = 'active') {
  let qr = sb.from('complaints').select('*, flats(tower, number), members!complaints_created_by_fkey(name)').order('created_at', { ascending: false }).limit(200);
  if (filter === 'active') qr = qr.neq('status', 'resolved');
  const list = await q(qr);
  const canManage = isStaff() || isWorker();
  el.innerHTML = html`<div class="page-head"><h2>${isWorker() ? `${DEPTS[S.me.department] || 'My'} work` : 'Complaints'}</h2><button class="btn primary" data-act="new">${icon('plus')}New</button></div>
    <div class="pills"><a href="#/complaints/active" class="${filter === 'active' ? 'on' : ''}">Active</a><a href="#/complaints/all" class="${filter === 'all' ? 'on' : ''}">All</a></div>
    <div class="card list">${list.length ? list.map((c) => html`<div class="row" ${canManage ? html`data-act="manage" data-id="${c.id}"` : ''}>
      ${c.photo ? html`<img class="avatar" data-photo="${c.photo}" alt="">` : html`<div class="avatar">${icon('wrench')}</div>`}
      <div class="grow"><div class="title">${c.category} ${canManage && c.flats ? html`<span class="muted">· ${flatLabel(c.flats)}</span>` : ''}</div>
        <div class="sub clamp">${c.description}</div>
        <div class="sub">#${c.id} · ${fmtDate(c.created_at)}${c.members ? ` · ${c.members.name}` : ''}${c.staff_note ? ` · Note: ${c.staff_note}` : ''}</div></div>
      <div class="end">${chip(...CST[c.status])}</div></div>`) : empty('check', 'No complaints. All good!')}</div>`;
  on(el, {
    new: () => {
      const p = sheet(html`<h2>Raise a complaint</h2><form class="stack">
        <label class="field"><span>Category</span><select name="category">${CATS.map((c) => html`<option>${c}</option>`)}</select></label>
        <label class="field"><span>What's the problem?</span><textarea name="description" rows="4" required></textarea></label>
        <label class="photo-pick"><input type="file" name="photo" accept="image/*">${icon('scan')}<span>Add a photo (optional)</span></label>
        <button class="btn primary big" type="submit">Submit</button></form>`);
      const form = p.querySelector('form');
      form.photo.onchange = () => { p.querySelector('.photo-pick span').textContent = '✓ Photo added'; };
      onSubmit(form, async (v) => {
        const photo = await uploadPhoto(form.photo.files[0], 'complaints', S.me.flat_id);
        await q(sb.from('complaints').insert({ category: v.category, description: v.description.trim(), photo, flat_id: S.me.flat_id, created_by: S.me.id }));
        p.close(); toast('Complaint registered', 'ok'); complaints(el, filter);
      });
    },
    manage: ({ id }) => {
      const c = list.find((x) => x.id === Number(id));
      const p = sheet(html`<h2>#${c.id} · ${c.category}</h2><p class="pre">${c.description}</p>
        ${c.photo ? html`<img class="photo-lg" data-photo="${c.photo}" alt="">` : ''}
        <form class="stack"><div class="seg">${Object.entries(CST).map(([k, [t]]) => html`<label><input type="radio" name="status" value="${k}" ${c.status === k ? 'checked' : ''}><span>${t}</span></label>`)}</div>
        <label class="field"><span>Note to resident</span><input name="staff_note" value="${c.staff_note || ''}"></label>
        <button class="btn primary big" type="submit">Update</button></form>`);
      import('./core.js').then((m) => m.loadPhotos(p));
      onSubmit(p.querySelector('form'), async (v) => {
        await q(sb.from('complaints').update({ status: v.status, staff_note: v.staff_note || null }).eq('id', c.id));
        p.close(); complaints(el, filter);
      });
    },
  });
}

// ---------------------------------------------------------------- directory

const DIR_TABS = { residents: 'Residents', ec: 'EC Members', ...TEAMS };

export async function directory(el, tab = 'residents') {
  const [people, staff] = await Promise.all([
    all(() => sb.from('directory').select('*').order('tower', { nullsFirst: true }).order('number').order('id')),
    q(sb.from('team_directory').select('*').order('name')),
  ]);
  const groups = {
    residents: people.filter((m) => m.flat_id),
    ec: people.filter((m) => ['admin', 'committee'].includes(m.role)),
    ...Object.fromEntries(Object.keys(TEAMS).map((t) => [t, staff.filter((w) => w.team === t)])),
  };
  const tabs = Object.keys(DIR_TABS).filter((t) => t === 'residents' || groups[t].length);
  if (!tabs.includes(tab)) tab = 'residents';
  el.innerHTML = html`<h2>Directory</h2>
    <div class="pills scroll">${tabs.map((t) => html`<a href="#/directory/${t}" class="${t === tab ? 'on' : ''}">${DIR_TABS[t]} <span class="count">${groups[t].length}</span></a>`)}</div>
    <div class="card filters"><input id="dq" type="search" placeholder="${tab === 'residents' ? 'Search name or flat (A-101)' : 'Search name'}"></div><div class="card list" id="drows"></div>`;
  const rows = el.querySelector('#drows');
  const draw = () => {
    const t = el.querySelector('#dq').value.trim().toLowerCase();
    const list = groups[tab].filter((m) => !t || m.name.toLowerCase().includes(t) || `${m.tower}-${m.number}`.toLowerCase().includes(t)).slice(0, 150);
    rows.innerHTML = list.length ? html`${list.map((m) => html`<div class="row">
      ${avatar(m)}
      <div class="grow"><div class="title">${m.name}</div><div class="sub">${m.team ? TEAMS[m.team] : html`${m.tower ? `${m.tower}-${m.number}` : ''} ${m.tower ? (m.is_owner ? '· Owner' : '· Tenant') : ''} ${m.role !== 'resident' ? chip(roleLabel(m), 'brand') : ''}`}</div></div>
      ${m.phone ? html`<a class="btn ghost icon-btn" href="tel:${m.phone}" aria-label="Call ${m.name}">${icon('phone')}</a>` : ''}</div>`)}` : html`${empty('users', 'No one found')}`;
    loadPhotos(rows);
  };
  el.querySelector('#dq').oninput = draw;
  draw();
}

// ---------------------------------------------------------------- profile

export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast('This browser does not support notifications. On iPhone, add the app to the Home Screen first.', 'bad');
  if (!cfg.VAPID_PUBLIC_KEY) return toast('Notifications are not set up yet (VAPID key missing)', 'bad');
  if (await Notification.requestPermission() !== 'granted') return toast('Notifications blocked. Enable them in browser settings.', 'bad');
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(cfg.VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await q(sb.from('push_subs').upsert({ endpoint: sub.endpoint, member_id: S.me.id, sub: sub.toJSON() }));
  toast('Notifications on', 'ok');
}

export function profile(el) {
  const m = S.me;
  el.innerHTML = html`<h2>Profile</h2>
    <form class="card stack" id="pf">
      <label class="profile-photo">${m.photo ? html`<img data-photo="${m.photo}" alt="Your photo">` : html`<div class="avatar letter">${m.name.slice(0, 1).toUpperCase()}</div>`}
        <input type="file" name="photo" accept="image/*" capture="user"><span class="btn ghost small">${m.photo ? 'Change photo' : 'Add your photo'}</span></label>
      <label class="field"><span>Name</span><input name="name" value="${m.name}" required></label>
      <label class="field"><span>Mobile</span><input name="phone" type="tel" value="${m.phone || ''}"></label>
      <label class="check"><input type="checkbox" name="show_phone" ${m.show_phone ? 'checked' : ''}> Show my number to neighbours in the directory</label>
      <div class="sub">${m.email || ''} · ${m.flats ? flatLabel(m.flats) : 'No flat'} · ${roleLabel(m)}</div>
      <button class="btn primary" type="submit">Save</button>
    </form>
    ${isGuard() ? html`<div class="card stack"><label class="field"><span>This phone is at</span><input id="gate-name" value="${localStorage.getItem('gate') || 'Main Gate'}"></label></div>` : ''}
    <div class="card list">
      <button class="row" data-act="push"><div class="avatar">${icon('bell')}</div><div class="grow"><div class="title">Notifications</div><div class="sub">${'Notification' in window ? Notification.permission === 'granted' ? 'On for this device' : 'Tap to turn on' : 'Not supported in this browser'}</div></div></button>
      <div class="row"><div class="avatar">${icon('home')}</div><div class="grow"><div class="title">Install the app</div><div class="sub">Android: browser menu → "Install app". iPhone: Share → "Add to Home Screen".</div></div></div>
      <button class="row danger-text" data-act="out"><div class="avatar">${icon('out')}</div><div class="grow"><div class="title">Sign out</div></div></button>
    </div>`;
  const pf = el.querySelector('#pf');
  pf.photo.onchange = async () => {
    // shortcut: the old photo file stays in storage (~20 KB each); clean up if storage ever runs short
    const photo = await uploadPhoto(pf.photo.files[0], 'avatars', m.flat_id);
    S.me = await q(sb.from('members').update({ photo }).eq('id', m.id).select('*, flats(tower, number)').single());
    toast('Photo saved', 'ok'); profile(el); loadPhotos(el);
    const top = document.querySelector('.me-btn');
    if (top) { top.innerHTML = html`<img data-photo="${photo}" alt="">`; loadPhotos(top.parentNode); }
  };
  onSubmit(pf, async (v) => {
    const row = await q(sb.from('members').update({ name: v.name.trim(), phone: v.phone.trim() || null, show_phone: !!v.show_phone }).eq('id', m.id).select('*, flats(tower, number)').single());
    S.me = row; toast('Saved', 'ok');
  });
  el.querySelector('#gate-name')?.addEventListener('change', (e) => localStorage.setItem('gate', e.target.value.trim() || 'Main Gate'));
  on(el, {
    push: async () => { await enablePush(); profile(el); },
    out: async () => { await sb.auth.signOut(); location.replace(location.pathname); },
  });
}
