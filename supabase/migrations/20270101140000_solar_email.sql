-- owner's email on the solar form (optional)
alter table solar_optins add column if not exists email text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 120);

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
  n.email := lower(nullif(trim(p->>'email'), ''));
  if n.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(n.email) > 120 then raise exception 'Please check the email address'; end if;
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
  on conflict (flat_id) do update set name = excluded.name, email = coalesce(excluded.email, solar_optins.email), choice = excluded.choice, noc = excluded.noc, concern = excluded.concern,
    -- an email or EB details left blank the second time keep what was given earlier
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
