// Accounts ledger (maintenance received + cheques paid + manual entries) and AMC / contracts with reminders.
import { sb, S, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, chip, empty, money, fmtDate, uploadPhoto, loadPhotos, downloadCsv, all } from './core.js';
import { monthName } from './resident.js';

const canAdd = () => ['admin', 'treasurer'].includes(S.me.role);
const allowed = () => ['admin', 'committee', 'treasurer'].includes(S.me.role);
export const localDate = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addMonths = (ym, n) => { const d = new Date(`${ym}-01T00:00:00`); d.setMonth(d.getMonth() + n); return localDate(d).slice(0, 7); };
const INCOME = ['Bank interest', 'Hall / clubhouse booking', 'Penalty / late fee', 'Sale of scrap', 'Donation', 'Other income'];
const EXPENSE = ['Bank charges', 'Petty cash', 'Salary (cash)', 'Electricity', 'Water tanker', 'Repairs', 'Other expense'];
const SRC = { bill: 'Maintenance', cheque: 'Cheque', manual: 'Manual entry' };

export async function ledger(el, tab) {
  if (!allowed()) { el.innerHTML = html`${empty('rupee', 'EC, Treasurer and admin only')}`; return; }
  if (tab !== 'year') tab = 'month';
  el.innerHTML = html`<div class="page-head"><h2>Accounts ledger</h2>${canAdd() ? html`<button class="btn primary" data-act="add">${icon('plus')}Entry</button>` : ''}</div>
    <div class="pills"><a href="#/ledger/month" class="${tab === 'month' ? 'on' : ''}">Month</a><a href="#/ledger/year" class="${tab === 'year' ? 'on' : ''}">Financial year</a></div>
    ${S.settings.opening_date ? '' : html`<p class="banner warn">Set the opening bank balance in Admin → Settings so the balance is correct.</p>`}<div id="pane"></div>`;
  const pane = el.querySelector('#pane');
  const reload = () => ledger(el, tab);
  on(el.querySelector('.page-head'), { add: () => addEntry(reload) });
  await (tab === 'year' ? yearPane(pane) : monthPane(pane, reload));
}

async function monthPane(el, reload) {
  const month = localStorage.getItem('lg-month') || localDate().slice(0, 7);
  const next = addMonths(month, 1);
  const [opening, rows] = await Promise.all([
    q(sb.rpc('ledger_balance', { p_before: `${month}-01` })),
    q(sb.from('ledger').select('*').gte('entry_date', `${month}-01`).lt('entry_date', `${next}-01`).order('entry_date').order('source')),
  ]);
  const total = (k) => rows.filter((r) => r.kind === k).reduce((t, r) => t + Number(r.amount), 0);
  const inc = total('income'), exp = total('expense');
  const cats = (k) => Object.entries(rows.filter((r) => r.kind === k).reduce((a, r) => ({ ...a, [r.category]: (a[r.category] || 0) + Number(r.amount) }), {})).sort((a, b) => b[1] - a[1]);
  el.innerHTML = html`<div class="card filters"><label class="field grow"><span>Month</span><input type="month" id="mon" value="${month}"></label></div>
    <div class="stats"><div class="stat"><b>${money(opening)}</b><span>Opening balance</span></div><div class="stat ok"><b>${money(inc)}</b><span>Received</span></div></div>
    <div class="stats"><div class="stat bad"><b>${money(exp)}</b><span>Paid out</span></div><div class="stat ${Number(opening) + inc - exp < 0 ? 'bad' : ''}"><b>${money(Number(opening) + inc - exp)}</b><span>Closing balance</span></div></div>
    ${rows.length ? html`<div class="grid2"><div class="card"><h3>Received</h3>${cats('income').map(([c, n]) => html`<div class="kv"><span>${c}</span><b>${money(n)}</b></div>`)}${cats('income').length ? '' : html`<p class="sub">Nothing</p>`}</div>
      <div class="card"><h3>Paid out</h3>${cats('expense').map(([c, n]) => html`<div class="kv"><span>${c}</span><b>${money(n)}</b></div>`)}${cats('expense').length ? '' : html`<p class="sub">Nothing</p>`}</div></div>` : ''}
    <div class="page-head"><h3 class="section">${monthName(month)} · ${rows.length} entries</h3><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="card list">${rows.length ? rows.map((r, i) => html`<div class="row" ${r.source === 'manual' ? html`data-act="open" data-i="${i}"` : ''}>
      <div class="avatar ${r.kind === 'income' ? 'ok-bg' : 'bad-bg'}">${icon(r.kind === 'income' ? 'in' : 'out')}</div>
      <div class="grow"><div class="title">${r.category}</div><div class="sub">${fmtDate(r.entry_date)} · ${[r.note, r.ref].filter(Boolean).join(' · ')}</div>
        <div class="sub">${SRC[r.source]}${r.added_by ? ` by ${r.added_by}` : ''}${r.source === 'manual' ? ` · ${r.mode}` : ''}</div></div>
      <div class="end"><b class="${r.kind === 'income' ? 'ok-text' : 'bad-text'}">${r.kind === 'income' ? '+' : '−'}${money(r.amount)}</b></div></div>`) : empty('rupee', 'No money in or out this month')}</div>
    <p class="sub">Received = maintenance marked paid + manual income. Paid out = cheques (not cancelled) + manual expenses. Balance covers bank and cash together.</p>`;
  el.querySelector('#mon').onchange = (e) => { localStorage.setItem('lg-month', e.target.value); monthPane(el, reload); };
  on(el, {
    csv: () => downloadCsv(`ledger-${month}.csv`, [['Date', 'In/Out', 'Category', 'Amount', 'Details', 'Reference', 'Source', 'Mode', 'Added by'],
      ['', '', 'Opening balance', opening, '', '', '', '', ''],
      ...rows.map((r) => [r.entry_date, r.kind === 'income' ? 'In' : 'Out', r.category, r.amount, r.note, r.ref, SRC[r.source], r.mode, r.added_by]),
      ['', '', 'Closing balance', (Number(opening) + inc - exp).toFixed(2), '', '', '', '', '']]),
    open: ({ i }) => {
      const r = rows[Number(i)];
      const p = sheet(html`<h2>${r.category}</h2><p class="muted">${fmtDate(r.entry_date)} · ${r.kind === 'income' ? 'Received' : 'Paid'} by ${r.mode}</p>
        <div class="card hero"><div class="big-num">${money(r.amount)}</div><div class="sub">${[r.note, r.ref].filter(Boolean).join(' · ')}</div></div>
        <p class="sub">Added by ${r.added_by || '—'}. Entries can't be edited: delete and add again to correct one.</p>
        <button class="btn danger-ghost" data-act="del">${icon('trash')}Delete entry</button>`);
      on(p, {
        del: async () => {
          if (!await confirmSheet('Delete this entry?', 'Admins can delete any entry; others only their own within a day.', 'Delete', 'danger')) return;
          const { data } = await sb.from('ledger_entries').delete().eq('id', r.id).select('id');
          if (!data?.length) return toast('You are not allowed to delete this entry', 'bad');
          p.close(); toast('Entry deleted'); reload();
        },
      });
    },
  });
}

async function yearPane(el) {
  const now = new Date();
  const fy = Number(localStorage.getItem('lg-fy')) || (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1); // Apr–Mar
  const [opening, rows] = await Promise.all([
    q(sb.rpc('ledger_balance', { p_before: `${fy}-04-01` })),
    all(() => sb.from('ledger').select('entry_date, kind, amount').gte('entry_date', `${fy}-04-01`).lt('entry_date', `${fy + 1}-04-01`).order('entry_date').order('source').order('id')),
  ]);
  let bal = Number(opening);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(`${fy}-04`, i)).map((m) => {
    const mine = rows.filter((r) => r.entry_date.startsWith(m));
    const inc = mine.filter((r) => r.kind === 'income').reduce((t, r) => t + Number(r.amount), 0);
    const exp = mine.filter((r) => r.kind === 'expense').reduce((t, r) => t + Number(r.amount), 0);
    bal += inc - exp;
    return { m, inc, exp, bal };
  });
  el.innerHTML = html`<div class="card filters"><label class="field grow"><span>Financial year</span><select id="fy">${[0, 1, 2, 3].map((k) => now.getFullYear() - k).map((y) => html`<option value="${y}" ${y === fy ? 'selected' : ''}>Apr ${y} – Mar ${y + 1}</option>`)}</select></label></div>
    <div class="stats"><div class="stat"><b>${money(opening)}</b><span>Opening · 1 Apr ${fy}</span></div><div class="stat"><b>${money(bal)}</b><span>Closing · 31 Mar ${fy + 1}</span></div></div>
    <div class="page-head"><h3 class="section">Month by month</h3><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="card"><table class="tbl"><thead><tr><th>Month</th><th>Received</th><th>Paid out</th><th>Balance</th></tr></thead>
      <tbody>${months.map((x) => html`<tr><td>${monthName(x.m)}</td><td class="ok-text">${money(x.inc)}</td><td class="bad-text">${money(x.exp)}</td><td><b>${money(x.bal)}</b></td></tr>`)}</tbody>
      <tfoot><tr><th>Total</th><th class="ok-text">${money(months.reduce((t, x) => t + x.inc, 0))}</th><th class="bad-text">${money(months.reduce((t, x) => t + x.exp, 0))}</th><th></th></tr></tfoot></table></div>`;
  el.querySelector('#fy').onchange = (e) => { localStorage.setItem('lg-fy', e.target.value); yearPane(el); };
  on(el, { csv: () => downloadCsv(`ledger-FY${fy}-${String(fy + 1).slice(2)}.csv`, [['Month', 'Received', 'Paid out', 'Closing balance'], ...months.map((x) => [monthName(x.m), x.inc, x.exp, x.bal.toFixed(2)])]) });
}

function addEntry(reload) {
  const p = sheet(html`<h2>Add ledger entry</h2>
    <p class="sub">For money that isn't a maintenance payment or a cheque. Vendor bills should go through Invoices so EC approves them.</p><form class="stack">
    <div class="seg"><label><input type="radio" name="kind" value="income" checked><span>Money received</span></label><label><input type="radio" name="kind" value="expense"><span>Money paid</span></label></div>
    <div class="grid2"><label class="field"><span>Date</span><input name="entry_date" type="date" required value="${localDate()}"></label>
    <label class="field"><span>Amount (₹)</span><input name="amount" type="number" step="0.01" min="0.01" required inputmode="decimal"></label>
    <label class="field"><span>Category</span><input name="category" required list="cats"><datalist id="cats"></datalist></label>
    <label class="field"><span>Mode</span><select name="mode"><option value="bank">Bank</option><option value="upi">UPI</option><option value="cash">Cash</option></select></label></div>
    <label class="field"><span>Receipt / voucher / UTR no.</span><input name="ref"></label>
    <label class="field"><span>Details</span><input name="note" placeholder="e.g. FD interest Q3, Hall booking B-204"></label>
    <button class="btn primary big" type="submit">Save entry</button></form>`);
  const form = p.querySelector('form');
  const cats = () => { p.querySelector('#cats').innerHTML = (form.kind.value === 'income' ? INCOME : EXPENSE).map((c) => `<option value="${c}">`).join(''); };
  form.onchange = cats; cats();
  onSubmit(form, async (v) => {
    await q(sb.from('ledger_entries').insert({ kind: v.kind, entry_date: v.entry_date, amount: Number(v.amount), category: v.category.trim(), mode: v.mode, ref: v.ref.trim() || null, note: v.note.trim() || null }));
    p.close(); toast('Entry saved', 'ok'); reload();
  });
}

// ---------------------------------------------------------------- contracts / AMC

const SERVICES = ['Lift AMC', 'Generator (DG) AMC', 'Fire safety', 'STP operation', 'Pest control', 'CCTV', 'Water tank cleaning', 'Intercom', 'Gym equipment', 'Security agency', 'Housekeeping agency', 'Insurance'];
const daysTo = (d) => d ? Math.round((new Date(`${d}T00:00:00`) - new Date(`${localDate()}T00:00:00`)) / 86400000) : null;
const SERVICE_WARN = 7; // days ahead to remind about a service visit

// Reminders for the banner and the list: contract ending within its reminder window, or a service visit due soon.
export function dueItems(list) {
  return list.filter((c) => c.active).flatMap((c) => {
    const out = [], e = daysTo(c.end_date), s = daysTo(c.next_service);
    if (e <= c.remind_days) out.push({ c, text: e < 0 ? `${c.service} expired ${-e} day${e === -1 ? '' : 's'} ago` : e === 0 ? `${c.service} expires today` : `${c.service} expires in ${e} day${e === 1 ? '' : 's'}`, bad: e < 0 });
    if (s !== null && s <= SERVICE_WARN) out.push({ c, text: s < 0 ? `${c.service} service overdue by ${-s} day${s === -1 ? '' : 's'}` : s === 0 ? `${c.service} service today` : `${c.service} service in ${s} day${s === 1 ? '' : 's'}`, bad: s < 0 });
    return out;
  });
}

export async function contracts(el, tab) {
  if (!allowed()) { el.innerHTML = html`${empty('wrench', 'EC, Treasurer and admin only')}`; return; }
  const all = await q(sb.from('contracts').select('*').order('end_date'));
  const list = all.filter((c) => (tab === 'past') !== c.active);
  const due = dueItems(all);
  const reload = () => contracts(el, tab).then(() => loadPhotos(el));
  el.innerHTML = html`<div class="page-head"><h2>AMC &amp; contracts</h2><button class="btn primary" data-act="edit">${icon('plus')}Contract</button></div>
    ${due.length ? html`<div class="card list">${due.map((d) => html`<div class="row" data-act="open" data-id="${d.c.id}"><div class="avatar ${d.bad ? 'bad-bg' : 'warn-bg'}">${icon('alert')}</div><div class="grow"><div class="title">${d.text}</div><div class="sub">${d.c.vendor}</div></div>${icon('chevron')}</div>`)}</div>` : ''}
    <div class="pills"><a href="#/contracts" class="${tab !== 'past' ? 'on' : ''}">Active</a><a href="#/contracts/past" class="${tab === 'past' ? 'on' : ''}">Past</a></div>
    <div class="card list">${list.length ? list.map((c) => {
      const e = daysTo(c.end_date);
      return html`<div class="row" data-act="open" data-id="${c.id}"><div class="avatar">${icon('wrench')}</div>
        <div class="grow"><div class="title">${c.service}</div><div class="sub">${c.vendor}${c.amount ? ` · ${money(c.amount)}` : ''}</div>
          <div class="sub">Till ${fmtDate(c.end_date)}${c.next_service ? ` · Next service ${fmtDate(c.next_service)}` : ''}</div></div>
        <div class="end">${!c.active ? chip('Ended', '') : e < 0 ? chip('Expired', 'bad') : e <= c.remind_days ? chip(`${e} days left`, 'warn') : chip('Active', 'ok')}</div></div>`;
    }) : empty('wrench', tab === 'past' ? 'No past contracts' : 'Add your lift, generator, fire safety and other AMCs')}</div>`;
  on(el, {
    edit: () => editContract(null, reload),
    open: ({ id }) => openContract(all.find((c) => c.id === Number(id)), reload),
  });
}

function openContract(c, reload) {
  const pdf = c.file?.endsWith('.pdf');
  const p = sheet(html`<h2>${c.service}</h2><p class="muted">${c.vendor}${c.amount ? ` · ${money(c.amount)}` : ''}</p>
    <div class="card"><div class="kv"><span>Period</span><b>${c.start_date ? `${fmtDate(c.start_date)} – ` : 'Till '}${fmtDate(c.end_date)}</b></div>
      <div class="kv"><span>Next service</span><b>${c.next_service ? fmtDate(c.next_service) : '—'}</b></div>
      <div class="kv"><span>Remind before expiry</span><b>${c.remind_days} days</b></div></div>
    ${c.note ? html`<p class="pre">${c.note}</p>` : ''}
    ${c.file ? pdf ? html`<a class="btn ghost" id="pdf" target="_blank" rel="noopener">${icon('list')}Open contract PDF</a>` : html`<img class="photo-lg" data-photo="${c.file}" alt="Contract">` : ''}
    ${c.active ? html`<form class="card stack" id="svc"><label class="field"><span>Service done? Set the next visit</span><input type="date" name="next" required value="${c.next_service || ''}"></label><button class="btn ok" type="submit">${icon('check')}Save next service</button></form>` : ''}
    <div class="row-btns">${c.phone ? html`<a class="btn ghost" href="tel:${c.phone}">${icon('phone')}Call vendor</a>` : ''}<button class="btn ghost" data-act="edit">Edit</button></div>
    ${c.active ? html`<div class="row-btns"><button class="btn danger-ghost" data-act="end">End contract</button><button class="btn primary" data-act="renew">Renew</button></div>` : ''}`);
  loadPhotos(p);
  if (pdf) sb.storage.from('photos').createSignedUrl(c.file, 3600).then(({ data }) => { if (data) p.querySelector('#pdf').href = data.signedUrl; });
  const svc = p.querySelector('#svc');
  if (svc) onSubmit(svc, async (v) => { await q(sb.from('contracts').update({ next_service: v.next }).eq('id', c.id)); p.close(); toast('Next service saved', 'ok'); reload(); });
  on(p, {
    edit: () => { p.close(); editContract(c, reload); },
    end: async () => { if (await confirmSheet('End this contract?', 'It moves to Past and stops reminding.', 'End contract', 'danger')) { await q(sb.from('contracts').update({ active: false }).eq('id', c.id)); p.close(); reload(); } },
    renew: () => {
      // new period starts the day after the old one ends, same length (default one year)
      const start = new Date(`${c.end_date}T00:00:00`); start.setDate(start.getDate() + 1);
      const end = new Date(start); end.setFullYear(end.getFullYear() + 1); end.setDate(end.getDate() - 1);
      p.close();
      editContract({ ...c, id: null, start_date: localDate(start), end_date: localDate(end), file: null, renewOf: c.id }, reload);
    },
  });
}

function editContract(c, reload) {
  const p = sheet(html`<h2>${c?.renewOf ? 'Renew contract' : c?.id ? 'Edit contract' : 'Add contract'}</h2><form class="stack">
    <div class="grid2"><label class="field"><span>Service</span><input name="service" required list="svcs" value="${c?.service || ''}"><datalist id="svcs">${SERVICES.map((s) => html`<option value="${s}">`)}</datalist></label>
    <label class="field"><span>Vendor</span><input name="vendor" required value="${c?.vendor || ''}"></label>
    <label class="field"><span>Vendor phone</span><input name="phone" type="tel" value="${c?.phone || ''}"></label>
    <label class="field"><span>Amount (₹)</span><input name="amount" type="number" step="0.01" min="0" value="${c?.amount || ''}"></label>
    <label class="field"><span>Start date</span><input name="start_date" type="date" value="${c?.start_date || ''}"></label>
    <label class="field"><span>End date</span><input name="end_date" type="date" required value="${c?.end_date || ''}"></label>
    <label class="field"><span>Next service visit</span><input name="next_service" type="date" value="${c?.next_service || ''}"></label>
    <label class="field"><span>Remind before expiry (days)</span><input name="remind_days" type="number" min="1" max="180" value="${c?.remind_days || 30}"></label></div>
    <label class="field"><span>Notes</span><input name="note" value="${c?.note || ''}" placeholder="e.g. 4 visits a year, includes spares"></label>
    <label class="photo-pick"><input type="file" name="file" accept="image/*,application/pdf">${icon('scan')}<span>${c?.file ? 'Replace contract copy' : 'Attach contract copy (photo or PDF)'}</span></label>
    <button class="btn primary big" type="submit">Save</button></form>`);
  const form = p.querySelector('form');
  form.file.onchange = () => { p.querySelector('.photo-pick span').textContent = `✓ ${form.file.files[0]?.name || 'File added'}`; };
  onSubmit(form, async (v) => {
    if (v.start_date && v.start_date > v.end_date) return toast('End date must be after the start date', 'bad');
    const row = { service: v.service.trim(), vendor: v.vendor.trim(), phone: v.phone.trim() || null, amount: v.amount ? Number(v.amount) : null, start_date: v.start_date || null,
      end_date: v.end_date, next_service: v.next_service || null, remind_days: Number(v.remind_days) || 30, note: v.note.trim() || null };
    const file = await uploadPhoto(form.file.files[0], 'invoices');
    if (file) row.file = file;
    if (c?.id) await q(sb.from('contracts').update(row).eq('id', c.id));
    else await q(sb.from('contracts').insert(row));
    if (c?.renewOf) await q(sb.from('contracts').update({ active: false }).eq('id', c.renewOf));
    p.close(); toast(c?.renewOf ? 'Contract renewed' : 'Contract saved', 'ok'); reload();
  });
}
