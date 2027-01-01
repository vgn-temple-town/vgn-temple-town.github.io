// Rooftop solar dashboard for Admin/EC. Owners answer on the public page solar.html.
import { sb, S, html, icon, toast, on, q, all, empty, flatLabel, fmtDT, confirmSheet, downloadCsv } from './core.js';
import { chart, drawCharts, chips, details, chosen } from './charts.js?v=2';
import { CHOICE, NOC, VENDOR, PAYMENT } from './solar-list.js';

const LINK = new URL('solar.html', location.href).href;
// Roof sqft by homes in the block (L Block's roof size isn't known). About 100 sqft per kW, before tanks and walkways.
const ROOF = { 32: 9000, 48: 12000 }, SQFT_PER_KW = 100;
const digits = (p) => (p || '').replace(/\D/g, '').slice(-10);

export async function solar(el) {
  if (!['admin', 'committee'].includes(S.me.role)) {
    el.innerHTML = html`<div class="card stack"><h2>Rooftop solar</h2><p class="muted">Owners, please answer once for your home, even if you are not opting in.</p><a class="btn primary big" href="solar.html">Answer now</a></div>`;
    return;
  }
  const [rows, register] = await Promise.all([
    all(() => sb.from('solar_optins').select('*, flats(tower, number)').order('updated_at', { ascending: false }).order('flat_id')),
    all(() => sb.from('kyr').select('flat_id, owner_phone').not('owner_phone', 'is', null).order('flat_id')),
  ]);
  const known = new Map(register.map((k) => [k.flat_id, digits(k.owner_phone)]));
  const differs = (r) => !!known.get(r.flat_id) && known.get(r.flat_id) !== r.phone;
  const blocks = [...new Set(S.flats.map((f) => f.tower))];
  const named = (title, list, of) => ({ title, keys: Object.keys(list), of, label: (k) => list[k] });
  const dims = {
    choice: named('Opting for solar', CHOICE, (r) => r.choice),
    noc: named('NOC status', NOC, (r) => r.noc),
    vendor: named('Vendor (homes opting in)', VENDOR, (r) => r.vendor),
    tower: { title: 'Replies by block', keys: blocks, of: (r) => r.flats.tower, cols: true, label: (b) => `Block ${b}` },
  };
  const pick = {};
  let text = '';
  const passing = (...skip) => rows.filter((r) => Object.keys(pick).every((d) => skip.includes(d) || !pick[d] || dims[d].of(r) === pick[d])
    && (!text || `${r.name} ${r.phone} ${r.email || ''} ${r.vendor_name || ''} ${flatLabel(r.flats)}`.toLowerCase().includes(text)));

  el.innerHTML = html`<div class="page-head"><h2>Rooftop solar</h2><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="stats"><button class="stat" data-act="only" data-d="choice" data-k="yes"><b id="n-yes"></b><span>Opting in</span></button><button class="stat" data-act="only" data-d="noc" data-k="given"><b id="n-noc"></b><span>NOCs given</span></button><button class="stat" data-act="left"><b id="n-left"></b><span>Yet to reply</span></button></div>
    <div class="vpicked" id="picked" aria-live="polite"></div>
    ${chart(dims, 'choice')}${chart(dims, 'noc')}${chart(dims, 'tower')}${chart(dims, 'vendor')}
    <div class="card" id="roof"></div>
    <h3 class="section">Replies <span class="count" id="sn"></span></h3>
    <input id="sq" type="search" aria-label="Search" placeholder="Name, phone, door, vendor"><div class="card list" id="srows" style="margin-top:10px"></div>
    <details class="card" id="left"></details>
    <h3 class="section">Share</h3>
    <div class="card"><b>Link for owners</b><p class="sub" style="overflow-wrap:anywhere">${LINK}</p>
      <div class="row-btns"><button class="btn" data-act="copy">Copy link</button><a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Rooftop solar: every owner, please answer once for your home, even if you are not opting in.\n${LINK}`)}">${icon('share')}WhatsApp</a></div></div>`;
  const picked = el.querySelector('#picked');
  picked.style.top = `${document.querySelector('.top').offsetHeight}px`; // stays in view under the app header

  const line = (r) => [r.kw ? `${r.kw} kW` : 'Capacity not sure', r.vendor === 'own' ? `Own vendor: ${r.vendor_name}${r.vendor_phone ? ` (${r.vendor_phone})` : ''}` : VENDOR[r.vendor], PAYMENT[r.payment]].join(' · ');
  const eb = (r) => [r.eb_number && `EB ${r.eb_number}`, r.eb_name, r.eb_units != null && `${r.eb_units} units`, r.load_kw && `${r.load_kw} kW load`, r.phase && `${r.phase === 1 ? 'single' : 'three'} phase`].filter(Boolean).join(' · ') || 'EB details not given';

  const notReplied = () => { const replied = new Set(rows.map((r) => r.flat_id)); return S.flats.filter((f) => !replied.has(f.id)); };
  const leftList = () => { const left = notReplied(); return html`${blocks.map((b) => {
    const doors = left.filter((f) => f.tower === b).map((f) => f.number);
    return doors.length ? html`<p><b>Block ${b}</b> (${doors.length})<br><span class="sub">${doors.join(', ')}</span></p>` : '';
  })}`; };

  // whole-community figures, so these don't change with the filters
  const totals = () => {
    const left = notReplied();
    el.querySelector('#n-yes').textContent = rows.filter((r) => r.choice === 'yes').length;
    el.querySelector('#n-noc').textContent = rows.filter((r) => r.noc === 'given').length;
    el.querySelector('#n-left').textContent = left.length;
    el.querySelector('#roof').innerHTML = html`<h3>Roof load by block</h3><table class="tbl"><thead><tr><th>Block</th><th>Opting</th><th>kW asked</th><th>Roof fits</th><th>Vendors</th></tr></thead><tbody>
      ${blocks.map((b) => {
        const yes = rows.filter((r) => r.flats.tower === b && r.choice === 'yes'), homes = S.flats.filter((f) => f.tower === b).length, fits = ROOF[homes] / SQFT_PER_KW;
        const kw = yes.reduce((n, r) => n + (r.kw || 0), 0), vendors = new Set(yes.map((r) => (r.vendor === 'own' ? r.vendor_name.toLowerCase() : 'association'))).size;
        return html`<tr><td><button class="btn small" data-act="block" data-k="${b}" aria-label="Homes opting in, Block ${b}">${b}</button></td><td>${yes.length} of ${homes}</td><td>${kw}${kw > fits ? html` <b class="bad-text">over</b>` : ''}</td><td>${fits ? `${fits} kW` : 'not set'}</td><td>${vendors > 1 ? html`<b>${vendors}</b>` : vendors}</td></tr>`;
      })}</tbody></table><p class="sub">At about 100 sqft per kW, before leaving space for tanks and walkways. Homes not sure of their capacity are not counted in kW.</p>`;
    el.querySelector('#left').innerHTML = html`<summary><b>Homes yet to reply (${left.length})</b></summary>${leftList()}`;
  };
  const listOf = (list) => html`${list.length ? list.slice(0, 200).map((r) => html`<div class="row"><div class="grow">
        <div class="title">${flatLabel(r.flats)} <span class="muted">· ${r.name}</span></div>
        <div class="sub"><b>${CHOICE[r.choice]}</b> · ${NOC[r.noc]}</div>
        ${r.concern ? html`<div class="sub">Concern: ${r.concern}</div>` : ''}
        ${r.choice === 'yes' ? html`<div class="sub">${line(r)}</div><div class="sub">${eb(r)}</div>` : ''}
        <div class="sub">${r.phone} · ${fmtDT(r.updated_at)}</div>
        ${r.email ? html`<div class="sub" style="overflow-wrap:anywhere"><a href="mailto:${r.email}">${r.email}</a></div>` : ''}
        ${differs(r) ? html`<div class="sub bad-text">Phone differs from the owner's in the KYR register</div>` : ''}</div>
      <a class="btn small" href="tel:${r.phone}" aria-label="Call ${r.name}">${icon('phone')}Call</a>
      <button class="btn danger-ghost small" data-act="del" data-id="${r.flat_id}" aria-label="Remove the answer of ${flatLabel(r.flats)}">${icon('trash')}</button></div>`) : empty('users', rows.length ? 'No replies match' : 'No replies yet. Share the link to start.')}
      ${list.length > 200 ? html`<p class="sub center">Showing 200 of ${list.length}. Filter to narrow, or export.</p>` : ''}`;
  const draw = () => {
    const shown = passing();
    el.querySelector('#sn').textContent = shown.length;
    drawCharts(el, dims, pick, passing);
    picked.innerHTML = chips(dims, pick, 'Tap any number or bar to see those homes.');
    el.querySelector('#srows').innerHTML = listOf(shown);
  };
  el.querySelector('#sq').oninput = (e) => { text = e.target.value.trim().toLowerCase(); draw(); };
  totals(); draw();

  const safe = (t) => (t || '').replace(/^[=+\-@]/, "'$&"); // typed by the public: a leading quote stops Excel running it as a formula
  const show = () => { const list = passing(); details(chosen(dims, pick, 'All replies'), html`<p class="muted">${list.length} ${list.length === 1 ? 'home' : 'homes'}</p>${list.length ? html`<button class="btn small" data-act="csv">Export this list</button>` : ''}<div class="card list" style="margin-top:10px">${listOf(list)}</div>`, acts); };
  const reset = () => { Object.keys(pick).forEach((d) => { pick[d] = ''; }); text = el.querySelector('#sq').value = ''; };
  const acts = {
    pick: ({ d, k }) => { pick[d] = k; draw(); show(); },
    // these numbers ignore the filters, so their list does too
    only: (b) => { reset(); acts.pick(b); },
    block: ({ k }) => { reset(); pick.tower = k; acts.pick({ d: 'choice', k: 'yes' }); },
    drop: ({ d }) => { pick[d] = ''; draw(); },
    left: () => details('Homes yet to reply', leftList(), acts),
    clear: () => { Object.keys(pick).forEach((d) => { pick[d] = ''; }); draw(); },
    copy: async () => { try { await navigator.clipboard.writeText(LINK); toast('Link copied', 'ok'); } catch { toast('Press and hold the link to copy it', 'bad'); } },
    csv: () => downloadCsv('solar.csv', [['Block', 'Door', 'Owner', 'Phone', 'Email', 'Solar', 'NOC', 'Concern', 'Capacity kW', 'Vendor', 'Vendor name', 'Vendor phone', 'Payment', 'EB number', 'EB name', 'Units per bill', 'Sanctioned load kW', 'Phase', 'Phone differs from KYR', 'Updated'],
      ...passing().map((r) => [r.flats.tower, r.flats.number, safe(r.name), r.phone, safe(r.email), CHOICE[r.choice], NOC[r.noc], safe(r.concern), r.kw ?? '', VENDOR[r.vendor] || '', safe(r.vendor_name), r.vendor_phone || '', PAYMENT[r.payment] || '',
        r.eb_number ? `'${r.eb_number}` : '', safe(r.eb_name), r.eb_units ?? '', r.load_kw ?? '', r.phase ?? '', differs(r) ? 'Yes' : '', fmtDT(r.updated_at)])]),
    del: async ({ id }) => {
      const r = rows.find((x) => x.flat_id === Number(id));
      if (!await confirmSheet('Remove this answer?', `${flatLabel(r.flats)} (${r.name}) will be asked to answer again. This cannot be undone.`, 'Remove', 'danger')) return false;
      await q(sb.from('solar_optins').delete().eq('flat_id', r.flat_id));
      toast('Answer removed', 'ok'); rows.splice(rows.indexOf(r), 1); totals(); draw();
      return true;
    },
  };
  on(el, acts);
}
