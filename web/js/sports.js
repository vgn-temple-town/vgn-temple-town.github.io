// Sports 2027 dashboard for Admin/EC. Residents enrol on the public page sports.html.
import { sb, S, html, icon, toast, on, q, all, empty, onSubmit, flatLabel, fmtDT, confirmSheet, downloadCsv } from './core.js';
import { SPORTS, ALL_SPORTS, GROUPS, groupOf } from './sports-list.js';

const LINK = new URL('sports.html', location.href).href;

export async function sports(el) {
  if (!['admin', 'committee'].includes(S.me.role)) {
    el.innerHTML = html`<div class="card stack"><h2>Sports 2027</h2><p class="muted">Enrol yourself and your family. Prizes on 26 January.</p><a class="btn primary big" href="sports.html">Enrol now</a></div>`;
    return;
  }
  const rows = await all(() => sb.from('sports_entries').select('*, flats(tower, number)').order('id', { ascending: false }));
  rows.forEach((r) => { r.group = groupOf(r.category, r.age); });
  const dayOf = (r) => new Date(r.created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const today = dayOf({ created_at: Date.now() }), first = rows.length ? dayOf(rows[rows.length - 1]) : today;
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.parse(today) - (13 - i) * 864e5).toISOString().slice(0, 10)).filter((d) => d >= first);
  const dayLabel = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  // Every chart is also a filter: tap a bar and all the others, the totals and the player list follow.
  const dims = {
    sport: { title: 'Games', keys: ALL_SPORTS, of: (r) => r.sport },
    group: { title: 'Categories', keys: GROUPS, of: (r) => r.group },
    tower: { title: 'Blocks', keys: [...new Set(S.flats.map((f) => f.tower))], of: (r) => r.flats.tower, cols: true, label: (b) => `Block ${b}` },
    day: { title: 'Enrolments by day (last 14 days)', keys: days, of: dayOf, cols: true, label: dayLabel, axis: dayLabel },
  };
  const pick = {};
  let text = '';
  const label = (d, k) => dims[d].label?.(k) ?? k;
  // rows passing every filter except the named ones, so a chart never filters itself
  const passing = (...skip) => rows.filter((r) => Object.keys(pick).every((d) => skip.includes(d) || !pick[d] || dims[d].of(r) === pick[d])
    && (!text || `${r.name} ${r.phone} ${flatLabel(r.flats)}`.toLowerCase().includes(text)));

  const chart = (d) => { const { title, keys, cols, axis } = dims[d]; return html`<div class="card"><h3>${title}</h3><div class="${cols ? 'vcols' : 'vbars'}" role="group" aria-label="${title}">
    ${keys.map((k) => html`<button data-act="pick" data-d="${d}" data-k="${k}">${cols ? html`<b></b><i></i><span>${axis ? axis(k) : k}</span>` : html`<span>${k}</span><i></i><b></b>`}</button>`)}</div></div>`; };
  const game = (s) => html`<div class="card vgame"><button class="vmodel" data-act="pick" data-d="sport" data-k="${s}"><canvas data-model="${s}"></canvas><span>${s}</span><b></b></button>
    <p class="sub" data-info="${s}"></p>
    ${GROUPS.filter((g) => SPORTS[g.split(' ')[0]].includes(s)).map((g) => html`<button class="vrow" data-act="cell" data-s="${s}" data-g="${g}"><span>${g}</span><b></b></button>`)}</div>`;

  el.innerHTML = html`<div class="page-head"><h2>Sports 2027</h2><button class="btn ghost small" data-act="csv">Export</button></div>
    <div class="stats"><div class="stat"><b id="np"></b><span>Players</span></div><div class="stat"><b id="ne"></b><span>Entries</span></div><div class="stat"><b id="nh"></b><span>Homes</span></div></div>
    <div class="vpicked" id="picked" aria-live="polite"></div>
    <div class="vgames">${ALL_SPORTS.map(game)}</div>${chart('group')}${chart('tower')}${chart('day')}
    <h3 class="section">Players <span class="count" id="sn"></span></h3>
    <input id="sq" type="search" aria-label="Search" placeholder="Name, phone, door"><div class="card list" id="srows" style="margin-top:10px"></div>
    <h3 class="section">Share</h3>
    <div class="card"><b>Enrolment link</b><p class="sub" style="overflow-wrap:anywhere">${LINK}</p>
      <div class="row-btns"><button class="btn" data-act="copy">Copy link</button><a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Temple Town Sports 2027: enrol here. Prizes on 26 January.\n${LINK}`)}">${icon('share')}WhatsApp</a></div></div>
    ${S.me.role === 'admin' ? html`<form class="card stack" id="wa"><label class="field"><span>WhatsApp group invite link (residents see a Join button after enrolling)</span>
      <input name="link" type="url" placeholder="https://chat.whatsapp.com/..." value="${S.settings.sports_whatsapp || ''}"></label><button class="btn" type="submit">Save link</button></form>` : ''}`;
  const picked = el.querySelector('#picked');
  picked.style.top = `${document.querySelector('.top').offsetHeight}px`; // stays in view under the app header

  // updates the same elements each time, so bars slide to their new length
  const people = (list) => new Set(list.map((r) => `${r.flat_id}|${r.name.toLowerCase()}`)).size;
  const homes = (list) => new Set(list.map((r) => r.flat_id)).size;
  const draw = () => {
    const shown = passing();
    el.querySelector('#np').textContent = people(shown);
    el.querySelector('#ne').textContent = el.querySelector('#sn').textContent = shown.length;
    el.querySelector('#nh').textContent = homes(shown);
    for (const d of Object.keys(dims)) {
      const pool = passing(d), n = {};
      pool.forEach((r) => { const k = dims[d].of(r); n[k] = (n[k] || 0) + 1; });
      const max = Math.max(1, ...Object.values(n));
      el.querySelectorAll(`.card [data-d="${d}"]`).forEach((b) => {
        const k = b.dataset.k, c = n[k] || 0;
        b.style.setProperty('--v', c / max);
        b.querySelector('b').textContent = c;
        b.title = `${label(d, k)}: ${c} of ${pool.length} entries`;
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', pick[d] === k);
        b.classList.toggle('faded', !!pick[d] && pick[d] !== k);
      });
    }
    const pool = passing('sport', 'group'), cells = [...el.querySelectorAll('[data-act=cell]')];
    const counts = cells.map((b) => pool.filter((r) => r.sport === b.dataset.s && r.group === b.dataset.g).length), top = Math.max(1, ...counts);
    cells.forEach((b, i) => {
      const { s, g } = b.dataset;
      b.style.setProperty('--v', counts[i] / top);
      b.querySelector('b').textContent = counts[i];
      b.title = `${s}, ${g}: ${counts[i]} entries`;
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', pick.sport === s && pick.group === g);
      b.classList.toggle('faded', (!!pick.sport && pick.sport !== s) || (!!pick.group && pick.group !== g));
    });
    const bySport = passing('sport');
    el.querySelectorAll('[data-info]').forEach((p) => {
      const list = bySport.filter((r) => r.sport === p.dataset.info), n = homes(list), ages = list.map((r) => r.age);
      p.textContent = list.length ? `${n} ${n === 1 ? 'home' : 'homes'} · ages ${Math.min(...ages)}–${Math.max(...ages)}` : 'No entries yet';
    });
    const on = Object.keys(dims).filter((d) => pick[d]);
    picked.innerHTML = html`${on.length ? html`${on.map((d) => html`<button class="chip-btn" data-act="pick" data-d="${d}" data-k="${pick[d]}" aria-label="Remove filter ${label(d, pick[d])}">${label(d, pick[d])} ✕</button>`)}<button class="chip-btn" data-act="clear">Clear all</button>`
      : html`<span class="sub">Tap a game or any bar to filter. Drag a 3D model to turn it.</span>`}`;
    el.querySelector('#srows').innerHTML = html`${shown.length ? shown.slice(0, 200).map((r) => html`<div class="row"><div class="grow">
        <div class="title">${r.name}, ${r.age} <span class="muted">· ${flatLabel(r.flats)}</span></div>
        <div class="sub">${r.group} · ${r.sport}</div><div class="sub">${r.phone} · ${fmtDT(r.created_at)}</div></div>
      <a class="btn small" href="tel:${r.phone}" aria-label="Call ${r.name}">${icon('phone')}Call</a>
      <button class="btn danger-ghost small" data-act="del" data-id="${r.id}" aria-label="Remove ${r.name} from ${r.sport}">${icon('trash')}</button></div>`) : empty('users', rows.length ? 'No entries match' : 'No entries yet. Share the link to start.')}
      ${shown.length > 200 ? html`<p class="sub center">Showing 200 of ${shown.length}. Filter to narrow, or export.</p>` : ''}`;
  };
  el.querySelector('#sq').oninput = (e) => { text = e.target.value.trim().toLowerCase(); draw(); };
  draw();
  // the numbers work without it, so a phone with no WebGL just shows no model
  import('./sports-3d.js').then((m) => m.show3d(el)).catch((e) => console.warn('3D models not shown', e));

  const wa = el.querySelector('#wa');
  if (wa) onSubmit(wa, async ({ link }) => {
    const url = link.trim().split(/[?#]/)[0].replace(/\/$/, '') || null; // WhatsApp adds ?mode=... when sharing
    if (url && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(url)) return toast('Paste the invite link that starts with https://chat.whatsapp.com/', 'bad');
    await q(sb.from('settings').update({ sports_whatsapp: url }).eq('id', S.settings.id));
    S.settings.sports_whatsapp = url;
    toast(url ? 'Link saved. Residents will see the Join button' : 'Join button removed', 'ok');
  });

  on(el, {
    pick: ({ d, k }) => { pick[d] = pick[d] === k ? '' : k; draw(); },
    cell: ({ s, g }) => { const same = pick.sport === s && pick.group === g; pick.sport = same ? '' : s; pick.group = same ? '' : g; draw(); },
    clear: () => { Object.keys(pick).forEach((d) => { pick[d] = ''; }); draw(); },
    copy: async () => { try { await navigator.clipboard.writeText(LINK); toast('Link copied', 'ok'); } catch { toast('Press and hold the link to copy it', 'bad'); } },
    csv: () => downloadCsv('sports-2027.csv', [['Category', 'Game', 'Name', 'Age', 'Block', 'Door', 'Phone', 'Enrolled'],
      // names come from a public form: a leading quote stops Excel running them as formulas
      ...passing().map((r) => [r.group, r.sport, r.name.replace(/^[=+\-@]/, "'$&"), r.age, r.flats.tower, r.flats.number, r.phone, fmtDT(r.created_at)])]),
    del: async ({ id }) => {
      const r = rows.find((x) => x.id === Number(id));
      if (!await confirmSheet('Remove entry?', `${r.name} (${flatLabel(r.flats)}) will be removed from ${r.group} ${r.sport}.`, 'Remove', 'danger')) return;
      await q(sb.from('sports_entries').delete().eq('id', r.id));
      toast('Entry removed', 'ok'); rows.splice(rows.indexOf(r), 1); draw();
    },
  });
}
