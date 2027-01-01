// Shared state and small UI helpers used by every screen.
import qrcode from '../vendor/qrcode.mjs';

const cfg = window.APP_CONFIG || {};
export const configured = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes('YOUR-'));
export const sb = configured ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
export { cfg };

// app state: signed-in user, their member row, society settings, live caches
export const S = { user: null, me: null, settings: {}, flats: [] };
export const isStaff = () => ['admin', 'committee'].includes(S.me?.role);
export const isGuard = () => ['guard', 'admin', 'committee'].includes(S.me?.role);
export const isWorker = () => S.me?.role === 'staff';

export const ROLE_LABEL = { admin: 'Admin', committee: 'EC Member', treasurer: 'Treasurer', guard: 'Security', resident: 'Resident', staff: 'Staff' };
export const DEPTS = { housekeeping: 'Housekeeping', stp: 'STP', mst: 'MST' };
export const TEAMS = { security: 'Security', housekeeping: 'Housekeeping', stp: 'STP', mst: 'MST', other: 'Other staff' };
export const roleLabel = (m) => m.role === 'staff' ? (DEPTS[m.department] || 'Staff') : m.is_super ? 'Super Admin' : ROLE_LABEL[m.role] || m.role;

// ---------- templating: html`` escapes every value unless wrapped in raw()
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => v == null || v === false ? '' : Array.isArray(v) ? v.map(fmt).join('') : v instanceof Raw ? v.s : esc(v);
export const html = (strings, ...vals) => raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? fmt(vals[i]) : ''), ''));

// ---------- icons (stroke SVG)
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  ticket: '<path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>',
  car: '<path d="M3 13l2-5a2 2 0 0 1 2-1h10a2 2 0 0 1 2 1l2 5v4a1 1 0 0 1-1 1h-1M5 18H4a1 1 0 0 1-1-1v-4h18"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/><path d="M9 18h6"/>',
  rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8V21h3.2l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.5 2.5-2.8-.7-.7-2.8z"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  alert: '<path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  in: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  print: '<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
};
export const icon = (n, cls = '') => raw(`<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`);

// ---------- feedback
export function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.classList.add('gone'), 3200);
  setTimeout(() => t.remove(), 3600);
}

// Bottom sheet dialog. Returns the panel element; panel.close() removes it.
export function sheet(content, { onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="sheet-x" aria-label="Close">${icon('x')}</button><div class="sheet-body">${content}</div></div>`;
  const panel = back.firstElementChild;
  panel.close = () => { back.remove(); onClose?.(); };
  back.addEventListener('click', (e) => { if (e.target === back || e.target.closest('.sheet-x')) panel.close(); });
  document.body.append(back);
  panel.querySelector('input:not([type=hidden]),select,textarea')?.focus({ preventScroll: true });
  return panel;
}

export const confirmSheet = (title, text, okLabel = 'Confirm', kind = 'primary') => new Promise((done) => {
  let ok = false;
  const p = sheet(html`<h2>${title}</h2><p class="muted">${text}</p><div class="row-btns"><button class="btn ghost" data-no>Cancel</button><button class="btn ${kind}" data-yes>${okLabel}</button></div>`,
    { onClose: () => done(ok) });
  p.querySelector('[data-no]').onclick = () => p.close();
  p.querySelector('[data-yes]').onclick = () => { ok = true; p.close(); };
});

// Delegated clicks: <button data-act="approve" data-id="3"> -> handlers.approve(dataset, button)
export function on(el, handlers) {
  el.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (b && el.contains(b) && handlers[b.dataset.act]) { e.preventDefault(); handlers[b.dataset.act](b.dataset, b); }
  };
}

// Await a supabase query; show and throw its error.
export async function q(query) {
  const { data, error } = await query;
  if (error) { toast(friendly(error), 'bad'); throw error; }
  return data;
}
export const friendly = (e) => {
  const m = e?.message || String(e);
  if (isNetErr(e)) return 'No internet connection';
  if (/duplicate key.*plate/i.test(m)) return 'This vehicle is already registered';
  if (/gate_log_parking_taken/i.test(m)) return 'That parking slot was just taken. Pick another';
  if (/duplicate key/i.test(m)) return 'This already exists';
  if (/row-level security|permission denied/i.test(m)) return 'You are not allowed to do that';
  return m;
};
export const isNetErr = (e) => !navigator.onLine || /failed to fetch|network|load failed/i.test(e?.message || '');

// Supabase returns at most 1,000 rows per request: fetch page by page. build() must return a fresh, ordered query.
export async function all(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await q(build().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// Form submit with a busy button; fn receives the form values.
export function onSubmit(form, fn) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (btn) btn.disabled = true;
    try { await fn(Object.fromEntries(new FormData(form)), form); } catch (err) { console.error(err); } finally { if (btn) btn.disabled = false; }
  };
}

// ---------- formatting
export const normPlate = (p) => (p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const plate = (p) => p ? html`<span class="plate"><b>IND</b>${p}</span>` : '';
export const flatLabel = (f) => f ? `${f.tower}-${f.number}` : '—';
export const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
export const fmtDate = (t) => t ? new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const fmtDT = (t) => t ? `${new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${fmtTime(t)}` : '';
export function ago(t) {
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}
export const avatar = (p) => p.photo ? html`<img class="avatar letter" data-photo="${p.photo}" alt="">` : html`<div class="avatar letter">${p.name.slice(0, 1).toUpperCase()}</div>`;
export const chip = (text, kind = '') => html`<span class="chip ${kind}">${text}</span>`;
export const empty = (ic, text) => html`<div class="empty">${icon(ic)}<p>${text}</p></div>`;

export const KINDS = { guest: ['Guest', 'user'], delivery: ['Delivery', 'box'], cab: ['Cab', 'car'], service: ['Service', 'wrench'], resident_vehicle: ['Resident vehicle', 'car'] };
export const STATUS = { waiting: ['Waiting', 'warn'], denied: ['Denied', 'bad'], inside: ['Inside', 'ok'], out: ['Left', ''] };

// One gate-log line, used on resident home, guard screens and the log.
export function entryRow(e, actions = '') {
  const [label, ic] = KINDS[e.kind] || ['Visit', 'user'];
  const [st, stk] = STATUS[e.status] || [e.status, ''];
  const times = [e.in_at && `In ${fmtDT(e.in_at)}`, e.out_at && `Out ${fmtDT(e.out_at)}`, e.parking && `Parking ${e.parking}`].filter(Boolean).join(' · ') || fmtDT(e.created_at);
  return html`<div class="row">
    ${e.photo ? html`<img class="avatar" data-photo="${e.photo}" alt="">` : html`<div class="avatar ic-${e.kind}">${icon(ic)}</div>`}
    <div class="grow">
      <div class="title">${e.name || label} ${e.flats ? html`<span class="muted">· ${flatLabel(e.flats)}</span>` : ''}</div>
      <div class="sub">${plate(e.plate)} ${e.name ? label : ''}</div>
      <div class="sub">${times}${e.note ? ` · ${e.note}` : ''}</div>
    </div>
    <div class="end">${chip(st, stk)}${actions}</div>
  </div>`;
}

// ---------- photos: compressed to ~20 KB to stay inside free storage
export async function compress(file, max = 480) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.6));
}
export async function uploadPhoto(file, folder, flatId) {
  if (!file || !file.size) return null;
  const pdf = file.type === 'application/pdf'; // invoices only; storage rules allow PDFs up to 2 MB
  if (pdf && file.size > 2097152) { toast('PDF is too big (max 2 MB). Take a photo of it instead.', 'bad'); throw new Error('file too big'); }
  const path = `${folder}/${flatId ?? 'none'}/${crypto.randomUUID()}.${pdf ? 'pdf' : 'jpg'}`;
  await q(sb.storage.from('photos').upload(path, pdf ? file : await compress(file), { contentType: pdf ? 'application/pdf' : 'image/jpeg' }));
  return path;
}
const urlCache = {};
export async function loadPhotos(el) {
  const imgs = [...el.querySelectorAll('img[data-photo]')];
  const need = [...new Set(imgs.map((i) => i.dataset.photo).filter((p) => !urlCache[p]))];
  if (need.length) {
    const { data } = await sb.storage.from('photos').createSignedUrls(need, 3600);
    (data || []).forEach((d) => { if (d.signedUrl) urlCache[d.path] = d.signedUrl; });
  }
  imgs.forEach((i) => { if (urlCache[i.dataset.photo]) i.src = urlCache[i.dataset.photo]; });
}

// ---------- misc
export function qrSvg(text, cell = 6) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return raw(qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true }));
}

export function downloadFile(name, text, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const downloadCsv = (name, rows) =>
  downloadFile(name, '﻿' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');

// Push fan-out happens in the "notify" edge function; failures here never block the action.
export function notify(type, id) {
  sb.functions.invoke('notify', { body: { type, id } }).then(({ error }) => error && console.warn('notify failed', error));
}

// Realtime events (see app.js) -> listeners that are removed on navigation.
let cleanups = [];
export function onLive(name, fn) {
  const h = (e) => fn(e.detail);
  window.addEventListener(name, h);
  cleanups.push(() => window.removeEventListener(name, h));
}
export function runCleanup() { cleanups.forEach((f) => f()); cleanups = []; }

// QR scanning uses the browser's built-in BarcodeDetector (Android Chrome).
export async function scan(found, hint = 'Point at the vehicle sticker or guest pass') {
  let stream, timer;
  const p = sheet(html`<h2>Scan QR</h2><video class="scanner" playsinline muted></video><p class="muted small center">${hint}</p>`,
    { onClose: () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); } });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch { p.close(); return toast('Camera not available', 'bad'); }
  const video = p.querySelector('video');
  video.srcObject = stream;
  await video.play();
  const det = new BarcodeDetector({ formats: ['qr_code'] });
  timer = setInterval(async () => {
    const [code] = await det.detect(video).catch(() => []);
    if (code) { navigator.vibrate?.(60); p.close(); found(code.rawValue); }
  }, 300);
}

export const flatOptions = (selected) => S.flats.map((f) => html`<option value="${f.id}" ${f.id === selected ? raw('selected') : ''}>${flatLabel(f)}</option>`);
export const flatById = (id) => S.flats.find((f) => f.id === id);
