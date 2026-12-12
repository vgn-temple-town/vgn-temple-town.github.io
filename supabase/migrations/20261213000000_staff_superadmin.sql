-- Staff role with departments (complaint routing) and a protected Super Admin.
-- Safe to run once in the Supabase SQL Editor on a database that has the Phase 1 setup.

alter type role_t add value if not exists 'staff';

alter table members
  add column if not exists department text check (department in ('housekeeping', 'stp', 'mst')),
  add column if not exists is_super boolean not null default false;

-- role compared as text: a newly added enum value can't be used as a literal in the same transaction
create or replace function my_dept() returns text language sql stable security definer set search_path = public as
$$ select department from members where id = auth.uid() and status = 'approved' and role::text = 'staff' $$;

create or replace function is_super() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select is_super from members where id = auth.uid() and status = 'approved' and role = 'admin'), false) $$;

-- Which department handles which complaint category.
create or replace function dept_for(category text) returns text language sql immutable as $$
  select case category
    when 'Cleaning' then 'housekeeping'
    when 'Water supply' then 'stp'
    when 'Plumbing' then 'mst'
    when 'Electrical' then 'mst'
    when 'Lift' then 'mst'
  end $$;

-- Admins manage members, but only the Super Admin can grant or remove admin rights,
-- nobody can change a Super Admin from the app, and is_super is set only from SQL.
create or replace function trg_members_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;  -- SQL Editor / service role
  if new.is_super is distinct from old.is_super then
    raise exception 'Super Admin can only be changed by the project owner';
  end if;
  if (new.role, new.status, new.flat_id, new.id, new.department) is distinct from (old.role, old.status, old.flat_id, old.id, old.department) then
    if not has_role('admin') then
      raise exception 'Only an admin can change role, status, flat or department';
    end if;
    if old.is_super then
      raise exception 'The Super Admin cannot be changed from the app';
    end if;
    if (old.role = 'admin' or new.role = 'admin') and (new.role, new.status) is distinct from (old.role, old.status) and not is_super() then
      raise exception 'Only the Super Admin can add or remove admins';
    end if;
  end if;
  return new;
end $$;

drop policy if exists remove on members;
create policy remove on members for delete
  using (has_role('admin') and not is_super and (role <> 'admin' or is_super()));

-- Staff see and update only complaints routed to their department.
drop policy if exists read on complaints;
create policy read on complaints for select using (
  flat_id = my_flat() or created_by = auth.uid() or has_role('admin', 'committee') or dept_for(category) = my_dept());
drop policy if exists edit on complaints;
create policy edit on complaints for update using (has_role('admin', 'committee') or dept_for(category) = my_dept());

-- Staff may change only the status and note, not what the resident wrote.
create or replace function trg_complaint_staff() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not has_role('admin', 'committee') and
     (new.flat_id, new.created_by, new.category, new.description, new.photo) is distinct from
     (old.flat_id, old.created_by, old.category, old.description, old.photo) then
    raise exception 'Staff can only update the status and note';
  end if;
  return new;
end $$;
drop trigger if exists staff_edit on complaints;
create trigger staff_edit before update on complaints for each row execute function trg_complaint_staff();

-- Staff can open complaint photos.
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select using (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')));

drop policy if exists photos_add on storage.objects;
create policy photos_add on storage.objects for insert with check (
  bucket_id = 'photos' and (has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')));

-- Directory shows the department.
create or replace view directory as
  select m.id, m.name, m.role, m.flat_id, f.tower, f.number, m.is_owner,
         case when m.show_phone or has_role('admin', 'committee', 'guard') then m.phone end as phone,
         m.department
  from members m left join flats f on f.id = m.flat_id
  where m.status = 'approved' and is_member();

-- The first admin (the person who set up the society) becomes Super Admin.
update members set is_super = true
 where id = (select id from members where role = 'admin' order by created_at limit 1)
   and not exists (select 1 from members where is_super);
