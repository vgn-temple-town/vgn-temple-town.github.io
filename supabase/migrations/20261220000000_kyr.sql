-- Know Your Resident (KYR) register: one row per flat. Admin/EC see all; a resident sees and updates their own flat.

-- L Block has 19 flats per floor (x17-x19 were missing).
insert into flats (tower, number)
select 'L', f::text || lpad(n::text, 2, '0') from generate_series(1, 4) f, generate_series(17, 19) n
on conflict (tower, number) do nothing;

create table if not exists kyr (
  flat_id bigint primary key references flats on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'vacant')),
  occupancy text check (occupancy in ('owner', 'tenant')),
  occupant_name text,
  occupant_phone text,
  owner_name text,
  owner_phone text,
  alt_phone text,
  eb_name text,
  tax_name text,
  issued_on date,
  submitted_on date,
  note text,
  updated_by uuid references members on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table kyr enable row level security;

drop policy if exists read on kyr;
create policy read on kyr for select using ((select has_role('admin', 'committee')) or flat_id = (select my_flat()));
drop policy if exists add on kyr;
create policy add on kyr for insert with check ((select has_role('admin', 'committee')) or flat_id = (select my_flat()));
drop policy if exists edit on kyr;
create policy edit on kyr for update using ((select has_role('admin', 'committee')) or flat_id = (select my_flat()))
  with check ((select has_role('admin', 'committee')) or flat_id = (select my_flat()));
drop policy if exists remove on kyr;
create policy remove on kyr for delete using ((select has_role('admin')));

-- stamp who changed it; a resident saving their own form marks it submitted
create or replace function trg_kyr_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
    if not has_role('admin', 'committee') then
      new.status := 'submitted';
      new.submitted_on := coalesce(new.submitted_on, (now() at time zone 'Asia/Kolkata')::date);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists kyr_stamp on kyr;
create trigger kyr_stamp before insert or update on kyr for each row execute function trg_kyr_stamp();

-- which register entry a phone number belongs to (admin/EC only), for one-tap approval of new sign-ups
create or replace function kyr_match(p_phone text) returns table (flat_id bigint, name text) language sql stable security definer set search_path = public as $$
  select k.flat_id, case right(regexp_replace(p_phone, '\D', '', 'g'), 10)
    when right(regexp_replace(coalesce(k.owner_phone, ''), '\D', '', 'g'), 10) then coalesce(k.owner_name, k.occupant_name)
    else coalesce(k.occupant_name, k.owner_name) end
  from kyr k
  where has_role('admin', 'committee') and length(regexp_replace(p_phone, '\D', '', 'g')) >= 10
    and right(regexp_replace(p_phone, '\D', '', 'g'), 10) in (
      right(regexp_replace(coalesce(k.occupant_phone, ''), '\D', '', 'g'), 10),
      right(regexp_replace(coalesce(k.owner_phone, ''), '\D', '', 'g'), 10),
      right(regexp_replace(coalesce(k.alt_phone, ''), '\D', '', 'g'), 10))
$$;
