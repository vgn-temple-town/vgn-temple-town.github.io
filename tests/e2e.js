// End-to-end smoke test against a LOCAL Supabase (npx supabase start) and
// the app served at http://127.0.0.1:8080 (python3 -m http.server 8080 -d web).
// Four phones: admin, resident, guard, MST staff. Run: node tests/e2e.js [screenshot-dir]
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const assert = require('assert');

const APP = 'http://127.0.0.1:8080/';
const API = 'http://127.0.0.1:54321';
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const MAIL = 'http://127.0.0.1:54324';
const env = JSON.parse(execSync('npx supabase status -o json 2>/dev/null', { cwd: __dirname + '/..' }).toString().replace(/^[^{]*/, ''));
const shots = process.argv[2];
const sql = (s) => execSync(`psql "${DB}" -qtAc "${s.replace(/"/g, '\\"')}"`).toString().trim();
const errors = [];

async function otpFor(email) {
  for (let i = 0; i < 40; i++) {
    const r = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent('to:' + email)}`)).json();
    if (r.messages?.length) {
      const m = await (await fetch(`${MAIL}/api/v1/message/${r.messages[0].ID}`)).json();
      const code = (m.Text.match(/\b(\d{6})\b/) || [])[1];
      if (code) return code;
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('no OTP email for ' + email);
}

async function phone(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
  await ctx.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript',
    body: `window.APP_CONFIG=${JSON.stringify({ SUPABASE_URL: API, SUPABASE_ANON_KEY: process.env.APP_KEY || env.ANON_KEY, VAPID_PUBLIC_KEY: '' })}` }));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/websocket|realtime|Failed to load resource/i.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  p.shot = async (f) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${f}.png` }); } };
  return p;
}

async function signIn(p, email) {
  await p.goto(APP);
  await p.fill('input[name=email]', email);
  await p.click('text=Send me a code');
  await p.fill('input[name=token]', await otpFor(email));
  await p.click('text=Verify');
}

async function joinAs(p, name, phoneNo, flat) {
  await p.fill('input[name=name]', name);
  await p.fill('input[name=phone]', phoneNo);
  if (flat) await p.selectOption('select[name=flat_id]', { label: flat });
  await p.click('text=Request access');
  await p.waitForSelector('text=Almost there');
}

const toast = (p, text) => p.waitForSelector(`.toast:has-text("${text}")`, { timeout: 8000 });

(async () => {
  const stamp = Date.now();
  const mail = (n) => `${n}${stamp}@test.local`;
  // local test database only: start empty
  sql('truncate kyr, ledger_entries, contracts, invoice_reviews, invoices, cheques, attendance, posts, workers, gate_log, passes, vehicles, bills, complaints, notices, sos, push_subs, blacklist, members, flats restart identity cascade; delete from auth.users');
  const browser = await chromium.launch();
  const admin = await phone(browser, 'admin');
  const res = await phone(browser, 'resident');
  const guard = await phone(browser, 'guard');
  const mst = await phone(browser, 'mst');

  // --- admin bootstraps the society
  await admin.goto(APP); await admin.shot('01-login');
  await signIn(admin, mail('admin'));
  await joinAs(admin, 'Asha Admin', '9800000001', null);
  // the one manual step: make the first account admin (README step 3)
  sql(`update members set role='admin', status='approved', is_super=true where email='${mail('admin')}'`);
  await admin.click('text=Check again');
  await admin.waitForSelector('.tabs');
  await admin.goto(APP + '#/admin/flats');
  const tower = `T${stamp % 1000}`;
  await admin.fill('#gen input[name=tower]', tower);
  await admin.fill('#gen input[name=sqft]', '1000');
  await admin.fill('#gen input[name=f2]', '2');
  await admin.fill('#gen input[name=per]', '2');
  await admin.click('#gen button[type=submit]');
  await toast(admin, '4 flats saved');
  await admin.goto(APP + '#/admin/settings');
  await admin.fill('input[name=society_name]', 'Green Meadows');
  await admin.fill('input[name=upi_id]', 'greenmeadows@okhdfcbank');
  await admin.fill('input[name=visitor_slots]', 'v1-v2');
  await admin.click('text=Save settings');
  await toast(admin, 'Settings saved');
  assert.equal(sql(`select array_to_string(visitor_slots, ',') from settings`), 'V1,V2', 'slot range expanded');

  // --- resident and guard sign up, admin approves both
  await signIn(res, mail('res'));
  await joinAs(res, 'Ravi Resident', '9800000002', `${tower}-101`);
  await signIn(guard, mail('guard'));
  await joinAs(guard, 'Gopal Guard', '9800000003', null);
  // KYR register knows Ravi's mobile, so the sign-up shows as a match
  sql(`insert into kyr (flat_id, occupant_name, occupant_phone) select id, 'Ravi R', '+91 98000 00002' from flats where tower='${tower}' and number='101'`);
  await admin.goto(APP + '#/admin/members');
  await admin.waitForSelector(`text=✓ Matches register: ${tower}-101 · Ravi R`);
  await admin.waitForSelector('text=⚠ Mobile not in KYR register'); // the guard isn't in the register
  await admin.click('text=Ravi Resident');
  await admin.click('.sheet >> text=Approve');
  await toast(admin, 'approved');
  await admin.click('text=Gopal Guard');
  await admin.selectOption('.sheet select[name=role]', 'guard');
  await admin.click('.sheet >> text=Approve');
  await toast(admin, 'approved');
  await admin.shot('10-admin-members');

  // --- resident: add vehicle, guest pass
  await res.click('text=Check again');
  await res.waitForSelector('text=Invite guest');
  await res.goto(APP + '#/vehicles');
  await res.click('[data-act=add]');
  await res.fill('input[name=plate]', 'mh 12 ab 1234');
  await res.fill('input[name=model]', 'Honda City');
  await res.fill('input[name=colour]', 'White');
  await res.click('text=Submit for approval');
  await toast(res, 'approval');
  await admin.goto(APP + '#/admin/vehicles');
  await admin.click('[data-act=ok]');
  await toast(admin, 'Vehicle approved');
  await res.goto(APP + '#/passes');
  await res.click('[data-act=new]');
  await res.fill('input[name=guest_name]', 'Meena Aunty');
  await res.fill('input[name=plate]', 'KA01XY9999');
  await res.check('input[name=needs_parking]');
  await res.click('text=Create pass');
  const code = (await res.textContent('.code-lg')).replace(/\s/g, '');
  assert.match(code, /^\d{6}$/);
  await res.shot('04-guest-pass');
  await res.click('.sheet-x');
  await res.goto(APP + '#/vehicles');
  await res.waitForSelector('text=QR sticker');
  await res.shot('05-vehicles');

  // --- guard: resident car in by last 4 digits
  await guard.click('text=Check again');
  await guard.waitForSelector('#gq');
  await guard.waitForTimeout(800); // vehicle cache refresh
  await guard.reload(); await guard.waitForSelector('#gq');
  await guard.fill('#gq', '1234');
  await guard.waitForSelector('.hit');
  await guard.shot('06-guard-plate-search');
  await guard.click('.hit [data-dir=in]');
  await toast(guard, 'IN · MH12AB1234');
  assert.equal(sql(`select count(*) from gate_log where plate='MH12AB1234' and status='inside'`), '1');

  // --- guard: guest pass
  await guard.fill('#gq', code);
  await guard.click('[data-act=pass]');
  await toast(guard, 'Pass OK');
  // guest drove in: guard gives a visitor parking slot
  await guard.waitForSelector('.sheet select[name=parking]');
  await guard.waitForSelector('.sheet >> text=Resident asked for visitor parking');
  assert.match(await guard.textContent('.sheet'), /2 of 2 free/);
  await guard.selectOption('.sheet select[name=parking]', 'V1');
  await guard.click('.sheet button[type=submit]');
  await toast(guard, 'Park in V1');
  assert.equal(sql(`select parking from gate_log where name='Meena Aunty'`), 'V1');
  assert.throws(() => sql(`insert into gate_log (kind, name, flat_id, status, parking) values ('guest', 'Dup', (select flat_id from gate_log where name='Meena Aunty'), 'inside', 'V1')`), 'one visitor per slot');

  // --- guard: delivery needs resident approval (realtime)
  await res.goto(APP + '#/home');
  await res.waitForSelector('text=Invite guest');
  await guard.click('[data-kind=delivery]');
  await guard.fill('.sheet input[name=flat]', `${tower}-101`);
  await guard.click('.sheet [data-v=Swiggy]');
  assert.match(await guard.textContent('.sheet select[name=parking]'), /^\s*No parking needed\s*V2$/, 'taken slot not offered');
  await guard.selectOption('.sheet select[name=parking]', 'V2');
  await guard.shot('07-guard-visitor-form');
  await guard.click('text=Ask resident for approval');
  await toast(guard, 'for approval');
  await res.waitForSelector('.waiting', { timeout: 10000 });
  await res.shot('02-resident-home-approval');
  await res.click('.waiting [data-act=allow]');
  await toast(res, 'Visitor allowed');
  await toast(guard, 'ALLOWED');
  await guard.goto(APP + '#/gate'); await guard.waitForSelector('#gq');
  await guard.shot('03-guard-gate');

  // --- inside now + exit
  await guard.goto(APP + '#/inside');
  await guard.waitForSelector('text=Swiggy');
  assert.match(await guard.textContent('.stats'), /0\/2\s*Visitor parking free/);
  await guard.shot('08-guard-inside');
  await guard.click('.row:has-text("Swiggy") [data-act=exit]');
  await guard.waitForSelector('text=Meena Aunty');
  await guard.waitForSelector('.stats:has-text("1/2")');
  await guard.click('[data-act=park]:has-text("P V1")');
  await guard.selectOption('.sheet select[name=parking]', 'V2');
  await guard.click('.sheet button[type=submit]');
  await toast(guard, 'Park in V2');
  await guard.waitForSelector('[data-act=park]:has-text("P V2")');
  assert.equal(sql(`select status from gate_log where name='Swiggy' and flat_id=(select id from flats where tower='${tower}' and number='101')`), 'out');

  // --- SOS reaches the guard
  await res.click('[data-act=sos]');
  await res.click('text=Send SOS now');
  await toast(res, 'SOS sent');
  await guard.waitForSelector('.sos-banner', { timeout: 10000 });
  await guard.shot('09-guard-sos');
  await guard.click('.sos-banner [data-act=resolve]');
  await guard.waitForSelector('.sos-banner', { state: 'detached' });

  // --- bills: generate, resident pays by UPI + UTR, treasurer confirms
  await admin.goto(APP + '#/admin/bills');
  await admin.fill('#gen input[name=rate]', '3');
  await admin.fill('#gen input[name=fixed]', '500');
  await admin.click('#gen button[type=submit]');
  await toast(admin, 'bills created');
  await res.goto(APP + '#/bills');
  await res.waitForSelector('text=₹3,500');
  await res.click('[data-act=pay]');
  assert.match(await res.getAttribute('.sheet a.btn.primary', 'href'), /^upi:\/\/pay\?pa=greenmeadows%40okhdfcbank.*am=3500\.00/);
  await res.shot('11-pay-upi');
  await res.fill('.sheet input[name=utr]', '412345678901');
  await res.click('text=send for confirmation');
  await toast(res, 'treasurer will confirm');
  await res.shot('12-bills');
  await admin.reload();
  await admin.click('text=Received');
  await toast(admin, 'Marked as paid');
  assert.equal(sql(`select status from bills b join flats f on f.id=b.flat_id where f.tower='${tower}' and f.number='101'`), 'paid');

  // --- notice + complaint + directory
  await admin.goto(APP + '#/notices');
  await admin.click('[data-act=new]');
  await admin.fill('.sheet input[name=title]', 'Water tank cleaning on Sunday');
  await admin.fill('.sheet textarea', 'Water supply will be off from 10 AM to 2 PM.');
  await admin.click('text=Post & notify everyone');
  await toast(admin, 'Notice posted');
  await res.goto(APP + '#/complaints');
  await res.click('[data-act=new]');
  await res.fill('.sheet textarea', 'Lift in tower stuck on 2nd floor');
  await res.selectOption('.sheet select', 'Lift');
  await res.click('.sheet >> text=Submit');
  await toast(res, 'Complaint registered');

  // --- staff: MST sees only the lift complaint routed to it and resolves it
  await signIn(mst, mail('mst'));
  await joinAs(mst, 'Mani MST', '9800000004', null);
  await admin.goto(APP + '#/admin/members'); await admin.reload();
  await admin.click('text=Mani MST');
  await admin.selectOption('.sheet select[name=role]', 'staff');
  await admin.selectOption('.sheet select[name=department]', 'mst');
  await admin.click('.sheet >> text=Approve');
  await toast(admin, 'approved');
  await mst.click('text=Check again');
  await mst.waitForSelector('h2:has-text("MST work")');
  await mst.waitForSelector('text=Lift in tower stuck');
  assert.equal(await mst.locator('.tabs a').count(), 4, 'staff tabs');
  await mst.shot('14-staff-mst');
  await mst.click('text=Lift in tower stuck');
  await mst.click('.sheet .seg >> text=Resolved');
  await mst.fill('.sheet input[name=staff_note]', 'Lift reset, working now');
  await mst.click('.sheet >> text=Update');
  await mst.waitForSelector('text=Lift in tower stuck', { state: 'detached' }); // resolved leaves the Active list
  assert.equal(sql(`select status from complaints where category='Lift'`), 'resolved');
  assert.equal(sql(`select count(*) from members where is_super`), '1');
  // super admin links their own flat from Members
  await admin.goto(APP + '#/admin/members'); await admin.reload();
  await admin.click('.row:has-text("Asha Admin")');
  await admin.selectOption('.sheet select[name=flat_id]', { index: 1 });
  await admin.click('.sheet >> text=Save');
  await toast(admin, 'Your flat is saved');
  await admin.waitForSelector('.tabs');
  assert.notEqual(sql(`select flat_id from members where name='Asha Admin'`), '', 'super admin flat saved');
  assert.equal(sql(`select role::text || is_super::text from members where name='Asha Admin'`), 'admintrue', 'super admin role untouched');
  sql(`update members set flat_id = null where name='Asha Admin'`);
  await res.goto(APP + '#/directory/security');
  await res.waitForSelector('text=Gopal Guard');
  await guard.goto(APP + '#/log');
  await guard.waitForSelector('text=MH12AB1234');
  await guard.shot('13-guard-log');
  await res.goto(APP + '#/home'); await res.waitForSelector('text=Water tank');
  await res.shot('02b-resident-home');

  // --- photos, staff registry, attendance
  const jpg = await res.screenshot({ type: 'jpeg', quality: 50 });
  const file = (name) => ({ name, mimeType: 'image/jpeg', buffer: jpg });
  await res.goto(APP + '#/profile');
  await res.setInputFiles('#pf input[name=photo]', file('me.jpg'));
  await toast(res, 'Photo saved');
  assert.match(sql(`select photo from members where name='Ravi Resident'`), /^avatars\//);
  await res.waitForFunction(() => document.querySelector('.me-btn img')?.src.startsWith('http'));

  await admin.goto(APP + '#/admin/staff');
  await admin.waitForSelector('text=Gopal Guard'); // Security app users are added automatically
  await admin.click('text=Add');
  await admin.fill('.sheet input[name=name]', 'Lakshmi');
  await admin.selectOption('.sheet select[name=team]', 'housekeeping');
  await admin.fill('.sheet input[name=shift_start]', '00:00');
  await admin.fill('.sheet input[name=shift_end]', '23:59');
  await admin.setInputFiles('.sheet input[name=photo]', file('l.jpg'));
  await admin.click('.sheet >> text=Save');
  await admin.waitForSelector('#pane >> text=Lakshmi');
  await admin.shot('15-staff-registry');
  await admin.goto(APP + '#/attendance/posts');
  await admin.fill('#np input[name=name]', 'Main Gate');
  await admin.click('#np button[type=submit]');
  await admin.waitForSelector('text=Code ');
  const postCode = sql(`select code from posts where name='Main Gate'`);

  await guard.goto(APP + '#/attendance');
  await guard.waitForSelector('.duty'); // guard's own check-in card
  await guard.waitForSelector('.row:has-text("Lakshmi") >> text=Not in yet');
  await guard.click('.row:has-text("Lakshmi")');
  await guard.click('.sheet >> text=Mark IN');
  await toast(guard, 'Lakshmi marked IN');
  await guard.waitForSelector('.row:has-text("Lakshmi") >> text=In ');

  await mst.click('.tabs >> text=Duty');
  await mst.click('.duty >> text=Check in');
  await mst.fill('.sheet input[name=code]', postCode.toLowerCase());
  await mst.setInputFiles('.sheet input[name=photo]', file('selfie.jpg'));
  await mst.click('.sheet button[type=submit]');
  await toast(mst, 'Checked in');
  await mst.waitForSelector('.duty.on');
  await mst.shot('16-staff-duty');
  await guard.waitForSelector('.row:has-text("Mani MST") >> text=In '); // live update on the board
  await guard.shot('17-attendance-board');
  assert.match(sql(`select in_photo from attendance a join workers w on w.id=a.worker_id where w.name='Mani MST'`), /^attendance\//);

  await admin.goto(APP + '#/attendance/month');
  await admin.waitForSelector('.row:has-text("Lakshmi") >> text=1 days');
  await res.goto(APP + '#/directory/housekeeping');
  await res.waitForSelector('text=Lakshmi');
  await res.waitForFunction(() => document.querySelector('#drows img.avatar')?.src.startsWith('http'));
  await res.shot('18-directory-teams');

  // --- invoices: admin adds, another EC member approves, admin records the signed cheque
  sql(`update settings set invoice_approvals = 1; update members set role = 'committee' where name = 'Ravi Resident'`);
  await admin.goto(APP + '#/invoices');
  await admin.click('[data-act=add]');
  await admin.fill('.sheet input[name=vendor]', 'Otis Lifts');
  await admin.fill('.sheet input[name=invoice_no]', 'OT-77');
  await admin.fill('.sheet input[name=amount]', '18500');
  await admin.selectOption('.sheet select[name=category]', 'Lift AMC');
  await admin.setInputFiles('.sheet input[name=file]', { name: 'inv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
  await admin.click('.sheet button[type=submit]');
  await toast(admin, 'Sent to EC members');
  await admin.click('#pane >> text=Otis Lifts');
  await admin.waitForSelector('text=You added this invoice');
  await admin.click('.sheet-x');
  assert.match(sql(`select file from invoices where invoice_no='OT-77'`), /^invoices\/.*\.pdf$/);

  await res.goto(APP + '#/invoices'); await res.reload();
  await res.click('#pane >> text=Otis Lifts');
  await res.waitForFunction(() => document.querySelector('#pdf')?.href.startsWith('http'));
  await res.shot('19-invoice-approve');
  await res.click('.sheet >> text=Approve');
  await toast(res, 'Approved');

  await admin.goto(APP + '#/invoices/pay'); await admin.reload();
  await admin.check('.pick');
  await admin.click('text=Record cheque for selected');
  await admin.fill('.sheet input[name=no]', '004512');
  await admin.fill('.sheet input[name=bank]', 'SBI');
  await admin.fill('.sheet input[name=sign]', 'President, Treasurer');
  await admin.shot('20-record-cheque');
  await admin.click('.sheet >> text=Save cheque');
  await toast(admin, 'Cheque saved');
  await admin.goto(APP + '#/invoices/cheques');
  await admin.click('text=Otis Lifts');
  await admin.click('.sheet >> text=Cleared by bank');
  await toast(admin, 'Marked cleared');
  assert.equal(sql(`select c.cheque_no || ' ' || c.status || ' ' || i.status from invoices i join cheques c on c.id = i.cheque_id`), '004512 cleared paid');
  await admin.goto(APP + '#/invoices/history');
  await admin.waitForSelector('#pane >> text=Cheque 004512');
  await admin.shot('21-invoice-history');
  sql(`update members set role = 'resident' where name = 'Ravi Resident'`);

  // --- ledger and AMC reminders
  sql(`update settings set opening_balance = 100000, opening_date = current_date - 40`);
  const day = (n) => { const d = new Date(Date.now() + n * 864e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  await admin.goto(APP + '#/ledger'); await admin.reload();
  await admin.waitForSelector('.row:has-text("Lift AMC") >> text=−₹18,500'); // the cheque, from the invoice
  await admin.waitForSelector('.row:has-text("Maintenance")');
  await admin.click('[data-act=add]');
  await admin.fill('.sheet input[name=amount]', '1200');
  await admin.fill('.sheet input[name=category]', 'Bank interest');
  await admin.fill('.sheet input[name=ref]', 'FD-2026-Q3');
  await admin.click('.sheet >> text=Save entry');
  await toast(admin, 'Entry saved');
  await admin.waitForSelector('.row:has-text("Bank interest") >> text=+₹1,200');
  const bal = Number(sql(`select ledger_balance(current_date + 2)`)); // run as postgres: role check returns null
  assert.ok(Number.isNaN(bal) || bal === 0, 'balance hidden without a role');
  await admin.shot('22-ledger-month');
  await admin.click('text=Financial year');
  await admin.waitForSelector('.tbl tfoot');
  await admin.shot('23-ledger-year');

  await admin.goto(APP + '#/contracts');
  await admin.click('[data-act=edit]');
  await admin.fill('.sheet input[name=service]', 'Lift AMC');
  await admin.fill('.sheet input[name=vendor]', 'Otis Lifts');
  await admin.fill('.sheet input[name=phone]', '9800000099');
  await admin.fill('.sheet input[name=end_date]', day(10));
  await admin.fill('.sheet input[name=next_service]', day(2));
  await admin.click('.sheet >> text=Save');
  await toast(admin, 'Contract saved');
  await admin.waitForSelector('text=Lift AMC expires in 10 days');
  await admin.waitForSelector('text=Lift AMC service in 2 days');
  await admin.reload();
  await admin.waitForSelector('#due-bar >> text=2 AMC reminders');
  await admin.shot('24-amc-reminders');
  await admin.click('#pane, #view >> .row:has-text("Lift AMC") >> nth=-1');
  await admin.click('.sheet >> text=Renew');
  await admin.click('.sheet >> text=Save');
  await toast(admin, 'Contract renewed');
  assert.equal(sql(`select count(*) filter (where active) || '/' || count(*) from contracts`), '1/2', 'renewal replaces the old contract');
  await admin.click('#due-bar [data-act=hide]');
  await admin.reload();
  await admin.waitForSelector('h2:has-text("AMC")');
  assert.equal(await admin.locator('#due-bar .banner').count(), 0, 'banner hidden for today');

  // --- free up photo space: old visitor photos and selfies are deleted, entries stay
  sql(`update gate_log set created_at = now() - interval '90 days' where photo is not null; update attendance set in_at = now() - interval '90 days', out_at = null`);
  const linked = `(select photo from gate_log union select in_photo from attendance union select out_photo from attendance)`;
  assert.ok(Number(sql(`select count(*) from storage.objects where name in ${linked}`)) > 0, 'test has old photos');
  const oldNames = sql(`select string_agg(quote_literal(name), ',') from storage.objects where name in ${linked} and name not like 'avatars/%'`);
  await admin.goto(APP + '#/admin/settings');
  await admin.click('text=Delete old photos');
  await admin.click('.sheet [data-yes]');
  await toast(admin, 'old photos deleted');
  assert.equal(sql(`select count(*) from storage.objects where name in (${oldNames})`), '0', 'photo files removed');
  assert.equal(sql(`select count(*) from gate_log where photo is not null`), '0', 'photo links cleared');
  assert.ok(Number(sql(`select count(*) from gate_log`)) > 0, 'entries kept');

  // --- KYR: resident fills own form, admin sees it and marks a flat vacant
  await res.goto(APP + '#/more'); await res.reload(); await res.click('text=My KYR form'); // reload: Ravi was EC earlier in this run
  await res.waitForSelector(`h2:has-text("KYR form · ${tower}-101")`);
  await res.selectOption('select[name=occupancy]', 'tenant');
  await res.fill('input[name=owner_name]', 'Meena Owner');
  await res.fill('input[name=owner_phone]', '9811111111');
  await res.fill('input[name=eb_name]', 'Meena Owner');
  await res.click('text=Submit KYR');
  await toast(res, 'KYR submitted');
  await res.waitForSelector('.banner.ok');
  await res.waitForSelector('.card:has-text("Vehicles") >> text=MH12AB1234'); // flat's approved car shows on KYR
  assert.equal(sql(`select status || occupancy || owner_name from kyr k join flats f on f.id = k.flat_id where tower='${tower}' and number='101'`), 'submittedtenantMeena Owner');
  await admin.goto(APP + '#/more'); await admin.click('text=Residents register (KYR)');
  await admin.waitForSelector('h2:has-text("Residents register")');
  await admin.selectOption('#kb', tower);
  await admin.waitForSelector(`text=Tenant · owner Meena Owner · 1 vehicle`);
  await admin.click(`.row:has-text("${tower}-102")`);
  await admin.selectOption('.sheet select[name=status]', 'vacant');
  await admin.click('.sheet >> text=Save');
  await toast(admin, `${tower}-102 saved`);
  await admin.click('.pills a:has-text("Vacant")');
  await admin.waitForSelector(`.row:has-text("${tower}-102")`);
  await admin.shot('30-kyr-register');
  const [kcsv] = await Promise.all([admin.waitForEvent('download'), admin.click('.page-head [data-act=csv]')]);
  assert.match(require('fs').readFileSync(await kcsv.path(), 'utf8'), /Meena Owner/);
  // guards never see the register
  assert.equal(await guard.evaluate(async () => (await window.sb?.from('kyr').select('flat_id'))?.data?.length ?? 0), 0);

  // --- backup: one file with every table, counts match the database
  await admin.goto(APP + '#/admin/settings');
  const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('text=Download backup')]);
  await toast(admin, 'Backup saved');
  const backup = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
  assert.match(dl.suggestedFilename(), /^vgn-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const tables = sql(`select string_agg(table_name, ',' order by table_name) from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name <> 'push_subs'`).split(',');
  assert.deepEqual(Object.keys(backup.data).sort(), tables, 'every table in the backup');
  for (const t of tables) assert.equal(backup.data[t].length, Number(sql(`select count(*) from ${t}`)), `backup rows: ${t}`);
  await admin.waitForSelector('text=Last backup from this phone: 20');

  // --- offline: resident car out with no internet, syncs when back
  await guard.goto(APP + '#/gate'); await guard.waitForSelector('#gq');
  await guard.context().setOffline(true);
  await guard.fill('#gq', 'AB1234');
  await guard.click('.hit [data-dir=out]');
  await toast(guard, 'Saved offline');
  await guard.context().setOffline(false);
  await guard.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 20 && sql(`select count(*) from gate_log where plate='MH12AB1234' and status='inside'`) !== '0'; i++) await guard.waitForTimeout(250);
  assert.equal(sql(`select count(*) from gate_log where plate='MH12AB1234' and status='inside'`), '0', 'offline exit synced');

  await browser.close();
  if (errors.length) { console.error('Browser errors:\n' + errors.join('\n')); process.exit(1); }
  console.log('E2E PASSED');
})().catch(async (e) => { console.error(e); console.error(errors.join('\n')); process.exit(1); });
