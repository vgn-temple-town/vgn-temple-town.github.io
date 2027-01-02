// Sends a public form, trying again when the phone's connection drops. Safe to repeat: the database ignores or updates a repeated answer.
import { q, isNetErr } from './core.js';

export async function send(form, run) {
  form.querySelector('.net-error')?.remove();
  for (const wait of [1500, 3000, 0]) {
    const res = await run();
    if (!res.error || !isNetErr(res.error)) return q(res); // saved, or refused for a reason q() shows
    if (wait) await new Promise((r) => setTimeout(r, wait));
  }
  const p = document.createElement('p');
  p.className = 'net-error bad-text';
  p.setAttribute('role', 'alert');
  p.textContent = "Not saved: your phone could not reach our server. Switch from Wi-Fi to mobile data (or the other way), turn off any VPN or ad blocker, then tap the button again. What you typed is still here.";
  form.querySelector('[type=submit]').before(p);
  return null;
}
