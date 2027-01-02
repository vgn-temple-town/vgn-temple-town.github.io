// Public sports enrolment page (sports.html). No sign-in; entries go in through sports_enroll() and can't be read back here.
import { sb, html, raw, onSubmit, toast } from './core.js';
import { send } from './send.js';
import { SPORTS, AGES, groupOf } from './sports-list.js';

const view = document.getElementById('view');
const ART = {
  Cricket: '<path d="m13 4 7 7-9 9-3-3-4-4z"/><path d="m6 15-3 3 3 3 3-3"/><circle cx="6" cy="6" r="2.2"/>',
  Badminton: '<path d="M9 15 4 6l5-2 3 2 3-2 5 2-5 9"/><path d="M9 15h6v2a3 3 0 0 1-6 0zM12 6v9"/>',
  Chess: '<circle cx="12" cy="6.5" r="3.2"/><path d="M8.5 10.5h7M10.5 10.5c0 4-1 5.5-3 7.5h9c-2-2-3-3.5-3-7.5M6 21h12"/>',
  Carrom: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="12" r="3"/><circle cx="6.3" cy="6.3" r=".8"/><circle cx="17.7" cy="6.3" r=".8"/><circle cx="6.3" cy="17.7" r=".8"/><circle cx="17.7" cy="17.7" r=".8"/>',
  Tennikoit: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/>',
};
const art = (s) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ART[s]}</svg>`);

// keep = block, door and phone carried over when the same home enrols another person
function form(keep = {}) {
  view.innerHTML = html`<form class="card stack">
    <fieldset><legend>Category</legend><div class="seg">${Object.keys(SPORTS).map((c) => html`<label><input type="radio" name="category" value="${c}" required><span>${c}</span></label>`)}</div>
      <p class="sub">Kids and Girls play in two groups by age: 5 to 8 and 9 to 13. Ages 14 and above: choose Men or Women.</p></fieldset>
    <fieldset id="games" hidden><legend>Games (pick one or more)</legend><div class="games"></div></fieldset>
    <label class="field"><span>Player's name</span><input name="name" required minlength="2" maxlength="60" autocomplete="name"></label>
    <label class="field"><span>Age</span><input name="age" type="number" inputmode="numeric" required min="5" max="100"></label>
    <div class="grid2"><label class="field"><span>Block</span><select name="block" required><option value="">Select</option>${[...'ABCDEFGHIJKL'].map((b) => html`<option ${b === keep.block ? 'selected' : ''}>${b}</option>`)}</select></label>
      <label class="field"><span>Door number</span><input name="door" inputmode="numeric" required pattern="[1-4][0-9]{2}" maxlength="3" title="3 digits, like 204" placeholder="204" value="${keep.door || ''}"></label></div>
    <label class="field"><span>Phone number (a parent's, for children)</span><input name="phone" type="tel" inputmode="tel" required pattern="[0-9+ \\-]{10,16}" title="10-digit mobile number" autocomplete="tel" value="${keep.phone || ''}"></label>
    <button class="btn primary big" type="submit">Enrol</button>
    <p class="sub center">Only the association committee can see these details.</p></form>`;

  const f = view.querySelector('form'), games = f.querySelector('#games'), age = f.elements.age;
  f.addEventListener('change', (e) => {
    if (e.target.name !== 'category') return;
    const c = e.target.value;
    [age.min, age.max] = AGES[c];
    games.hidden = false;
    games.querySelector('.games').innerHTML = html`${SPORTS[c].map((s) => html`<label><input type="checkbox" name="sport" value="${s}"><span>${art(s)}${s}</span></label>`)}`;
  });
  onSubmit(f, async (v) => {
    const sports = new FormData(f).getAll('sport');
    if (!sports.length) return toast('Please pick at least one game', 'bad');
    const added = await send(f, () => sb.rpc('sports_enroll', { p_category: v.category, p_sports: sports, p_name: v.name, p_age: Number(v.age), p_block: v.block, p_door: v.door, p_phone: v.phone }));
    if (added) done(v, added, sports.filter((s) => !added.includes(s)));
  });
}

function done(v, added, already) {
  view.innerHTML = html`<div class="card stack" role="status" tabindex="-1">
    <h2>${added.length ? `${v.name.trim()} is enrolled` : `${v.name.trim()} was already enrolled`}</h2>
    <div>${added.length ? html`<p><b>${groupOf(v.category, Number(v.age))}:</b> ${added.join(', ')}</p>` : ''}
      ${already.length ? html`<p class="muted">Already entered earlier: ${already.join(', ')}</p>` : ''}
      <p class="muted">Block ${v.block}, door ${v.door}. To change or cancel an entry, contact the committee.</p></div>
    <div id="wa"></div><button class="btn primary big" id="more">Enrol another family member</button></div>`;
  view.firstElementChild.focus();
  window.scrollTo(0, 0);
  // optional extra: if this fails, the enrolment above is still saved
  const wa = view.querySelector('#wa');
  sb.rpc('sports_whatsapp').then(({ data }) => {
    if (data) wa.innerHTML = html`<a class="btn ok big" href="${data}" target="_blank" rel="noopener">Join the WhatsApp group</a><p class="sub center">For match timings and results.</p>`;
  });
  view.querySelector('#more').onclick = () => { form(v); window.scrollTo(0, 0); };
}

form();
