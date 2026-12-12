-- Accounts ledger (maintenance received + cheques paid + manual entries, with running bank balance)
-- and vendor contracts / AMCs with expiry and service-visit reminders.
-- Safe to run once in the Supabase SQL Editor after the earlier migrations.

alter table settings
  add column if not exists opening_balance numeric(14, 2) not null default 0,   -- bank balance on opening_date
  add column if not exists opening_date date;

-- ---------------------------------------------------------------- ledger

-- Money that doesn't come from a maintenance bill or a cheque: interest, hall rent, bank charges, petty cash...
create table ledger_entries (
  id bigint generated always as identity primary key,
  entry_date date not null default current_date,
  kind text not null check (kind in ('income', 'expense')),
  category text not null,
  amount numeric(12, 2) not null check (amount > 0),
  mode text not null default 'bank' check (mode in ('bank', 'cash', 'upi')),
  ref text,                          -- receipt / UTR / voucher no.
  note text,
  created_by uuid not null default auth.uid() references members on delete set null,
  created_at timestamptz not null default now()
);
alter table ledger_entries enable row level security;
create policy read on ledger_entries for select using (has_role('admin', 'committee', 'treasurer'));
create policy add on ledger_entries for insert with check (has_role('admin', 'treasurer') and created_by = auth.uid());
create policy remove on ledger_entries for delete using (has_role('admin') or (created_by = auth.uid() and created_at > now() - interval '1 day'));
-- no updates: delete and re-enter, so every change leaves a trace in who-added-what

-- One list of every rupee in and out. Views run with the owner's rights (no RLS),
-- so the app reads "ledger" below, which checks the role; ledger_all is internal.
create view ledger_all as
  -- maintenance: one line per day (per-flat detail is in Admin -> Bills)
  select 'bill' as source, null::bigint as id, (b.paid_at at time zone 'Asia/Kolkata')::date as entry_date, 'income' as kind,
         'Maintenance' as category, sum(b.amount) as amount, 'bank' as mode, null::text as ref,
         count(*) || case when count(*) = 1 then ' flat paid' else ' flats paid' end as note, null::text as added_by
    from bills b
   where b.status = 'paid' and b.paid_at is not null
   group by 3
  union all
  select 'cheque', c.id, c.cheque_date, 'expense',
         coalesce((select min(category) from invoices where cheque_id = c.id), 'Other'), c.amount,
         'bank', 'Cheque ' || c.cheque_no || ' · ' || c.bank, c.payee, null
    from cheques c where c.status <> 'cancelled'
  union all
  select 'manual', e.id, e.entry_date, e.kind, e.category, e.amount, e.mode, e.ref, e.note, m.name
    from ledger_entries e left join members m on m.id = e.created_by;
revoke all on ledger_all from anon, authenticated;

create view ledger as select * from ledger_all where has_role('admin', 'committee', 'treasurer');
revoke all on ledger from anon;

-- Bank balance at the start of a day: opening balance + everything since the opening date.
create or replace function ledger_balance(p_before date) returns numeric
language sql stable security definer set search_path = public as $$
  select case when has_role('admin', 'committee', 'treasurer') then
    s.opening_balance + coalesce((select sum(case when l.kind = 'income' then l.amount else -l.amount end)
      from ledger_all l where l.entry_date < p_before and (s.opening_date is null or l.entry_date >= s.opening_date)), 0)
  end
  from settings s $$;

-- ---------------------------------------------------------------- contracts / AMC

create table contracts (
  id bigint generated always as identity primary key,
  service text not null,             -- Lift AMC, Generator, Fire safety, STP, Pest control...
  vendor text not null,
  phone text,
  start_date date,
  end_date date not null,
  amount numeric(12, 2),
  next_service date,                 -- next scheduled visit, if any
  remind_days int not null default 30 check (remind_days between 1 and 180),
  file text,                         -- contract copy in bucket "photos", folder invoices/
  note text,
  active boolean not null default true,   -- false once renewed or ended
  created_at timestamptz not null default now()
);
alter table contracts enable row level security;
create policy read on contracts for select using (has_role('admin', 'committee', 'treasurer'));
create policy manage on contracts for all using (has_role('admin', 'committee', 'treasurer')) with check (has_role('admin', 'committee', 'treasurer'));
