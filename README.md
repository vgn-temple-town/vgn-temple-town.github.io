# VGN Temple Town Community App: Phase 1

Live at **https://vgn-temple-town.github.io/**

A free community app for a gated society: visitor approvals, vehicle entry/exit, guest passes, SOS, notices, complaints, maintenance bills paid by UPI, a member directory, and an admin panel.

- **Free to run:** Supabase free plan (database, login, photos, notifications) plus GitHub Pages (hosting). No credit card is needed, so nothing can bill you.
- **Works on any phone:** it installs from the browser to the home screen (Android and iPhone), with no app store needed.
- **Runs from your phone:** after setup, all admin work happens inside the app.

## What's in Phase 1

| Who | What they can do |
|---|---|
| **Residents** | Approve or deny visitors live, create guest passes (code + QR, share on WhatsApp), register vehicles and print QR stickers, pay maintenance by UPI and enter the UTR, raise complaints with photos, send SOS, read notices, use the directory |
| **Guards** | Search a resident vehicle by any part of its plate or scan its QR sticker, then tap IN/OUT. Verify guest pass codes. Log guests, deliveries, cabs and service staff with a photo and ask the flat for approval (or call them). See who is inside, with overstay alerts. Blacklist warnings. Searchable log with Excel export. Vehicle IN/OUT **keeps working with no internet** and syncs later. |
| **Admin** | Approve members and assign roles (resident, guard, committee, treasurer, admin). Create flats in bulk. Approve vehicles. Generate monthly bills (sq. ft × rate + fixed), confirm UPI payments, track dues, send reminders, export. Manage the blacklist. Settings: society name, UPI ID, vehicle limit, overstay time. |
| **EC Member / Treasurer** | EC Member (committee): vehicles, blacklist, notices, complaints. Treasurer: bills. |
| **Staff** (Housekeeping, STP, MST) | See and update only the complaints routed to their department: Cleaning → Housekeeping, Water supply → STP, Plumbing / Electrical / Lift → MST. No access to gate, bills or vehicles. |
| **Everyone** | Profile photo. Directory in team tabs: Residents, EC Members, Security, Housekeeping, STP, MST. |
| **Staff attendance** | Admin keeps a **staff registry** (Admin → Staff), including staff without a phone: photo, team, shift, ID proof no., joining date. Security / Staff app users are added automatically. Admin creates **duty posts** and prints their QR. Staff with the app check in/out by scanning the post QR and taking a selfie; Security marks staff without phones. Live board (on duty, late, not in yet) for Security, EC and admin; monthly timesheet with CSV export for EC and admin. |
| **Invoices & cheques** | EC, Treasurer or admin adds a vendor invoice (photo or PDF). EC members approve or reject it online (number of approvals set in Settings, default 2; whoever added it can't approve it). Approved invoices are locked. The Treasurer then records the signed cheque (number, bank, date, signatories), tagged to one or more approved invoices of that vendor; the amount must match. Cheques can be marked cleared or cancelled (a cancelled number can't be reused). Monthly history with CSV export. Hidden from residents, Security and staff. |
| **Accounts ledger** | Money in (maintenance marked paid, one line per day) and out (cheques that aren't cancelled), plus manual entries by the Treasurer / admin (interest, hall booking, bank charges, petty cash) showing who added them. Opening, received, paid out and closing balance per month; Apr–Mar yearly table; CSV export. Opening balance is set in Admin → Settings. EC, Treasurer and admin only. |
| **AMC & contracts** | Lift, generator, fire safety, STP and other contracts with vendor, phone, period, amount, next service visit and a copy. Reminder banner for EC / Treasurer / admin when a contract is within its reminder window (default 30 days) or a service visit is within 7 days. Renew in one tap. |
| **Sports 2027** | Residents enrol at `/sports.html` without an account (category, games, name, age, block, door, phone). Admin and EC see entries, counts, filters and CSV export in More → Sports 2027, and can remove an entry. |
| **Rooftop solar** | Owners answer once per flat at `/solar.html` without an account (opting or not, NOC status, EB details, capacity, vendor, payment) and can change it from the same phone number. Admin and EC see charts, roof load per block, homes yet to reply and CSV export in More → Rooftop solar. |
| **Super Admin** | The society owner. Only the Super Admin can add or remove admins, and nobody can change the Super Admin from the app. Set from SQL only. |

Notifications: a visitor at the gate goes to that flat, an SOS goes to guards and the committee, new notices go to everyone, and payment reminders go to flats with unpaid bills.

---

## Setup from a phone (about 30 minutes, once)

Use Chrome on Android or Safari on iPhone. Open each site in **desktop mode** if a page looks cramped.

### 1. Put the code on GitHub
1. Create a free account at github.com.
2. Create a new **public** repository, e.g. `society-app`, and upload this project into it. If Claude pushed it for you, skip this.

### 2. Create the free database
1. Sign up at **supabase.com** (use "Continue with GitHub") and create a **New project**: Free plan, region **Mumbai (ap-south-1)**. Save the database password somewhere safe.
2. Open **SQL Editor → New query**. Paste the entire file `supabase/migrations/20261212000000_phase1.sql` (open it on GitHub, tap "Raw", select all, copy) and tap **Run**. It should say "Success". Then do the same, in order, with `supabase/migrations/20261213000000_staff_superadmin.sql` `supabase/migrations/20261214000000_registry_attendance.sql` `supabase/migrations/20261215000000_invoices_cheques.sql` `supabase/migrations/20261216000000_ledger_contracts.sql` and `supabase/migrations/20261217000000_speed.sql`. (Later migrations are applied automatically, see below.)

   **From now on this is automatic.** Once the repo has the secrets `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` (GitHub → Settings → Secrets and variables → Actions), the "Update Supabase" workflow applies every new migration and deploys the `notify` function on each push. No more pasting SQL.
3. Open **Project Settings → API**. Copy the **Project URL** and the **anon public** key.

### 3. Publish the app
1. On GitHub, open `web/config.js`, tap the ✏️ pencil, and paste your Project URL and anon key. Tap **Commit changes**.
2. Go to repository **Settings → Pages**: Source **GitHub Actions**. The included workflow publishes the `web` folder. Your app address will be `https://<owner>.github.io/<Repo-Name>/` (case-sensitive). Tip: create a free GitHub organization named after the society and name the repository `<org>.github.io` to get a short address with nothing after it, e.g. `https://vgn-temple-town.github.io/`.
3. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to that address, and add it under **Redirect URLs** too.

### 4. Sign-in emails (important for 1,000 members)
Supabase's built-in email sends only **a few emails per hour**, which is enough for testing but not for a whole society. Connect a free email sender:
1. Sign up at **brevo.com** (free: 300 emails/day). Open **SMTP & API** and note the SMTP server, port, login, and an SMTP key.
2. In Supabase, open **Authentication → Emails → SMTP Settings**, enable custom SMTP, and fill those in.
3. In the same section, under **Email Templates → Magic Link**, replace the content with `supabase/templates/magic_link.html`. Do the same for **Confirm signup**. This adds the 6-digit code that residents type into the app.

Optional: **Google sign-in** (no email needed). Enable it under Authentication → Providers → Google (needs a free Google Cloud OAuth client), then set `GOOGLE_LOGIN: true` in `config.js`.

### 5. Push notifications
1. Open `https://<your-app-address>/keys.html` on your phone and tap **Generate keys**.
2. Paste the **public** key into `web/config.js` as `VAPID_PUBLIC_KEY` and commit.
3. In Supabase, open **Edge Functions → Deploy a new function → Via editor**. Name it exactly `notify`, paste `supabase/functions/notify/index.ts`, and deploy.
4. Open **Edge Functions → Secrets** and add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (e.g. `mailto:youremail@example.com`).

### 6. Make yourself admin
1. Open the app, sign in, and fill in "Join your community" (choose "I'm staff" if you don't need a flat).
2. In Supabase **SQL Editor**, run (with your email):
   ```sql
   update members set role = 'admin', status = 'approved', is_super = true where email = 'you@example.com';
   ```
3. Back in the app, tap **Check again**. Everything else is in **More → Admin panel**:
   - **Flats:** "Add a tower quickly" (e.g. Tower A, floors 1–15, 4 per floor) or paste a list.
   - **Settings:** society name and **UPI ID** for maintenance.
   - Share the app link in your society WhatsApp group. Approve people under **Members**. Give guards the **guard** role.

### Guard phone tips
- Any cheap Android phone works. Install the app (Chrome menu → **Install app**) and turn on notifications.
- Profile → "This phone is at" sets the gate name (Main Gate, Gate 2…).
- QR scanning works in Chrome on Android. On other browsers, guards type the last 4 digits of the plate.

---

## Free-plan limits (as of setup; check supabase.com/pricing)
- 500 MB database: years of gate logs for 1,000 flats.
- 1 GB photo storage: visitor photos are shrunk to ~20 KB each, so about 50,000 photos.
- A project pauses after **7 days with no activity**. Daily gate use prevents this. If it ever pauses, tap **Restore** in the dashboard; data is kept.
- No automatic charges without a card on file. At a limit you get warnings, not a bill.

## For developers
- `web/`: the app (plain HTML/CSS/JS, no build step). `web/vendor/` holds supabase-js and qrcode-generator.
- `supabase/migrations/`: tables, security rules (row-level security on every table), and server functions.
- `supabase/functions/notify/`: push notification sender.
- Tests (need Docker): `npx supabase start`, then `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/rls_test.sql` (security rules) and `python3 -m http.server 8080 -d web & node tests/e2e.js` (three-phone browser test).
