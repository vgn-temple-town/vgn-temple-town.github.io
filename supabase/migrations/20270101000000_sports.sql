-- New Year 2027 sports: residents enrol from the public page web/sports.html without an account.
-- The public can only add entries, through sports_enroll(); only Admin/EC can read or remove them.
create table if not exists sports_entries (
  id bigint generated always as identity primary key,
  category text not null,
  sport text not null,
  name text not null check (length(name) between 2 and 60),
  age int not null,
  flat_id bigint not null references flats on delete cascade,
  phone text not null check (phone ~ '^[6-9]\d{9}$'),
  created_at timestamptz not null default now(),
  constraint sports_category_sport check (
    (category in ('Kids', 'Men') and sport in ('Cricket', 'Badminton', 'Chess', 'Carrom'))
    or (category in ('Girls', 'Women') and sport in ('Chess', 'Carrom', 'Badminton', 'Tennikoit'))),
  constraint sports_age check (case when category in ('Kids', 'Girls') then age between 5 and 13 else age between 14 and 100 end)
);
create unique index if not exists sports_entry_once on sports_entries (flat_id, lower(name), category, sport);
alter table sports_entries enable row level security;
revoke all on sports_entries from anon, authenticated;
grant select, delete on sports_entries to authenticated;

drop policy if exists read on sports_entries;
create policy read on sports_entries for select using ((select has_role('admin', 'committee')));
drop policy if exists remove on sports_entries;
create policy remove on sports_entries for delete using ((select has_role('admin', 'committee')));

-- Returns the sports newly added; ones this person already entered are left out.
create or replace function sports_enroll(p_category text, p_sports text[], p_name text, p_age int, p_block text, p_door text, p_phone text)
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_flat bigint;
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_added text[];
begin
  if length(v_phone) = 12 and v_phone like '91%' then v_phone := substr(v_phone, 3);
  elsif length(v_phone) = 11 and v_phone like '0%' then v_phone := substr(v_phone, 2); end if;
  if length(v_name) not between 2 and 60 then raise exception 'Please enter your full name'; end if;
  if v_phone !~ '^[6-9]\d{9}$' then raise exception 'Please enter a 10-digit mobile number'; end if;
  if coalesce(cardinality(p_sports), 0) not between 1 and 4 then raise exception 'Please pick at least one game'; end if;
  if p_age is null or (p_category in ('Kids', 'Girls') and p_age not between 5 and 13) then raise exception 'Kids and Girls categories are for ages 5 to 13'; end if;
  if p_category in ('Men', 'Women') and p_age not between 14 and 100 then raise exception 'Men and Women categories are for ages 14 and above'; end if;

  -- the row lock makes the per-flat limit hold when several entries arrive together
  select id into v_flat from flats where tower = upper(trim(p_block)) and number = trim(p_door) for update;
  if v_flat is null then raise exception 'Block % has no door number %', p_block, p_door; end if;
  -- the page is public, so cap what one door can add
  if (select count(*) from sports_entries where flat_id = v_flat) + cardinality(p_sports) > 40 then
    raise exception 'Too many entries from this door. Please contact the committee'; end if;

  with ins as (
    insert into sports_entries (category, sport, name, age, flat_id, phone)
    select p_category, s, v_name, p_age, v_flat, v_phone from unnest(p_sports) s
    on conflict do nothing returning sport)
  select array_agg(sport) into v_added from ins;
  return coalesce(v_added, '{}');
end $$;
revoke execute on function sports_enroll from public;
grant execute on function sports_enroll to anon, authenticated;
