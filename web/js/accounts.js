// Vendor invoices with online EC approval, and signed cheques tagged to approved invoices.
// The rules (approvals needed, no self-approval, locked once approved, one vendor per cheque)
// are enforced in the database; this screen only shows what each role may do.
import { sb, S, html, icon, toast, sheet, confirmSheet, on, q, onSubmit, chip, empty, money, fmtDate, uploadPhoto, loadPhotos, downloadCsv, notify } from './core.js';
import { monthName } from './resident.js';

const CATS = ['Security', 'Housekeeping', 'STP / water', 'Electricity', 'Lift AMC', 'Generator / diesel', 'Repairs', 'Gardening', 'Salary', 'Office / admin', 'Other'];
const ST = { pending: ['Waiting approval', 'warn'], approved: ['Approved · to pay', 'brand'], rejected: ['Rejected', 'bad'], paid: ['Paid', 'ok'] };
const CQ = { issued: ['Issued', 'warn'], cleared: ['Cleared', 'ok'], cancelled: ['Cancelled', 'bad'] };
const SEL = '*, members!invoices_created_by_fkey(name), invoice_reviews(approve, note, member_id, created_at, members(name)), cheques(cheque_no, bank, cheque_date, status)';
const isEC = () => ['admin', 'committee'].includes(S.me.role);
const canPay = () => ['admin', 'treasurer'].includes(S.me.role);
const sum = (l) => l.reduce((t, i) => t + Number(i.amount), 0);

export async function invoices(el, tab) {
  if (!['admin', 'committee', 'treasurer'].includes(S.me.role)) { el.innerHTML = html`${empty('rupee', 'EC, Treasurer and admin only')}`; return; }
  const open = await q(sb.from('invoices').select(SEL).in('status', ['pending', 'approved']).order('invoice_date'));
  const pending = open.filter((i) => i.status === 'pending');
  const toPay = open.filter((i) => i.status === 'approved');
  const tabs = [['review', 'To approve', pending.length], ['pay', 'To pay', toPay.length], ['history', 'History'], ['cheques', 'Cheques']];
  if (!tabs.some(([t]) => t === tab)) tab = canPay() && !isEC() ? 'pay' : 'review';
  el.innerHTML = html`<div class="page-head"><h2>Invoices &amp; cheques</h2><button class="btn primary" data-act="add">${icon('plus')}Invoice</button></div>
    <div class="stats"><div class="stat ${pending.length ? 'warn' : ''}"><b>${money(sum(pending))}</b><span>${pending.length} waiting approval</span></div>
      <div class="stat"><b>${money(sum(toPay))}</b><span>${toPay.length} approved, to pay</span></div></div>
    <div class="pills scroll">${tabs.map(([t, l, n]) => html`<a href="#/invoices/${t}" class="${t === tab ? 'on' : ''}">${l}${n ? html` <span class="count">${n}</span>` : ''}</a>`)}</div>
    <div id="pane"></div>`;
  const pane = el.querySelector('#pane');
  const reload = () => invoices(el, tab).then(() => loadPhotos(el));
  on(el.querySelector('.page-head'), { add: () => editInvoice(null, reload) });
  if (tab === 'review') listPane(pane, pending, 'Nothing waiting for approval', reload);
  if (tab === 'pay') payPane(pane, toPay, reload);
  if (tab === 'history') await historyPane(pane, reload);
  if (tab === 'cheques') await chequesPane(pane);
}

// ---------------------------------------------------------------- lists

const approvals = (i) => (i.invoice_reviews || []).filter((r) => r.approve).length;
const invRow = (i, pick = '') => html`<div class="row" data-act="open" data-id="${i.id}">${pick}
  <div class="avatar">${icon('rupee')}</div>
  <div class="grow"><div class="title">${i.vendor}</div>
    <div class="sub">${i.category}${i.invoice_no ? ` · #${i.invoice_no}` : ''} · ${fmtDate(i.invoice_date)}</div>
    <div class="sub">${i.status === 'pending' ? `${approvals(i)} of ${S.settings.invoice_approvals ?? 2} approvals` : ''}${i.cheques ? `Cheque ${i.cheques.cheque_no} · ${i.cheques.bank}` : ''}</div></div>
  <div class="end"><b>${money(i.amount)}</b>${chip(...ST[i.status])}</div></div>`;

function listPane(el, list, none, reload) {
  el.innerHTML = html`<div class="card list">${list.length ? list.map((i) => invRow(i)) : empty('check', none)}</div>`;
  on(el, { open: ({ id }) => openInvoice(list.find((i) => i.id === Number(id)), reload) });
}

function payPane(el, list, reload) {
  el.innerHTML = html`${canPay() ? html`<p class="sub">Tick the approved invoices one cheque pays (same vendor), then record the signed cheque.</p>` : ''}
    <div class="card list">${list.length ? list.map((i) => invRow(i, canPay() ? html`<input type="checkbox" class="pick" value="${i.id}" aria-label="Select" onclick="event.stopPropagation()">` : '')) : empty('check', 'No approved invoices waiting for payment')}</div>
    ${canPay() && list.length ? html`<button class="btn primary big" data-act="cheque">${icon('check')}Record cheque for selected</button>` : ''}`;
  on(el, {
    open: ({ id }) => openInvoice(list.find((i) => i.id === Number(id)), reload),
    cheque: () => {
      const picked = [...el.querySelectorAll('.pick:checked')].map((c) => list.find((i) => i.id === Number(c.value)));
      if (!picked.length) return toast('Tick at least one invoice', 'bad');
      if (new Set(picked.map((i) => i.vendor.toLowerCase())).size > 1) return toast('One cheque can only pay one vendor', 'bad');
      chequeForm(picked, reload);
    },
  });
}

async function historyPane(el, reload) {
  const month = localStorage.getItem('inv-month') || new Date().toISOString().slice(0, 7);
  const to = new Date(`${month}-01T00:00:00`); to.setMonth(to.getMonth() + 1);
  const list = await q(sb.from('invoices').select(SEL).gte('invoice_date', `${month}-01`).lt('invoice_date', to.toISOString().slice(0, 10)).order('invoice_date', { ascending: false }));
  const paid = list.filter((i) => i.status === 'paid');
  const byCat = Object.entries(paid.reduce((a, i) => ({ ...a, [i.category]: (a[i.category] || 0) + Number(i.amount) }), {})).sort((a, b) => b[1] - a[1]);
  el.innerHTML = html`<div class="card filters"><label class="field grow"><span>Invoice month</span><input type="month" id="mon" value="${month}"></label></div>
    <div class="stats"><div class="stat ok"><b>${money(sum(paid))}</b><span>Paid · ${monthName(month)}</span></div>${byCat.slice(0, 2).map(([c, n]) => html`<div class="stat"><b>${money(n)}</b><span>${c}</span></div>`)}</div>
    <div class="page-head"><h3 class="section">${list.length} invoice${list.length === 1 ? '' : 's'}</h3><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="card list">${list.length ? list.map((i) => invRow(i)) : empty('rupee', 'No invoices this month')}</div>`;
  el.querySelector('#mon').onchange = (e) => { localStorage.setItem('inv-month', e.target.value); historyPane(el, reload); };
  on(el, {
    open: ({ id }) => openInvoice(list.find((i) => i.id === Number(id)), reload),
    csv: () => downloadCsv(`invoices-${month}.csv`, [['Invoice date', 'Vendor', 'Invoice no', 'Category', 'Amount', 'Status', 'Approved by', 'Cheque no', 'Bank', 'Cheque date', 'Cheque status', 'Added by'],
      ...list.map((i) => [i.invoice_date, i.vendor, i.invoice_no, i.category, i.amount, i.status, (i.invoice_reviews || []).filter((r) => r.approve).map((r) => r.members?.name).join('; '),
        i.cheques?.cheque_no, i.cheques?.bank, i.cheques?.cheque_date, i.cheques?.status, i.members?.name])]),
  });
}

async function chequesPane(el) {
  const list = await q(sb.from('cheques').select('*, invoices(id, vendor, invoice_no, amount, invoice_date)').order('created_at', { ascending: false }).limit(300));
  el.innerHTML = html`<div class="card filters"><input id="cq" type="search" placeholder="Search cheque no. or payee"></div><div class="card list" id="crows"></div>`;
  const draw = (t = '') => {
    const rows = list.filter((c) => !t || `${c.cheque_no} ${c.payee}`.toLowerCase().includes(t));
    el.querySelector('#crows').innerHTML = rows.length ? html`${rows.map((c) => html`<div class="row" data-act="open" data-id="${c.id}">
      <div class="avatar">${icon('ticket')}</div>
      <div class="grow"><div class="title">${c.payee}</div><div class="sub">Cheque <b>${c.cheque_no}</b> · ${c.bank} · ${fmtDate(c.cheque_date)}</div>
        <div class="sub">${c.invoices.length} invoice${c.invoices.length === 1 ? '' : 's'}${c.signatories ? ` · Signed: ${c.signatories}` : ''}</div></div>
      <div class="end"><b>${money(c.amount)}</b>${chip(...CQ[c.status])}</div></div>`)}` : html`${empty('ticket', 'No cheques yet')}`;
  };
  el.querySelector('#cq').oninput = (e) => draw(e.target.value.trim().toLowerCase());
  draw();
  on(el, {
    open: ({ id }) => {
      const c = list.find((x) => x.id === Number(id));
      const p = sheet(html`<h2>Cheque ${c.cheque_no}</h2><p class="muted">${c.bank} · ${fmtDate(c.cheque_date)} · ${chip(...CQ[c.status])}</p>
        <div class="card hero"><div class="sub">Pay ${c.payee}</div><div class="big-num">${money(c.amount)}</div><div class="sub">${c.signatories ? `Signed by ${c.signatories}` : ''}${c.cleared_on ? ` · Cleared ${fmtDate(c.cleared_on)}` : ''}</div></div>
        <h3 class="section">Invoices on this cheque</h3>
        <div class="list">${c.invoices.map((i) => html`<div class="row"><div class="grow"><div class="title">${i.invoice_no ? `#${i.invoice_no}` : 'No number'}</div><div class="sub">${fmtDate(i.invoice_date)}</div></div><b>${money(i.amount)}</b></div>`)}</div>
        ${canPay() && c.status === 'issued' ? html`<div class="row-btns"><button class="btn danger-ghost" data-act="cancel">Cancel cheque</button><button class="btn ok" data-act="clear">${icon('check')}Cleared by bank</button></div>` : ''}`);
      on(p, {
        clear: async () => { await q(sb.rpc('set_cheque_status', { p_id: c.id, p_status: 'cleared' })); p.close(); toast('Marked cleared', 'ok'); chequesPane(el); },
        cancel: async () => {
          if (!await confirmSheet('Cancel this cheque?', 'Its invoices go back to "To pay". The cheque number cannot be used again.', 'Cancel cheque', 'danger')) return;
          await q(sb.rpc('set_cheque_status', { p_id: c.id, p_status: 'cancelled' })); p.close(); toast('Cheque cancelled'); chequesPane(el);
        },
      });
    },
  });
}

// ---------------------------------------------------------------- one invoice

async function openInvoice(i, reload) {
  const need = S.settings.invoice_approvals ?? 2;
  const mine = (i.invoice_reviews || []).find((r) => r.member_id === S.me.id);
  const canReview = isEC() && i.status === 'pending' && i.created_by !== S.me.id;
  const canEdit = i.status === 'pending' && (i.created_by === S.me.id || S.me.role === 'admin');
  const canDelete = ['pending', 'rejected'].includes(i.status) && (i.created_by === S.me.id || S.me.role === 'admin');
  const pdf = i.file?.endsWith('.pdf');
  const p = sheet(html`<h2>${i.vendor}</h2><p class="muted">${i.category}${i.invoice_no ? ` · Invoice #${i.invoice_no}` : ''} · ${fmtDate(i.invoice_date)}</p>
    <div class="card hero"><div class="sub">Amount</div><div class="big-num">${money(i.amount)}</div><div class="sub">${ST[i.status][0]}</div></div>
    ${i.description ? html`<p class="pre">${i.description}</p>` : ''}
    ${i.file ? pdf ? html`<a class="btn ghost" id="pdf" target="_blank" rel="noopener">${icon('list')}Open invoice PDF</a>` : html`<img class="photo-lg" data-photo="${i.file}" alt="Invoice">` : html`<p class="banner warn">No invoice copy attached.</p>`}
    <p class="sub">Added by ${i.members?.name || '—'} on ${fmtDate(i.created_at)}</p>
    <h3 class="section">Approvals · ${approvals(i)} of ${need}</h3>
    <div class="list">${(i.invoice_reviews || []).length ? i.invoice_reviews.map((r) => html`<div class="row"><div class="avatar ${r.approve ? 'ok-bg' : 'bad-bg'}">${icon(r.approve ? 'check' : 'x')}</div>
      <div class="grow"><div class="title">${r.members?.name || 'EC member'}</div><div class="sub">${r.approve ? 'Approved' : 'Rejected'} · ${fmtDate(r.created_at)}${r.note ? ` · ${r.note}` : ''}</div></div></div>`) : empty('clock', 'No one has reviewed it yet')}</div>
    ${i.cheques ? html`<p class="banner">Paid by cheque <b>${i.cheques.cheque_no}</b> · ${i.cheques.bank} · ${fmtDate(i.cheques.cheque_date)} · ${CQ[i.cheques.status][0]}</p>` : ''}
    ${canReview ? html`<form class="stack" id="rv"><label class="field"><span>Note ${mine ? `(you ${mine.approve ? 'approved' : 'rejected'} it)` : ''}</span><input name="note" placeholder="Required if rejecting"></label>
      <div class="row-btns"><button class="btn danger" type="button" data-act="reject">${icon('x')}Reject</button><button class="btn ok" type="button" data-act="approve">${icon('check')}Approve</button></div></form>`
      : isEC() && i.status === 'pending' ? html`<p class="sub">You added this invoice, so other EC members approve it.</p>` : ''}
    ${canEdit || canDelete ? html`<div class="row-btns">${canDelete ? html`<button class="btn danger-ghost" data-act="del">${icon('trash')}Delete</button>` : ''}${canEdit ? html`<button class="btn ghost" data-act="edit">Correct details</button>` : ''}</div>` : ''}`);
  loadPhotos(p);
  if (pdf) sb.storage.from('photos').createSignedUrl(i.file, 3600).then(({ data }) => { if (data) p.querySelector('#pdf').href = data.signedUrl; });
  const review = async (approve) => {
    const r = await q(sb.rpc('review_invoice', { p_id: i.id, p_approve: approve, p_note: p.querySelector('#rv input[name=note]').value }));
    p.close(); toast(r === 'approved' ? 'Approved. Ready for the cheque.' : r === 'rejected' ? 'Invoice rejected' : 'Your approval is saved', r === 'rejected' ? '' : 'ok'); reload();
  };
  on(p, {
    approve: () => review(true),
    reject: () => review(false),
    edit: () => { p.close(); editInvoice(i, reload); },
    del: async () => { if (await confirmSheet('Delete this invoice?', 'This cannot be undone.', 'Delete', 'danger')) { await q(sb.from('invoices').delete().eq('id', i.id)); p.close(); reload(); } },
  });
}

async function editInvoice(i, reload) {
  const vendors = [...new Set((await q(sb.from('invoices').select('vendor').order('created_at', { ascending: false }).limit(300))).map((v) => v.vendor))];
  const p = sheet(html`<h2>${i ? 'Correct invoice' : 'Add invoice'}</h2>
    ${i ? html`<p class="banner warn">Changing the details clears the approvals given so far.</p>` : ''}<form class="stack">
    <label class="field"><span>Vendor / payee</span><input name="vendor" required list="vendors" value="${i?.vendor || ''}"><datalist id="vendors">${vendors.map((v) => html`<option value="${v}">`)}</datalist></label>
    <div class="grid2"><label class="field"><span>Invoice no.</span><input name="invoice_no" value="${i?.invoice_no || ''}"></label>
    <label class="field"><span>Invoice date</span><input name="invoice_date" type="date" required value="${i?.invoice_date || new Date().toISOString().slice(0, 10)}"></label>
    <label class="field"><span>Amount (₹)</span><input name="amount" type="number" step="0.01" min="0.01" required inputmode="decimal" value="${i?.amount || ''}"></label>
    <label class="field"><span>Category</span><select name="category">${CATS.map((c) => html`<option ${c === i?.category ? 'selected' : ''}>${c}</option>`)}</select></label></div>
    <label class="field"><span>Details</span><textarea name="description" rows="2" placeholder="What is this for?">${i?.description || ''}</textarea></label>
    <label class="photo-pick"><input type="file" name="file" accept="image/*,application/pdf">${icon('scan')}<span>${i?.file ? 'Replace invoice copy' : 'Attach invoice (photo or PDF)'}</span></label>
    <button class="btn primary big" type="submit">${i ? 'Save' : 'Send for EC approval'}</button></form>`);
  const form = p.querySelector('form');
  form.file.onchange = () => { p.querySelector('.photo-pick span').textContent = `✓ ${form.file.files[0]?.name || 'File added'}`; };
  onSubmit(form, async (v) => {
    const row = { vendor: v.vendor.trim(), invoice_no: v.invoice_no.trim() || null, invoice_date: v.invoice_date, amount: Number(v.amount), category: v.category, description: v.description.trim() || null };
    const file = await uploadPhoto(form.file.files[0], 'invoices');
    if (file) row.file = file;
    if (i) await q(sb.from('invoices').update(row).eq('id', i.id));
    else notify('invoice', (await q(sb.from('invoices').insert(row).select('id').single())).id);
    p.close(); toast(i ? 'Invoice updated' : 'Sent to EC members for approval', 'ok'); reload();
  });
}

function chequeForm(list, reload) {
  const p = sheet(html`<h2>Record signed cheque</h2>
    <div class="card hero"><div class="sub">Pay ${list[0].vendor}</div><div class="big-num">${money(sum(list))}</div><div class="sub">${list.length} invoice${list.length === 1 ? '' : 's'}: ${list.map((i) => i.invoice_no ? `#${i.invoice_no}` : money(i.amount)).join(', ')}</div></div>
    <form class="stack"><div class="grid2">
      <label class="field"><span>Cheque no.</span><input name="no" required inputmode="numeric"></label>
      <label class="field"><span>Bank</span><input name="bank" required value="${localStorage.getItem('cq-bank') || ''}"></label>
      <label class="field"><span>Cheque date</span><input name="date" type="date" required value="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="field"><span>Signed by</span><input name="sign" placeholder="e.g. President, Treasurer" value="${localStorage.getItem('cq-sign') || ''}"></label></div>
      <p class="sub">Write the cheque for exactly ${money(sum(list))}, payable to ${list[0].vendor}.</p>
      <button class="btn primary big" type="submit">Save cheque</button></form>`);
  onSubmit(p.querySelector('form'), async (v) => {
    localStorage.setItem('cq-bank', v.bank.trim()); localStorage.setItem('cq-sign', v.sign.trim());
    await q(sb.rpc('issue_cheque', { p_invoices: list.map((i) => i.id), p_no: v.no.trim(), p_bank: v.bank.trim(), p_date: v.date, p_signatories: v.sign.trim() }));
    p.close(); toast('Cheque saved and invoices marked paid', 'ok'); reload();
  });
}
