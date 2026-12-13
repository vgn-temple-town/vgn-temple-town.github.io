-- Speed-up for 1,000 members: the security rules on the big tables called my_flat() / has_role()
-- once per ROW. Wrapped in (select ...), Postgres runs them once per REQUEST. Same rules, same results.
-- Safe to run once (or again) in the Supabase SQL Editor.

alter policy read on gate_log using (flat_id = (select my_flat()) or (select has_role('admin', 'committee', 'guard')));
alter policy edit on gate_log using ((select has_role('admin', 'committee', 'guard')));
alter policy read on vehicles using (flat_id = (select my_flat()) or (select has_role('admin', 'committee', 'guard')));
alter policy read on members using (id = (select auth.uid()) or (select has_role('admin', 'committee', 'treasurer', 'guard')));
alter policy read on bills using (flat_id = (select my_flat()) or (select has_role('admin', 'committee', 'treasurer')));
alter policy read on passes using (flat_id = (select my_flat()) or (select has_role('admin', 'committee', 'guard')));
alter policy read on sos using (member_id = (select auth.uid()) or (select has_role('admin', 'committee', 'guard')));
alter policy read on notices using ((select is_member()));
alter policy read on flats using ((select auth.uid()) is not null);
alter policy read on complaints using (
  flat_id = (select my_flat()) or created_by = (select auth.uid()) or (select has_role('admin', 'committee')) or dept_for(category) = (select my_dept()));
alter policy read on attendance using (
  (select has_role('admin', 'committee', 'guard')) or worker_id in (select id from workers where member_id = (select auth.uid())));

create or replace view directory as
  select m.id, m.name, m.role, m.flat_id, f.tower, f.number, m.is_owner,
         case when m.show_phone or (select has_role('admin', 'committee', 'guard')) then m.phone end as phone,
         m.department, m.photo
  from members m left join flats f on f.id = m.flat_id
  where m.status = 'approved' and (select is_member());

-- resident home: "waiting at the gate for my flat"
create index if not exists gate_log_flat_status on gate_log (flat_id, status);

-- Free photo storage (1 GB on the free plan): admins can delete old visitor photos and attendance selfies.
drop policy if exists photos_remove on storage.objects;
create policy photos_remove on storage.objects for delete using (
  bucket_id = 'photos' and (storage.foldername(name))[1] in ('gate', 'attendance') and (select has_role('admin')));
