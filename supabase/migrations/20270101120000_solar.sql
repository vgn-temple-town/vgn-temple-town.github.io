-- Rooftop solar: each owner answers once per flat from the public page web/solar.html, without an account.
-- The public can only submit, through solar_submit(); only Admin/EC can read or remove answers.
create table if not exists solar_optins (
  flat_id bigint primary key references flats on delete cascade,
  name text not null check (length(name) between 2 and 60),
  phone text not null check (phone ~ '^[6-9]\d{9}$'),
  choice text not null check (choice in ('yes', 'maybe', 'no')),
  noc text not null check (noc in ('given', 'will', 'concern')),
  concern text check (length(concern) <= 500),
  eb_number text check (eb_number ~ '^\d{8,14}$'),
  eb_name text check (length(eb_name) <= 60),
  eb_units int check (eb_units between 0 and 20000),
  load_kw numeric check (load_kw > 0 and load_kw <= 100),
  phase int check (phase in (1, 3)),
  kw int check (kw in (1, 2, 3)), -- null = not sure yet
  vendor text check (vendor in ('association', 'own')),
  vendor_name text check (length(vendor_name) <= 80),
  vendor_phone text check (vendor_phone ~ '^\d{10,11}$'),
  payment text check (payment in ('own', 'loan', 'undecided')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint solar_concern check (noc <> 'concern' or concern is not null),
  constraint solar_yes check (choice <> 'yes' or (vendor is not null and payment is not null)),
  constraint solar_vendor check (vendor is distinct from 'own' or vendor_name is not null)
);
alter table solar_optins enable row level security;
revoke all on solar_optins from anon, authenticated;
grant select, delete on solar_optins to authenticated;

drop policy if exists read on solar_optins;
create policy read on solar_optins for select using ((select has_role('admin', 'committee')));
drop policy if exists remove on solar_optins;
create policy remove on solar_optins for delete using ((select has_role('admin', 'committee')));

-- Returns 'saved' or 'updated'. An answer can be changed only from the phone number that gave it.
create or replace function solar_submit(p jsonb) returns text language plpgsql security definer set search_path = public as $$
declare
  n solar_optins;
  v_new boolean;
begin
  select id into n.flat_id from flats where tower = upper(trim(p->>'block')) and number = trim(p->>'door');
  if n.flat_id is null then raise exception 'Block % has no door number %', p->>'block', p->>'door'; end if;
  n.name := regexp_replace(trim(coalesce(p->>'name', '')), '\s+', ' ', 'g');
  if length(n.name) not between 2 and 60 then raise exception 'Please enter the owner''s full name'; end if;
  n.phone := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g');
  if length(n.phone) = 12 and n.phone like '91%' then n.phone := substr(n.phone, 3);
  elsif length(n.phone) = 11 and n.phone like '0%' then n.phone := substr(n.phone, 2); end if;
  if n.phone !~ '^[6-9]\d{9}$' then raise exception 'Please enter a 10-digit mobile number'; end if;
  n.choice := p->>'choice';
  n.noc := p->>'noc';
  if n.choice is null or n.noc is null then raise exception 'Please answer both the solar and the NOC question'; end if;
  if n.noc = 'concern' then
    n.concern := left(nullif(trim(p->>'concern'), ''), 500);
    if n.concern is null then raise exception 'Please write your concern about the NOC'; end if;
  end if;
  if n.choice = 'yes' then
    n.eb_number := nullif(regexp_replace(coalesce(p->>'eb_number', ''), '\D', '', 'g'), '');
    if n.eb_number !~ '^\d{8,14}$' then raise exception 'Please check the EB service number on your bill'; end if;
    n.eb_name := nullif(trim(p->>'eb_name'), '');
    n.eb_units := nullif(p->>'eb_units', '')::int;
    n.load_kw := nullif(p->>'load_kw', '')::numeric;
    n.phase := nullif(p->>'phase', '')::int;
    n.kw := nullif(p->>'kw', '')::int;
    n.vendor := p->>'vendor';
    n.payment := p->>'payment';
    if n.vendor is null or n.payment is null then raise exception 'Please choose the vendor and payment options'; end if;
    if n.vendor = 'own' then
      n.vendor_name := nullif(trim(p->>'vendor_name'), '');
      if n.vendor_name is null then raise exception 'Please enter your vendor''s name'; end if;
      n.vendor_phone := nullif(right(regexp_replace(coalesce(p->>'vendor_phone', ''), '\D', '', 'g'), 11), '');
      if n.vendor_phone !~ '^\d{10,11}$' then raise exception 'Please check the vendor''s phone number'; end if;
    end if;
  end if;
  n.created_at := now(); n.updated_at := now();

  insert into solar_optins select n.*
  on conflict (flat_id) do update set name = excluded.name, choice = excluded.choice, noc = excluded.noc, concern = excluded.concern,
    -- EB details left blank the second time keep what was given earlier
    eb_number = case when excluded.choice = 'yes' then coalesce(excluded.eb_number, solar_optins.eb_number) end,
    eb_name = case when excluded.choice = 'yes' then coalesce(excluded.eb_name, solar_optins.eb_name) end,
    eb_units = case when excluded.choice = 'yes' then coalesce(excluded.eb_units, solar_optins.eb_units) end,
    load_kw = case when excluded.choice = 'yes' then coalesce(excluded.load_kw, solar_optins.load_kw) end,
    phase = case when excluded.choice = 'yes' then coalesce(excluded.phase, solar_optins.phase) end,
    kw = excluded.kw, vendor = excluded.vendor, vendor_name = excluded.vendor_name, vendor_phone = excluded.vendor_phone,
    payment = excluded.payment, updated_at = now()
    where solar_optins.phone = excluded.phone
  returning xmax = 0 into v_new;
  if not found then raise exception 'This home has already answered from a different phone number. Please contact the committee to change it'; end if;
  return case when v_new then 'saved' else 'updated' end;
end $$;
revoke execute on function solar_submit from public;
grant execute on function solar_submit to anon, authenticated;
