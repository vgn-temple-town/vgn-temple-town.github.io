-- Society app, Phase 1: members & roles, gate (visitors + vehicles), passes,
-- notices, complaints, maintenance bills, SOS, push subscriptions.
-- Every table has row-level security: the browser talks to the database
-- directly, so these policies ARE the security model.

create type role_t as enum ('admin', 'committee', 'treasurer', 'guard', 'resident');

-- ---------------------------------------------------------------- tables

create table settings (
  id int primary key default 1 check (id = 1),
  society_name text not null default 'My Society',
  upi_id text,                       -- e.g. mysociety@okhdfcbank
  upi_name text,                     -- payee name shown in the UPI app
  max_vehicles_per_flat int not null default 4,
  overstay_minutes int not null default 240
);
insert into settings default values;

create table flats (
  id bigint generated always as identity primary key,
  tower text not null,
  number text not null,
  sqft int,
  unique (tower, number)
);

create table members (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  phone text,
  email text,
  flat_id bigint references flats on delete set null,
  is_owner boolean not null default true,      -- false = tenant
  role role_t not null default 'resident',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  show_phone boolean not null default false,
  created_at timestamptz not null default now()
);

create table vehicles (
  id bigint generated always as identity primary key,
  flat_id bigint not null references flats on delete cascade,
  plate text not null unique,
  kind text not null default 'car' check (kind in ('car', 'bike', 'other')),
  model text,
  colour text,
  slot text,
  status text not null default 'pending' check (status in ('pending', 'approved')),
  created_at timestamptz not null default now()
);

create table blacklist (
  plate text primary key,
  reason text,
  created_at timestamptz not null default now()
);

create table passes (
  id bigint generated always as identity primary key,
  flat_id bigint not null references flats on delete cascade,
  created_by uuid not null default auth.uid() references members on delete cascade,
  guest_name text not null,
  guest_phone text,
  plate text,
  code text not null,
  valid_from timestamptz not null default now(),
  valid_to timestamptz not null default now() + interval '1 day',
  multi_use boolean not null default false,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (valid_to > valid_from)
);
create index on passes (code);

-- One row per visit. Resident vehicles and visitors share this log so
-- "inside now" and history are one query.
create table gate_log (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('guest', 'delivery', 'cab', 'service', 'resident_vehicle')),
  name text,                         -- visitor name or company
  phone text,
  plate text,
  flat_id bigint references flats on delete set null,
  vehicle_id bigint references vehicles on delete set null,
  pass_id bigint references passes on delete set null,
  photo text,                        -- storage path in bucket "photos"
  status text not null default 'waiting' check (status in ('waiting', 'denied', 'inside', 'out')),
  in_at timestamptz,
  out_at timestamptz,
  gate text,
  note text,
  logged_by uuid default auth.uid() references members on delete set null,
  responded_by uuid references members on delete set null,
  created_at timestamptz not null default now()
);
create index on gate_log (status);
create index on gate_log (plate);
create index on gate_log (flat_id, created_at desc);
create index on gate_log (created_at desc);

create table notices (
  id bigint generated always as identity primary key,
  title text not null,
  body text not null,
  pinned boolean not null default false,
  created_by uuid default auth.uid() references members on delete set null,
  created_at timestamptz not null default now()
);

create table complaints (
  id bigint generated always as identity primary key,
  flat_id bigint references flats on delete cascade,
  created_by uuid not null default auth.uid() references members on delete cascade,
  category text not null,
  description text not null,
  photo text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  staff_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table bills (
  id bigint generated always as identity primary key,
  flat_id bigint not null references flats on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),   -- YYYY-MM
  amount numeric(10, 2) not null check (amount >= 0),
  due_date date not null,
  status text not null default 'unpaid' check (status in ('unpaid', 'submitted', 'paid')),
  utr text,                          -- UPI transaction reference given by resident
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (flat_id, period)
);

create table sos (
  id bigint generated always as identity primary key,
  member_id uuid not null default auth.uid() references members on delete cascade,
  flat_id bigint references flats on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references members on delete set null
);

create table push_subs (
  endpoint text primary key,
  member_id uuid not null default auth.uid() references members on delete cascade,
  sub jsonb not null
);

-- ---------------------------------------------------------------- helpers

-- security definer so policies can read members without recursing into its own RLS
create function my_role() returns role_t language sql stable security definer set search_path = public as
$$ select role from members where id = auth.uid() and status = 'approved' $$;

create function my_flat() returns bigint language sql stable security definer set search_path = public as
$$ select flat_id from members where id = auth.uid() and status = 'approved' $$;

create function has_role(variadic roles role_t[]) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role() = any (roles), false) $$;

create function is_member() returns boolean language sql stable security definer set search_path = public as
$$ select my_role() is not null $$;

-- Plates are stored as MH12AB1234: upper case, no spaces or dashes, so searches always match.
create function norm_plate(p text) returns text language sql immutable as
$$ select nullif(upper(regexp_replace(p, '[^A-Za-z0-9]', '', 'g')), '') $$;

create function trg_norm_plate() returns trigger language plpgsql as $$
begin
  new.plate := norm_plate(new.plate);
  return new;
end $$;
create trigger norm before insert or update on vehicles for each row execute function trg_norm_plate();
create trigger norm before insert or update on blacklist for each row execute function trg_norm_plate();
create trigger norm before insert or update on passes for each row execute function trg_norm_plate();
create trigger norm before insert or update on gate_log for each row execute function trg_norm_plate();
alter table vehicles add check (plate ~ '^[A-Z0-9]{4,12}$');

-- Only an admin may change role, approval status or flat (stops self-promotion).
create function trg_members_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') and auth.uid() is not null and
     (new.role, new.status, new.flat_id, new.id) is distinct from (old.role, old.status, old.flat_id, old.id) then
    raise exception 'Only an admin can change role, status or flat';
  end if;
  return new;
end $$;
create trigger guard before update on members for each row execute function trg_members_guard();

create function trg_vehicle_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from vehicles where flat_id = new.flat_id) >= (select max_vehicles_per_flat from settings) then
    raise exception 'Vehicle limit for this flat reached';
  end if;
  return new;
end $$;
create trigger lim before insert on vehicles for each row execute function trg_vehicle_limit();

-- 6-digit pass code, unique among passes that are still valid.
create function trg_pass_code() returns trigger language plpgsql security definer set search_path = public as $$
begin
  loop
    new.code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from passes where code = new.code and valid_to > now());
  end loop;
  return new;
end $$;
create trigger code before insert on passes for each row execute function trg_pass_code();

create function trg_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger touch before update on complaints for each row execute function trg_touch();

-- Directory: everyone approved sees names and flats; phone only if shared, or to staff/guards.
create view directory as
  select m.id, m.name, m.role, m.flat_id, f.tower, f.number, m.is_owner,
         case when m.show_phone or has_role('admin', 'committee', 'guard') then m.phone end as phone
  from members m left join flats f on f.id = m.flat_id
  where m.status = 'approved' and is_member();
revoke all on directory from anon;

-- ---------------------------------------------------------------- RPCs

-- Resident answers a visitor waiting at the gate.
create function respond_entry(entry_id bigint, allow boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update gate_log
     set status = case when allow then 'inside' else 'denied' end,
         in_at = case when allow then now() end,
         responded_by = auth.uid()
   where id = entry_id and status = 'waiting' and flat_id = my_flat();
  if not found then raise exception 'Entry not found or already answered'; end if;
end $$;

-- Guard checks a guest's pass code; logs the entry if valid.
create function use_pass(p_code text, p_gate text default null) returns gate_log
language plpgsql security definer set search_path = public as $$
declare p passes; e gate_log;
begin
  if not has_role('guard', 'admin', 'committee') then raise exception 'Not allowed'; end if;
  select * into p from passes
   where code = trim(p_code) and now() between valid_from and valid_to and (multi_use or used_at is null)
   for update;
  if not found then raise exception 'Invalid or expired code'; end if;
  update passes set used_at = now() where id = p.id;
  insert into gate_log (kind, name, phone, plate, flat_id, pass_id, status, in_at, gate)
  values ('guest', p.guest_name, p.guest_phone, p.plate, p.flat_id, p.id, 'inside', now(), p_gate)
  returning * into e;
  return e;
end $$;

-- Resident vehicle in/out. p_at lets the guard app replay entries saved while offline.
create function vehicle_move(p_vehicle bigint, p_dir text, p_gate text default null, p_at timestamptz default now())
returns gate_log language plpgsql security definer set search_path = public as $$
declare v vehicles; e gate_log;
begin
  if not has_role('guard', 'admin', 'committee') then raise exception 'Not allowed'; end if;
  if p_dir not in ('in', 'out') then raise exception 'Direction must be in or out'; end if;
  select * into v from vehicles where id = p_vehicle and status = 'approved';
  if not found then raise exception 'Vehicle not registered'; end if;
  -- close any open visit first (covers a missed exit)
  update gate_log set status = 'out', out_at = p_at,
         note = case when p_dir = 'in' then 'exit not recorded' else note end
   where vehicle_id = v.id and status = 'inside'
  returning * into e;
  if p_dir = 'in' then
    insert into gate_log (kind, plate, flat_id, vehicle_id, status, in_at, gate)
    values ('resident_vehicle', v.plate, v.flat_id, v.id, 'inside', p_at, p_gate) returning * into e;
  elsif e.id is null then  -- left without a recorded entry
    insert into gate_log (kind, plate, flat_id, vehicle_id, status, out_at, gate)
    values ('resident_vehicle', v.plate, v.flat_id, v.id, 'out', p_at, p_gate) returning * into e;
  end if;
  return e;
end $$;

-- Resident reports a UPI payment.
create function submit_payment(p_bill bigint, p_utr text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_utr, ''))) < 6 then raise exception 'Enter the UPI reference (UTR) number'; end if;
  update bills set status = 'submitted', utr = trim(p_utr)
   where id = p_bill and flat_id = my_flat() and status in ('unpaid', 'submitted');
  if not found then raise exception 'Bill not found or already paid'; end if;
end $$;

-- Treasurer creates a month's bills for every flat: sqft * rate + fixed.
create function generate_bills(p_period text, p_due date, p_rate numeric, p_fixed numeric) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not has_role('admin', 'treasurer') then raise exception 'Not allowed'; end if;
  insert into bills (flat_id, period, amount, due_date)
  select id, p_period, round(coalesce(sqft, 0) * p_rate + p_fixed, 2), p_due from flats
  on conflict (flat_id, period) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- RPCs are for signed-in users only.
revoke execute on function respond_entry, use_pass, vehicle_move, submit_payment, generate_bills from public, anon;

-- ---------------------------------------------------------------- RLS

alter table settings enable row level security;
alter table flats enable row level security;
alter table members enable row level security;
alter table vehicles enable row level security;
alter table blacklist enable row level security;
alter table passes enable row level security;
alter table gate_log enable row level security;
alter table notices enable row level security;
alter table complaints enable row level security;
alter table bills enable row level security;
alter table sos enable row level security;
alter table push_subs enable row level security;

create policy read on settings for select using (auth.uid() is not null);
create policy write on settings for update using (has_role('admin'));

-- flat numbers are needed by people still signing up
create policy read on flats for select using (auth.uid() is not null);
create policy write on flats for all using (has_role('admin')) with check (has_role('admin'));

create policy read on members for select
  using (id = auth.uid() or has_role('admin', 'committee', 'treasurer', 'guard'));
create policy signup on members for insert
  with check (id = auth.uid() and role = 'resident' and status = 'pending');
create policy edit on members for update using (id = auth.uid() or has_role('admin'));
create policy remove on members for delete using (has_role('admin'));

create policy read on vehicles for select
  using (flat_id = my_flat() or has_role('admin', 'committee', 'guard'));
create policy add on vehicles for insert
  with check ((flat_id = my_flat() and status = 'pending') or has_role('admin', 'committee'));
create policy edit on vehicles for update using (has_role('admin', 'committee'));
create policy remove on vehicles for delete using (flat_id = my_flat() or has_role('admin', 'committee'));

create policy read on blacklist for select using (has_role('admin', 'committee', 'guard'));
create policy write on blacklist for all using (has_role('admin', 'committee')) with check (has_role('admin', 'committee'));

create policy read on passes for select using (flat_id = my_flat() or has_role('admin', 'committee', 'guard'));
create policy add on passes for insert with check (flat_id = my_flat() and created_by = auth.uid());
create policy remove on passes for delete using (flat_id = my_flat() or has_role('admin', 'committee'));

create policy read on gate_log for select using (flat_id = my_flat() or has_role('admin', 'committee', 'guard'));
create policy add on gate_log for insert with check (has_role('admin', 'committee', 'guard'));
create policy edit on gate_log for update using (has_role('admin', 'committee', 'guard'));

create policy read on notices for select using (is_member());
create policy write on notices for all using (has_role('admin', 'committee')) with check (has_role('admin', 'committee'));

create policy read on complaints for select using (flat_id = my_flat() or created_by = auth.uid() or has_role('admin', 'committee'));
create policy add on complaints for insert with check (created_by = auth.uid() and is_member() and flat_id is not distinct from my_flat());
create policy edit on complaints for update using (has_role('admin', 'committee'));

create policy read on bills for select using (flat_id = my_flat() or has_role('admin', 'committee', 'treasurer'));
create policy write on bills for all using (has_role('admin', 'treasurer')) with check (has_role('admin', 'treasurer'));

create policy read on sos for select using (member_id = auth.uid() or has_role('admin', 'committee', 'guard'));
create policy add on sos for insert with check (member_id = auth.uid() and is_member() and flat_id is not distinct from my_flat());
create policy edit on sos for update using (has_role('admin', 'committee', 'guard'));

create policy own on push_subs for all using (member_id = auth.uid()) with check (member_id = auth.uid());

-- ---------------------------------------------------------------- storage & realtime

-- Photos live in a private bucket at <folder>/<flat_id>/<uuid>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 524288, array['image/jpeg']);

create policy photos_read on storage.objects for select using (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text));
create policy photos_add on storage.objects for insert with check (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text));

alter publication supabase_realtime add table gate_log, sos;
