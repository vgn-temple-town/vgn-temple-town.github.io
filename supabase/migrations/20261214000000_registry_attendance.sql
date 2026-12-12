-- Member photos, staff registry (works for staff without the app), team directory,
-- duty posts with QR codes, and attendance.
-- Safe to run once in the Supabase SQL Editor after the two earlier migrations.

alter table members add column if not exists photo text;   -- storage path in bucket "photos"

-- ---------------------------------------------------------------- staff registry

create table workers (
  id bigint generated always as identity primary key,
  name text not null,
  phone text,
  team text not null check (team in ('security', 'housekeeping', 'stp', 'mst', 'other')),
  photo text,
  id_number text,                 -- ID proof number, admin only
  joined_on date,
  shift_start time,               -- expected start; used for "late" and "not in yet"
  shift_end time,
  member_id uuid unique references members on delete set null,   -- set when they use the app
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table workers enable row level security;
create policy read on workers for select using (has_role('admin', 'committee', 'guard') or member_id = auth.uid());
create policy manage on workers for all using (has_role('admin')) with check (has_role('admin'));

-- Approved Security / Staff app users get a registry row automatically, so they can mark attendance.
create or replace function trg_member_worker() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  t := case when new.status <> 'approved' then null
            when new.role::text = 'guard' then 'security'
            when new.role::text = 'staff' then coalesce(new.department, 'other') end;
  if t is null then
    update workers set member_id = null, active = false where member_id = new.id;
  else
    insert into workers (name, phone, team, member_id) values (new.name, new.phone, t, new.id)
    on conflict (member_id) do update set name = excluded.name, phone = coalesce(excluded.phone, workers.phone), team = t, active = true;
  end if;
  return new;
end $$;
create trigger member_worker after insert or update of role, status, department, name, phone on members
  for each row execute function trg_member_worker();

-- Members already approved as Security / Staff before this migration.
insert into workers (name, phone, team, member_id)
select name, phone, case when role::text = 'guard' then 'security' else coalesce(department, 'other') end, id
  from members where status = 'approved' and role::text in ('guard', 'staff')
on conflict (member_id) do nothing;

-- Everyone in the society can see the staff list (no ID numbers).
create view team_directory as
  select w.id, w.name, w.team, w.phone, coalesce(w.photo, m.photo) as photo, w.member_id
  from workers w left join members m on m.id = w.member_id
  where w.active and is_member();
revoke all on team_directory from anon;

-- Directory gets member photos.
create or replace view directory as
  select m.id, m.name, m.role, m.flat_id, f.tower, f.number, m.is_owner,
         case when m.show_phone or has_role('admin', 'committee', 'guard') then m.phone end as phone,
         m.department, m.photo
  from members m left join flats f on f.id = m.flat_id
  where m.status = 'approved' and is_member();

-- ---------------------------------------------------------------- attendance

-- A printed QR at each duty post (Main Gate, STP room ...). Staff scan it to check in.
create table posts (
  id bigint generated always as identity primary key,
  name text not null unique,
  code text not null unique default upper(substr(md5(random()::text), 1, 8))
);
alter table posts enable row level security;
create policy read on posts for select using (has_role('admin', 'committee', 'guard'));
create policy manage on posts for all using (has_role('admin')) with check (has_role('admin'));

create table attendance (
  id bigint generated always as identity primary key,
  worker_id bigint not null references workers on delete cascade,
  in_at timestamptz not null default now(),
  out_at timestamptz,
  post_id bigint references posts on delete set null,
  in_photo text,
  out_photo text,
  marked_by uuid references members on delete set null,
  check (out_at is null or out_at > in_at)
);
create unique index attendance_one_open on attendance (worker_id) where out_at is null;
create index on attendance (in_at);

alter table attendance enable row level security;
create policy read on attendance for select using (
  has_role('admin', 'committee', 'guard') or worker_id in (select id from workers where member_id = auth.uid()));
create policy fix on attendance for update using (has_role('admin'));
create policy remove on attendance for delete using (has_role('admin'));
-- inserts and check-outs only through mark_attendance()

-- Check in, or check out if already in. p_worker null = myself (must scan a post QR);
-- otherwise Security / EC / admin marks someone (e.g. staff without a phone).
create or replace function mark_attendance(p_worker bigint, p_post text, p_photo text)
returns text language plpgsql security definer set search_path = public as $$
declare w bigint; p bigint; open_row attendance;
begin
  if p_worker is null then
    select id into w from workers where member_id = auth.uid() and active;
    if w is null then raise exception 'You are not in the staff registry'; end if;
    select id into p from posts where code = upper(trim(p_post));
    if p is null then raise exception 'Scan the duty post QR code'; end if;
  else
    if not has_role('admin', 'committee', 'guard') then raise exception 'Not allowed'; end if;
    select id into w from workers where id = p_worker and active;
    if w is null then raise exception 'Staff member not found'; end if;
    select id into p from posts where code = upper(trim(p_post));
  end if;

  select * into open_row from attendance where worker_id = w and out_at is null;
  if found then
    if open_row.in_at > now() - interval '2 minutes' then raise exception 'Already checked in just now'; end if;
    update attendance set out_at = now(), out_photo = p_photo where id = open_row.id;
    return 'out';
  end if;
  insert into attendance (worker_id, post_id, in_photo, marked_by) values (w, p, p_photo, auth.uid());
  return 'in';
end $$;

alter publication supabase_realtime add table attendance;

-- ---------------------------------------------------------------- photos

-- Profile / staff photos ("avatars/...") are visible to every member; attendance selfies to managers.
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select using (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')
    or ((storage.foldername(name))[1] = 'avatars' and is_member())));

drop policy if exists photos_add on storage.objects;
create policy photos_add on storage.objects for insert with check (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')
    or ((storage.foldername(name))[1] in ('avatars', 'attendance') and is_member())));
