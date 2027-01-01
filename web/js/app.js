// App shell: sign-in, sign-up, approval wait, tabs, routing, realtime.
import { sb, S, cfg, configured, html, icon, toast, sheet, on, q, onSubmit, runCleanup, flatLabel, ago, isGuard, plate, KINDS, loadPhotos, roleLabel } from './core.js';
import * as R from './resident.js';
import * as G from './gate.js';
import * as C from './community.js';
import { admin } from './admin.js';
import { attendance } from './attendance.js';
import { invoices } from './accounts.js';
import { ledger, contracts, dueItems, localDate } from './ledger.js';
import { kyr } from './kyr.js';
import { sports } from './sports.js?v=2';
import { solar } from './solar.js?v=2';

const app = document.getElementById('app');
const routes = {
  home: R.home, passes: R.passes, vehicles: R.vehicles, bills: R.bills,
  gate: G.gate, inside: G.inside, log: G.log,
  notices: C.notices, complaints: C.complaints, directory: C.directory, profile: C.profile, more: C.more,
  admin, attendance, invoices, ledger, contracts, kyr, sports, solar,
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (!configured) {
  app.innerHTML = html`<div class="auth"><div class="auth-card"><h1>Setup needed</h1><p class="muted">Open <code>config.js</code> and add your Supabase URL and anon key (see README).</p></div></div>`;
} else {
  sb.auth.onAuthStateChange((_event, session) => {
    const uid = session?.user?.id ?? null;
    if (uid !== (S.user?.id ?? null) || !S.started) {
      S.started = true;
      S.user = session?.user ?? null;
      setTimeout(start); // never await supabase calls inside this callback
    }
  });
}

async function start() {
  if (!S.user) return login();
  const me = await q(sb.from('members').select('*, flats(tower, number)').eq('id', S.user.id).maybeSingle());
  if (!me) return join();
  S.me = me;
  if (me.status !== 'approved') return waiting();
  [S.settings, S.flats] = await Promise.all([
    q(sb.from('settings').select('*').single()),
    q(sb.from('flats').select('id, tower, number, sqft').order('tower').order('number')),
  ]);
  localStorage.setItem('flats', JSON.stringify(S.flats)); // guard app works offline
  shell();
  live();
  route();
}

// ---------------------------------------------------------------- auth screens

function authFrame(body) {
  app.innerHTML = html`<div class="auth"><div class="auth-card">
    <div class="logo">${icon('shield')}</div>
    ${body}
  </div><p class="auth-foot">Secure community app · free &amp; private to your society</p></div>`;
}

function login() {
  authFrame(html`<h1>Welcome home</h1>
    <p class="muted">Sign in to manage visitors, vehicles, bills and more.</p>
    ${cfg.GOOGLE_LOGIN ? html`<button class="btn google" id="google"><svg viewBox="0 0 48 48" class="ic"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Continue with Google</button>
      <div class="or"><span>or use email</span></div>` : ''}
    <form id="email-form" class="stack">
      <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>
      <button class="btn primary big" type="submit">Send me a code</button>
    </form>`);
  document.getElementById('google')?.addEventListener('click', () =>
    sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } }));
  onSubmit(document.getElementById('email-form'), async ({ email }) => {
    await q(sb.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: location.origin + location.pathname } }));
    codeStep(email.trim());
  });
}

function codeStep(email) {
  authFrame(html`<h1>Check your email</h1>
    <p class="muted">We sent a code to <b>${email}</b>. Enter it below, or tap the link in the email.</p>
    <form id="code-form" class="stack">
      <label class="field"><span>Code</span><input name="token" inputmode="numeric" autocomplete="one-time-code" required minlength="6" maxlength="8" class="code-input" placeholder="••••••"></label>
      <button class="btn primary big" type="submit">Verify &amp; sign in</button>
      <button class="btn ghost" type="button" id="back">Use a different email</button>
    </form>`);
  document.getElementById('back').onclick = login;
  onSubmit(document.getElementById('code-form'), async ({ token }) => {
    await q(sb.auth.verifyOtp({ email, token: token.trim(), type: 'email' }));
  });
}

async function join() {
  const flats = await q(sb.from('flats').select('id, tower, number').order('tower').order('number'));
  authFrame(html`<h1>Join your community</h1>
    <p class="muted">Tell us who you are. The society admin will approve your request.</p>
    <form id="join" class="stack">
      <label class="field"><span>Full name</span><input name="name" required autocomplete="name"></label>
      <label class="field"><span>Mobile number</span><input name="phone" type="tel" inputmode="tel" required pattern="[0-9+ ]{10,15}" autocomplete="tel"></label>
      <label class="field"><span>Your flat</span><select name="flat_id">
        <option value="">I'm staff / EC member (no flat)</option>
        ${flats.map((f) => html`<option value="${f.id}">${flatLabel(f)}</option>`)}
      </select></label>
      <div class="seg"><label><input type="radio" name="is_owner" value="true" checked><span>Owner</span></label><label><input type="radio" name="is_owner" value="false"><span>Tenant</span></label></div>
      <button class="btn primary big" type="submit">Request access</button>
      <button class="btn ghost" type="button" id="out">Sign out</button>
    </form>`);
  document.getElementById('out').onclick = () => sb.auth.signOut();
  onSubmit(document.getElementById('join'), async (v) => {
    await q(sb.from('members').insert({
      id: S.user.id, name: v.name.trim(), phone: v.phone.trim(), email: S.user.email,
      flat_id: v.flat_id ? Number(v.flat_id) : null, is_owner: v.is_owner === 'true',
    }));
    start();
  });
}

function waiting() {
  const rejected = S.me.status === 'rejected';
  authFrame(html`<h1>${rejected ? 'Request declined' : 'Almost there'}</h1>
    <p class="muted">${rejected ? 'Your request was declined. Please contact the society office.' : `Hi ${S.me.name}, your request is waiting for the admin's approval. You'll get access as soon as it's approved.`}</p>
    <div class="stack"><button class="btn primary big" id="re">Check again</button><button class="btn ghost" id="out">Sign out</button></div>`);
  document.getElementById('re').onclick = start;
  document.getElementById('out').onclick = () => sb.auth.signOut();
}

// ---------------------------------------------------------------- shell

const tabsFor = (role) => role === 'guard'
  ? [['gate', 'Gate', 'shield'], ['inside', 'Inside', 'users'], ['log', 'Log', 'list'], ['more', 'More', 'grid']]
  : role === 'staff'
  ? [['complaints', 'My work', 'wrench'], ['attendance', 'Duty', 'clock'], ['directory', 'Directory', 'users'], ['more', 'More', 'grid']]
  : [['home', 'Home', 'home'], ['passes', 'Guests', 'ticket'], ['vehicles', 'Vehicles', 'car'], ['bills', 'Bills', 'rupee'], ['more', 'More', 'grid']];

function shell() {
  document.title = S.settings.society_name;
  app.innerHTML = html`
    <header class="top">
      <div><div class="society">${S.settings.society_name}</div>
      <div class="who">${S.me.name} · ${S.me.flats ? flatLabel(S.me.flats) : roleLabel(S.me)}</div></div>
      <a href="#/profile" class="me-btn" aria-label="Profile">${S.me.photo ? html`<img data-photo="${S.me.photo}" alt="">` : S.me.name.slice(0, 1).toUpperCase()}</a>
    </header>
    <div id="offline" class="offline" hidden>You are offline · gate entries are saved and will sync</div>
    <div id="sos-bar"></div>
    <div id="due-bar"></div>
    <main id="view" tabindex="-1"></main>
    <nav class="tabs">${tabsFor(S.me.role).map(([r, label, ic]) => html`<a href="#/${r}" data-r="${r}">${icon(ic)}<span>${label}</span></a>`)}</nav>`;
  const off = document.getElementById('offline');
  const net = () => { off.hidden = navigator.onLine; };
  addEventListener('online', net); addEventListener('offline', net); net();
  addEventListener('hashchange', route);
  if (isGuard()) refreshSos();
  if (['admin', 'committee', 'treasurer'].includes(S.me.role)) refreshDue();
  loadPhotos(app.querySelector('.top'));
}

async function route() {
  runCleanup();
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const r = routes[name] ? name : { guard: 'gate', staff: 'complaints' }[S.me.role] || 'home';
  const tab = tabsFor(S.me.role).some(([t]) => t === r) ? r : 'more';
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.r === tab));
  // each visit renders into its own box, so a slow earlier page can't overwrite this one
  const view = document.createElement('div');
  document.getElementById('view').replaceChildren(view);
  view.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton short"></div>';
  window.scrollTo(0, 0);
  try { await routes[r](view, arg); loadPhotos(view); } catch (e) {
    console.error(e);
    view.innerHTML = html`<div class="card"><h2>Couldn't load this page</h2><p class="muted">${e.message || e}</p><button class="btn primary" onclick="location.reload()">Retry</button></div>`;
  }
}

// ---------------------------------------------------------------- realtime

function live() {
  // Residents listen only to their own flat; each change is security-checked per listener, so this keeps 1,000 phones cheap.
  const watchAll = isGuard();
  const ch = sb.channel('live');
  if (watchAll || S.me.flat_id) ch.on('postgres_changes', { event: '*', schema: 'public', table: 'gate_log', ...(watchAll ? {} : { filter: `flat_id=eq.${S.me.flat_id}` }) }, (p) => {
    window.dispatchEvent(new CustomEvent('gate', { detail: p }));
    const e = p.new;
    if (p.eventType === 'INSERT' && e.status === 'waiting' && e.flat_id === S.me.flat_id && S.me.role !== 'guard' && !location.hash.startsWith('#/home')) approvalSheet(e);
    if (p.eventType === 'UPDATE' && isGuard() && e.responded_by && ['inside', 'denied'].includes(e.status) && !e.out_at) {
      toast(`${e.name || 'Visitor'}: ${e.status === 'inside' ? 'ALLOWED ✓' : 'DENIED ✗'} by resident`, e.status === 'inside' ? 'ok' : 'bad');
      navigator.vibrate?.(200);
    }
  });
  if (watchAll || S.me.role === 'staff') ch.on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, (p) => window.dispatchEvent(new CustomEvent('attendance', { detail: p })));
  if (watchAll) ch.on('postgres_changes', { event: '*', schema: 'public', table: 'sos' }, (p) => refreshSos(p.eventType === 'INSERT'));
  ch.subscribe();
}

// A visitor is waiting for this flat while the resident is on another screen.
function approvalSheet(e) {
  const [label] = KINDS[e.kind] || ['Visitor'];
  navigator.vibrate?.([200, 100, 200]);
  const p = sheet(html`<div class="center"><div class="pulse-ring">${icon('bell')}</div>
    <h2>${e.name || label} is at the gate</h2>
    <p class="muted">${label} ${plate(e.plate)}</p>
    ${e.photo ? html`<img class="photo-lg" data-photo="${e.photo}" alt="Visitor photo">` : ''}
    <div class="row-btns"><button class="btn danger big" data-act="no">Deny</button><button class="btn ok big" data-act="yes">Allow</button></div></div>`);
  loadPhotos(p);
  on(p, {
    yes: async () => { await q(sb.rpc('respond_entry', { entry_id: e.id, allow: true })); p.close(); toast('Visitor allowed', 'ok'); },
    no: async () => { await q(sb.rpc('respond_entry', { entry_id: e.id, allow: false })); p.close(); toast('Visitor denied'); },
  });
}

// AMC reminders for EC / Treasurer / admin: contracts expiring and service visits due. Hidden for the day once dismissed.
async function refreshDue() {
  const bar = document.getElementById('due-bar');
  if (localStorage.getItem('due-dismissed') === localDate()) return;
  const { data } = await sb.from('contracts').select('*').eq('active', true);
  const due = dueItems(data || []);
  if (!due.length) return;
  bar.innerHTML = html`<div class="banner ${due.some((d) => d.bad) ? 'bad' : 'warn'}">${icon('alert')}
    <a class="grow" href="#/contracts"><b>${due.length} AMC reminder${due.length === 1 ? '' : 's'}</b><br><span>${due.slice(0, 2).map((d) => d.text).join(' · ')}${due.length > 2 ? ' …' : ''}</span></a>
    <button class="btn ghost small" data-act="hide" aria-label="Hide for today">${icon('x')}</button></div>`;
  on(bar, { hide: () => { localStorage.setItem('due-dismissed', localDate()); bar.innerHTML = ''; } });
}

// Red banner on guard & committee screens for every open SOS.
async function refreshSos(alarm = false) {
  const bar = document.getElementById('sos-bar');
  if (!bar) return;
  const { data } = await sb.from('sos').select('id, created_at, members!sos_member_id_fkey(name, phone), flats(tower, number)').is('resolved_at', null).order('created_at');
  if (alarm && data?.length) { navigator.vibrate?.([600, 200, 600, 200, 600]); }
  bar.innerHTML = html`${(data || []).map((s) => html`<div class="sos-banner">
    <div class="grow"><b>🚨 SOS · ${s.members?.name || 'Resident'}</b> ${s.flats ? `· ${flatLabel(s.flats)}` : ''}<div class="sub">${ago(s.created_at)}${ago(s.created_at) === 'just now' ? '' : ' ago'}</div></div>
    ${s.members?.phone ? html`<a class="btn small light" href="tel:${s.members.phone}">${icon('phone')}Call</a>` : ''}
    <button class="btn small light" data-act="resolve" data-id="${s.id}">Resolved</button></div>`)}`;
  on(bar, {
    resolve: async ({ id }) => {
      await q(sb.from('sos').update({ resolved_at: new Date().toISOString(), resolved_by: S.me.id }).eq('id', id));
      refreshSos();
    },
  });
}

