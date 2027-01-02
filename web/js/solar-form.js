// Public rooftop solar page for owners (solar.html). No sign-in; answers go in through solar_submit() and can't be read back here.
import { sb, html, onSubmit } from './core.js';
import { send } from './send.js';
import { CHOICE, NOC } from './solar-list.js';

const view = document.getElementById('view');
const opts = (name, list, cls = '') => html`<div class="opts ${cls}">${Object.entries(list).map(([v, t]) => html`<label><input type="radio" name="${name}" value="${v}" required><span>${t}</span></label>`)}</div>`;

function form() {
  view.innerHTML = html`<form class="card stack">
    <div class="grid2"><label class="field"><span>Block</span><select name="block" required><option value="">Select</option>${[...'ABCDEFGHIJKL'].map((b) => html`<option>${b}</option>`)}</select></label>
      <label class="field"><span>Door number</span><input name="door" inputmode="numeric" required pattern="[1-4][0-9]{2}" maxlength="3" title="3 digits, like 204" placeholder="204"></label></div>
    <label class="field"><span>Owner's name</span><input name="name" required minlength="2" maxlength="60" autocomplete="name"></label>
    <label class="field"><span>Owner's phone number</span><input name="phone" type="tel" inputmode="tel" required pattern="[0-9+ \\-]{10,16}" title="10-digit mobile number" autocomplete="tel"></label>
    <label class="field"><span>Owner's email (optional)</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
    <label class="check"><input type="checkbox" required>I am the owner of this home</label>
    <fieldset><legend>Are you opting for solar panels?</legend>${opts('choice', { yes: 'Yes, I am opting in', maybe: 'I need more details first', no: 'No, I am not opting in' })}</fieldset>

    <fieldset id="yes" class="stack" hidden disabled>
      <fieldset><legend>Capacity you want</legend>${opts('kw', { 1: '1 kW', 2: '2 kW', 3: '3 kW', 5: '5 kW', '': 'Not sure' }, 'three')}
        <p class="sub">The roof is shared by the whole block. If every home opts in, there is space for roughly 2 kW each.</p></fieldset>
      <fieldset><legend>Vendor</legend>${opts('vendor', { association: 'Vendor approved by the association', own: 'My own vendor' })}</fieldset>
      <fieldset id="own" class="stack" hidden disabled><label class="field"><span>Your vendor's name</span><input name="vendor_name" required maxlength="80"></label>
        <label class="field"><span>Vendor's phone (optional)</span><input name="vendor_phone" type="tel" inputmode="tel" pattern="[0-9+ \\-]{10,16}" title="Phone number with 10 digits"></label></fieldset>
      <fieldset><legend>Payment</legend>${opts('payment', { own: 'Own funds', loan: 'Loan', undecided: 'Not decided' }, 'three')}</fieldset>
      <div><b>From your EB bill</b><p class="sub">No bill with you? Leave these blank and submit again later from the same phone number.</p></div>
      <label class="field"><span>EB service connection number</span><input name="eb_number" inputmode="numeric" pattern="[0-9 \\-]{8,20}" title="Digits only, as printed on the bill"></label>
      <label class="field"><span>Name on the EB bill</span><input name="eb_name" maxlength="60"></label>
      <label class="field"><span>Usual units per bill (2 months)</span><input name="eb_units" type="number" inputmode="numeric" min="0" max="20000"></label>
      <div class="grid2"><label class="field"><span>Sanctioned load (kW)</span><input name="load_kw" type="number" inputmode="decimal" min="0.1" max="100" step="any"></label>
        <label class="field"><span>Phase</span><select name="phase"><option value="">Not sure</option><option value="1">Single</option><option value="3">Three</option></select></label></div>
    </fieldset>

    <fieldset><legend>NOC for rooftop solar</legend>${opts('noc', { given: 'I have signed and given it', will: 'I will give it', concern: 'I have concerns' })}
      <p class="sub">Needed from every owner, whether or not you opt in. This only records the status; the signed NOC goes to the Solar Committee.</p></fieldset>
    <fieldset id="concern" hidden disabled><label class="field"><span>Your concern</span><textarea name="concern" required maxlength="500" rows="3"></textarea></label></fieldset>
    <button class="btn primary big" type="submit">Submit</button>
    <p class="sub center">Only the association committee can see these details.</p></form>`;

  const f = view.querySelector('form');
  // a hidden section is also disabled, so its fields are neither required nor sent
  const show = (id, yes) => { const s = f.querySelector(id); s.hidden = s.disabled = !yes; };
  f.addEventListener('change', ({ target: t }) => {
    if (t.name === 'choice') show('#yes', t.value === 'yes');
    if (t.name === 'vendor') show('#own', t.value === 'own');
    if (t.name === 'noc') show('#concern', t.value === 'concern');
  });
  onSubmit(f, async (v) => {
    const result = await send(f, () => sb.rpc('solar_submit', { p: v }));
    if (!result) return;
    view.innerHTML = html`<div class="card stack" role="status" tabindex="-1"><h2>${result === 'updated' ? 'Your answer is updated' : 'Thank you, your answer is saved'}</h2>
      <div><p><b>Block ${v.block}, door ${v.door}</b></p><p>Solar: ${CHOICE[v.choice]}<br>NOC: ${NOC[v.noc]}</p>
      ${v.noc === 'will' ? html`<p>Please hand your signed NOC to the Solar Committee.</p>` : ''}
      <p class="muted">To change anything, submit the form again with the same phone number.</p></div>
      <button class="btn">Answer for another home</button></div>`;
    view.firstElementChild.focus();
    window.scrollTo(0, 0);
    view.querySelector('button').onclick = () => { form(); window.scrollTo(0, 0); };
  });
}

form();
