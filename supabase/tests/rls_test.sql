-- Security self-check. Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
-- Everything runs in a transaction and is rolled back.
begin;
truncate attendance, posts, workers, gate_log, passes, vehicles, bills, complaints, notices, sos, push_subs, blacklist, members, flats restart identity cascade;
delete from auth.users;

-- act as a signed-in user
create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_root() returns void language sql as $$ select set_config('role', 'postgres', true) $$;
-- expect a statement to fail
create function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@x'),
  ('00000000-0000-0000-0000-000000000001', 'r1@x'),
  ('00000000-0000-0000-0000-000000000002', 'r2@x'),
  ('00000000-0000-0000-0000-00000000000b', 'guard@x'),
  ('00000000-0000-0000-0000-00000000000c', 'pending@x');
insert into flats (tower, number, sqft) values ('A', '101', 1000), ('A', '102', 1500);
insert into members (id, name, phone, flat_id, role, status, show_phone) values
  ('00000000-0000-0000-0000-00000000000a', 'Admin', '900', null, 'admin', 'approved', false),
  ('00000000-0000-0000-0000-000000000001', 'R1', '901', 1, 'resident', 'approved', false),
  ('00000000-0000-0000-0000-000000000002', 'R2', '902', 2, 'resident', 'approved', true),
  ('00000000-0000-0000-0000-00000000000b', 'Guard', '909', null, 'guard', 'approved', false);
insert into vehicles (flat_id, plate, status) values (1, 'mh-12 ab 1234', 'approved'), (2, 'KA01XY9999', 'approved');

do $$
declare e gate_log; code text; n int;
begin
  assert (select plate from vehicles where flat_id = 1) = 'MH12AB1234', 'plate normalised';

  -- pending user: can sign up as resident only, sees nothing private
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
  assert pg_temp.fails($q$insert into members (id, name, role, status) values ('00000000-0000-0000-0000-00000000000c', 'P', 'admin', 'approved')$q$), 'cannot sign up as admin';
  insert into members (id, name, flat_id) values ('00000000-0000-0000-0000-00000000000c', 'P', 1);
  assert (select count(*) from vehicles) = 0, 'pending sees no vehicles';
  assert (select count(*) from directory) = 0, 'pending sees no directory';
  assert (select count(*) from flats) = 2, 'pending can pick a flat';
  perform pg_temp.as_root();

  -- resident 1
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert pg_temp.fails($q$update members set role = 'admin' where id = '00000000-0000-0000-0000-000000000001'$q$), 'no self-promotion';
  update members set name = 'Resident One' where id = '00000000-0000-0000-0000-000000000001';
  assert (select count(*) from members) = 1, 'resident sees only own member row';
  assert (select phone from directory where name = 'R2') = '902', 'shared phone visible';
  assert (select phone from directory where name = 'Admin') is null, 'hidden phone hidden';
  assert (select count(*) from vehicles) = 1, 'resident sees only own vehicles';
  assert pg_temp.fails($q$insert into vehicles (flat_id, plate) values (2, 'KA02ZZ1111')$q$), 'cannot add vehicle to other flat';
  assert pg_temp.fails($q$insert into vehicles (flat_id, plate, status) values (1, 'KA02ZZ1111', 'approved')$q$), 'cannot self-approve vehicle';
  insert into vehicles (flat_id, plate) values (1, 'KA02ZZ1111');
  assert pg_temp.fails($q$update vehicles set status = 'approved' where plate = 'KA02ZZ1111'$q$) or
         (select status from vehicles where plate = 'KA02ZZ1111') = 'pending', 'cannot approve own vehicle';
  insert into passes (flat_id, guest_name, plate) values (1, 'Guest G', 'TN 09 Q 7') returning passes.code into code;
  assert code ~ '^\d{6}$', 'pass code is 6 digits';
  assert pg_temp.fails($q$insert into passes (flat_id, guest_name) values (2, 'x')$q$), 'cannot create pass for other flat';
  assert pg_temp.fails($q$insert into gate_log (kind, flat_id, status) values ('guest', 1, 'inside')$q$), 'resident cannot write gate log';
  assert pg_temp.fails($q$select use_pass('000000')$q$), 'resident cannot use passes';
  insert into sos (flat_id) values (1);
  perform pg_temp.as_root();

  -- guard
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert (select count(*) from vehicles) = 3, 'guard sees all vehicles';
  assert (select count(*) from sos where resolved_at is null) = 1, 'guard sees SOS';
  e := use_pass(code, 'Main');
  assert e.status = 'inside' and e.flat_id = 1 and e.plate = 'TN09Q7', 'pass logs entry';
  assert pg_temp.fails(format('select use_pass(%L)', code)), 'single-use pass cannot be reused';
  e := vehicle_move((select id from vehicles where plate = 'MH12AB1234'), 'in', 'Main');
  assert e.status = 'inside', 'vehicle in';
  e := vehicle_move((select id from vehicles where plate = 'MH12AB1234'), 'in', 'Main');
  assert (select count(*) from gate_log where plate = 'MH12AB1234' and status = 'inside') = 1, 'missed exit closed';
  e := vehicle_move((select id from vehicles where plate = 'MH12AB1234'), 'out', 'Main');
  assert e.status = 'out' and e.out_at is not null, 'vehicle out';
  e := vehicle_move((select id from vehicles where plate = 'KA01XY9999'), 'out');
  assert e.status = 'out' and e.in_at is null, 'exit without entry still logged';
  assert pg_temp.fails($q$select vehicle_move((select id from vehicles where plate = 'KA02ZZ1111'), 'in')$q$), 'pending vehicle refused';
  insert into gate_log (kind, name, flat_id) values ('delivery', 'Swiggy', 1), ('guest', 'Stranger', 2);
  assert pg_temp.fails($q$select generate_bills('2026-12', '2026-12-10', 2, 100)$q$), 'guard cannot bill';
  update sos set resolved_at = now(), resolved_by = auth.uid();
  perform pg_temp.as_root();

  -- resident 1 answers only their own visitors
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  perform respond_entry((select id from gate_log where name = 'Swiggy'), true);
  assert (select status from gate_log where name = 'Swiggy') = 'inside', 'resident approved visitor';
  assert pg_temp.fails($q$select respond_entry((select id from gate_log where name = 'Stranger'), true)$q$), 'cannot answer other flat';
  assert not exists (select 1 from gate_log where flat_id = 2), 'cannot see other flat log';
  perform pg_temp.as_root();

  -- admin: bills
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
  n := generate_bills('2026-12', '2026-12-10', 2, 100);
  assert n = 2, 'bills generated';
  assert generate_bills('2026-12', '2026-12-10', 2, 100) = 0, 'no duplicate bills';
  assert (select amount from bills where flat_id = 2) = 3100, 'amount = sqft*rate + fixed';
  update members set status = 'approved' where id = '00000000-0000-0000-0000-00000000000c';
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from bills) = 1, 'resident sees own bill';
  assert pg_temp.fails($q$update bills set status = 'paid'$q$) or not exists (select 1 from bills where status = 'paid'), 'cannot mark own bill paid';
  assert pg_temp.fails($q$select submit_payment((select id from bills limit 1), '12')$q$), 'short UTR refused';
  perform submit_payment((select id from bills limit 1), '412345678901');
  assert (select status from bills) = 'submitted', 'payment submitted';
  assert pg_temp.fails($q$insert into notices (title, body) values ('x', 'y')$q$), 'resident cannot post notice';
  perform pg_temp.as_root();

  -- anon sees nothing
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  assert (select count(*) from flats) = 0 and (select count(*) from gate_log) = 0, 'anon sees nothing';
  perform pg_temp.as_root();

  raise notice 'ALL RLS CHECKS PASSED';
end $$;

-- staff routing and Super Admin protection
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000d', 'super@x'),
  ('00000000-0000-0000-0000-00000000000e', 'mst@x'),
  ('00000000-0000-0000-0000-00000000000f', 'hk@x');
insert into members (id, name, role, status, is_super, department) values
  ('00000000-0000-0000-0000-00000000000d', 'Super', 'admin', 'approved', true, null),
  ('00000000-0000-0000-0000-00000000000e', 'MST', 'staff', 'approved', false, 'mst'),
  ('00000000-0000-0000-0000-00000000000f', 'HK', 'staff', 'approved', false, 'housekeeping');

do $$
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  insert into complaints (flat_id, category, description) values (1, 'Lift', 'stuck'), (1, 'Cleaning', 'dirty lobby'), (1, 'Noise', 'party');
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
  assert (select count(*) from complaints) = 1 and (select category from complaints) = 'Lift', 'MST sees only its complaints';
  update complaints set status = 'resolved', staff_note = 'fixed' where category = 'Lift';
  assert pg_temp.fails($q$update complaints set description = 'changed' where category = 'Lift'$q$), 'staff cannot edit resident text';
  assert (select count(*) from gate_log) = 0 and (select count(*) from bills) = 0 and (select count(*) from vehicles) = 0, 'staff sees no gate, bills, vehicles';
  assert (select count(*) from directory) > 0, 'staff sees directory';
  assert pg_temp.fails($q$update members set department = 'stp' where id = '00000000-0000-0000-0000-00000000000e'$q$), 'staff cannot change own department';
  perform pg_temp.as_root();
  assert (select status from complaints where category = 'Lift') = 'resolved', 'MST resolved it';

  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
  assert (select count(*) from complaints) = 1 and (select category from complaints) = 'Cleaning', 'housekeeping sees only cleaning';
  assert (select count(*) from complaints where category = 'Noise') = 0, 'unrouted category stays with committee';
  perform pg_temp.as_root();

  -- normal admin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
  assert pg_temp.fails($q$update members set role = 'admin' where name = 'R2'$q$), 'normal admin cannot make admins';
  assert pg_temp.fails($q$update members set role = 'resident' where name = 'Super'$q$), 'normal admin cannot demote super';
  assert pg_temp.fails($q$update members set status = 'rejected' where name = 'Super'$q$), 'normal admin cannot block super';
  delete from members where name = 'Super';
  assert exists (select 1 from members where name = 'Super'), 'normal admin cannot delete super';
  update members set department = 'stp' where name = 'HK';
  assert (select department from members where name = 'HK') = 'stp', 'admin can assign departments';
  assert pg_temp.fails($q$update members set is_super = true where name = 'Admin'$q$), 'admin cannot make self super';
  perform pg_temp.as_root();

  -- super admin
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  assert is_super(), 'super recognised';
  update members set role = 'admin' where name = 'R2';
  update members set role = 'resident' where name = 'R2';
  update members set status = 'rejected' where name = 'Admin';
  assert (select status from members where name = 'Admin') = 'rejected', 'super can remove an admin';
  assert pg_temp.fails($q$update members set role = 'resident' where name = 'Super'$q$), 'super cannot be changed from the app, even by self';
  perform pg_temp.as_root();

  raise notice 'ALL STAFF / SUPER ADMIN CHECKS PASSED';
end $$;

-- staff registry, team directory, attendance
do $$
declare g bigint; hk bigint; cleaner bigint; code text;
begin
  select id into g from workers where member_id = '00000000-0000-0000-0000-00000000000b';
  select id into hk from workers where member_id = '00000000-0000-0000-0000-00000000000f';
  assert g is not null and (select team from workers where id = g) = 'security', 'guard auto-added to registry';
  assert (select team from workers where id = hk) = 'stp', 'department change follows to registry';
  insert into workers (name, team, id_number, shift_start) values ('Lakshmi', 'housekeeping', 'XXXX1234', '08:00') returning id into cleaner;
  insert into posts (name) values ('Main Gate') returning posts.code into code;

  -- resident: sees staff list without ID numbers, nothing else
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from team_directory) = 4, 'residents see the staff list';
  assert (select count(*) from workers) = 0 and (select count(*) from posts) = 0 and (select count(*) from attendance) = 0, 'residents see no registry, posts or attendance';
  assert pg_temp.fails(format('select mark_attendance(%s, null, null)', cleaner)), 'resident cannot mark attendance';
  assert pg_temp.fails($q$select mark_attendance(null, 'x', null)$q$), 'resident is not staff';
  update members set photo = 'avatars/1/me.jpg' where id = auth.uid();
  assert (select photo from directory where id = auth.uid()) = 'avatars/1/me.jpg', 'member sets own photo';
  perform pg_temp.as_root();

  -- staff with the app: self check-in needs the post QR
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
  assert pg_temp.fails($q$select mark_attendance(null, 'WRONG', null)$q$), 'self check-in needs a valid post code';
  assert mark_attendance(null, lower(code), 'attendance/none/s.jpg') = 'in', 'staff checks in';
  assert pg_temp.fails(format('select mark_attendance(null, %L, null)', code)), 'double scan blocked';
  assert (select count(*) from attendance) = 1, 'staff sees own attendance only';
  assert pg_temp.fails(format('select mark_attendance(%s, null, null)', cleaner)), 'staff cannot mark others';
  assert pg_temp.fails($q$insert into attendance (worker_id) values (1)$q$), 'no direct inserts';
  assert (select count(*) from workers) = 1, 'staff sees own registry row only';
  perform pg_temp.as_root();

  -- security marks a cleaner without a phone, and checks out
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert mark_attendance(cleaner, null, null) = 'in', 'guard marks cleaner in';
  assert (select count(*) from attendance) = 2, 'guard sees all attendance';
  update workers set team = 'mst';
  assert (select team from workers where id = cleaner) = 'housekeeping', 'guard cannot edit registry';
  perform pg_temp.as_root();
  update attendance set in_at = now() - interval '9 hours' where worker_id = cleaner;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert mark_attendance(cleaner, null, null) = 'out', 'guard marks cleaner out';
  perform pg_temp.as_root();
  assert (select out_at is not null from attendance where worker_id = cleaner), 'checked out';

  -- leaving the staff role removes them from the list
  perform set_config('request.jwt.claims', '', true);  -- as the SQL Editor
  update members set role = 'resident' where id = '00000000-0000-0000-0000-00000000000f';
  assert not (select active from workers where id = hk), 'ex-staff deactivated';

  raise notice 'ALL REGISTRY / ATTENDANCE CHECKS PASSED';
end $$;

rollback;
