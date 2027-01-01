-- Security self-check. Run: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
-- Everything runs in a transaction and is rolled back.
begin;
truncate kyr, ledger_entries, contracts, invoice_reviews, invoices, cheques, attendance, posts, workers, gate_log, passes, vehicles, bills, complaints, notices, sos, push_subs, blacklist, members, flats restart identity cascade;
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
  assert pg_temp.fails($q$update members set flat_id = 1 where name = 'Super'$q$), 'normal admin cannot set super flat';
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
  update members set flat_id = 1, is_owner = true where name = 'Super';
  assert (select flat_id from members where name = 'Super') = 1, 'super can set own flat';
  assert pg_temp.fails($q$update members set flat_id = 2, role = 'resident' where name = 'Super'$q$), 'super cannot change own role with flat';
  assert pg_temp.fails($q$update members set status = 'rejected' where name = 'Super'$q$), 'super cannot block self';
  update members set flat_id = null where name = 'Super';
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

-- invoices and cheques
update settings set invoice_approvals = 2;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000010', 'ec1@x'), ('00000000-0000-0000-0000-000000000011', 'ec2@x'), ('00000000-0000-0000-0000-000000000012', 'tr@x');
insert into members (id, name, role, status) values
  ('00000000-0000-0000-0000-000000000010', 'EC1', 'committee', 'approved'),
  ('00000000-0000-0000-0000-000000000011', 'EC2', 'committee', 'approved'),
  ('00000000-0000-0000-0000-000000000012', 'Treasurer', 'treasurer', 'approved');

do $$
declare i1 bigint; i2 bigint; i3 bigint; c bigint;
begin
  -- treasurer adds invoices
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012');
  insert into invoices (vendor, invoice_no, amount, category, file) values ('Otis Lifts', 'INV-1', 12000, 'Lift AMC', 'invoices/none/a.pdf') returning id into i1;
  insert into invoices (vendor, invoice_no, amount, category) values ('Otis Lifts', 'INV-2', 3000, 'Lift AMC') returning id into i2;
  insert into invoices (vendor, invoice_no, amount, category) values ('Green Clean', 'G-9', 50000, 'Housekeeping') returning id into i3;
  assert pg_temp.fails($q$insert into invoices (vendor, invoice_no, amount, category) values ('otis lifts', 'INV-1', 1, 'x')$q$), 'duplicate invoice blocked';
  assert pg_temp.fails($q$insert into invoices (vendor, amount, category, status) values ('X', 1, 'x', 'approved')$q$), 'cannot add as approved';
  assert pg_temp.fails(format('select review_invoice(%s, true, null)', i1)), 'treasurer cannot approve';
  assert pg_temp.fails(format('select issue_cheque(array[%s], %L, %L, current_date, null)', i1, '100001', 'SBI')), 'no cheque before approval';
  assert pg_temp.fails(format('update invoices set status = %L where id = %s', 'approved', i1)), 'status cannot be set directly';
  perform pg_temp.as_root();

  -- residents, guards and staff see nothing
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from invoices) = 0 and (select count(*) from cheques) = 0, 'resident sees no invoices';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert (select count(*) from invoices) = 0, 'guard sees no invoices';
  perform pg_temp.as_root();

  -- two EC approvals needed
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000010');
  assert review_invoice(i1, true, null) = 'pending', 'one approval is not enough';
  assert review_invoice(i2, true, null) = 'pending', 'i2 first approval';
  assert pg_temp.fails(format('select review_invoice(%s, false, null)', i3)), 'reject needs a reason';
  assert review_invoice(i3, false, 'Rate too high') = 'rejected', 'rejected';
  perform pg_temp.as_root();
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000011');
  assert review_invoice(i1, true, 'ok') = 'approved', 'second approval approves';
  assert review_invoice(i2, true, null) = 'approved', 'i2 approved';
  assert pg_temp.fails(format('select review_invoice(%s, true, null)', i3)), 'cannot approve a rejected invoice';
  insert into invoices (vendor, amount, category) values ('Self', 10, 'Other') returning id into c;
  assert pg_temp.fails(format('select review_invoice(%s, true, null)', c)), 'cannot approve own invoice';
  perform pg_temp.as_root();

  -- approved invoices are locked
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012');
  update invoices set amount = 99999 where id = i1;
  perform pg_temp.as_root();
  assert (select amount from invoices where id = i1) = 12000, 'approved invoice cannot be edited';

  -- treasurer records the cheque for both Otis invoices
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012');
  assert pg_temp.fails(format('select issue_cheque(array[%s, %s], %L, %L, current_date, null)', i1, i3, '100001', 'SBI')), 'rejected invoice cannot be paid';
  c := issue_cheque(array[i1, i2], '100001', 'SBI', current_date, 'President, Treasurer');
  assert (select amount from cheques where id = c) = 15000, 'cheque amount = invoice total';
  assert (select count(*) from invoices where cheque_id = c and status = 'paid') = 2, 'invoices tagged';
  assert pg_temp.fails(format('select issue_cheque(array[%s], %L, %L, current_date, null)', i1, '100002', 'SBI')), 'cannot pay twice';
  perform set_cheque_status(c, 'cancelled');
  assert (select count(*) from invoices where status = 'approved' and cheque_id is null) = 2, 'cancel frees invoices';
  assert pg_temp.fails(format('select issue_cheque(array[%s], %L, %L, current_date, null)', i1, '100001', 'sbi')), 'cheque number cannot be reused';
  c := issue_cheque(array[i1, i2], '100002', 'SBI', current_date, null);
  perform set_cheque_status(c, 'cleared');
  assert (select status from cheques where id = c) = 'cleared', 'cleared';
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000010');
  assert pg_temp.fails(format('select set_cheque_status(%s, %L)', c, 'cancelled')), 'EC cannot change cheques';
  perform pg_temp.as_root();

  raise notice 'ALL INVOICE / CHEQUE CHECKS PASSED';
end $$;

-- ledger and contracts
update settings set opening_balance = 50000, opening_date = current_date - 30;
insert into bills (flat_id, period, amount, due_date, status, paid_at, utr) values (1, '2026-01', 2500, current_date, 'paid', now(), 'UTR1');

do $$
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000012');  -- treasurer
  insert into ledger_entries (kind, category, amount, ref) values ('income', 'Bank interest', 1000, 'FD-1');
  update ledger_entries set amount = 1;
  assert (select amount from ledger_entries) = 1000, 'entries cannot be edited';
  assert (select count(*) from ledger) = 3, 'ledger: bill + cheque + manual (cancelled cheque left out)';
  assert ledger_balance(current_date + 2) = 50000 + 2500 + 1000 - 15000, 'running balance';
  assert ledger_balance(current_date - 31) = 50000, 'opening balance before activity';
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000010');  -- EC member
  assert (select count(*) from ledger) = 3, 'EC sees the ledger';
  assert pg_temp.fails($q$insert into ledger_entries (kind, category, amount) values ('expense', 'Misc', 5)$q$), 'EC cannot add entries';
  insert into contracts (service, vendor, end_date, next_service) values ('Lift AMC', 'Otis', current_date + 20, current_date + 3);
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');  -- resident
  assert (select count(*) from ledger) = 0 and (select count(*) from ledger_entries) = 0 and (select count(*) from contracts) = 0, 'resident sees no accounts';
  assert ledger_balance(current_date) is null, 'resident gets no balance';
  assert pg_temp.fails($q$select * from ledger_all$q$), 'internal view blocked';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');  -- guard
  assert (select count(*) from ledger) = 0, 'guard sees no ledger';
  perform pg_temp.as_root();

  raise notice 'ALL LEDGER / CONTRACT CHECKS PASSED';
end $$;

-- KYR register
do $$
begin
  perform pg_temp.as_root();
  insert into kyr (flat_id, occupant_name, occupant_phone, owner_name, owner_phone) values
    (1, 'R1', '+91 98400 00001', 'Owner One', '9840000099'), (2, 'R2', '9840000002', null, null);

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from kyr) = 1 and (select flat_id from kyr) = 1, 'resident sees only own KYR';
  update kyr set occupancy = 'tenant', eb_name = 'Owner One', status = 'vacant' where flat_id = 1;
  assert (select status from kyr where flat_id = 1) = 'submitted', 'resident save marks submitted, cannot set vacant';
  assert (select submitted_on from kyr where flat_id = 1) is not null, 'submitted date stamped';
  update kyr set eb_name = 'x' where flat_id = 2;
  assert pg_temp.fails($q$insert into kyr (flat_id, occupant_name) values (2, 'hack') on conflict (flat_id) do update set occupant_name = 'hack'$q$), 'resident cannot write other flat';
  assert pg_temp.fails($q$update kyr set flat_id = 2 where flat_id = 1$q$), 'resident cannot move KYR to another flat';
  assert (select count(*) from kyr_match('9840000002')) = 0, 'resident cannot use phone lookup';
  perform pg_temp.as_root();
  assert (select eb_name from kyr where flat_id = 2) is null, 'other flat untouched';

  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert (select count(*) from kyr) = 0, 'guard sees no KYR';
  perform pg_temp.as_root();

  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  assert (select count(*) from kyr) = 2, 'super admin sees all KYR';
  update kyr set status = 'vacant' where flat_id = 2;
  assert (select status from kyr where flat_id = 2) = 'vacant', 'admin can mark vacant';
  assert (select flat_id from kyr_match('9840000001')) = 1, 'match occupant phone ignoring +91 and spaces';
  assert (select name from kyr_match('+919840000099')) = 'Owner One', 'match owner phone gives owner name';
  assert (select count(*) from kyr_match('12345')) = 0, 'short numbers never match';
  perform pg_temp.as_root();

  raise notice 'ALL KYR CHECKS PASSED';
end $$;

-- sports: the public can only enrol; only Admin/EC read or remove
do $$
begin
  update settings set sports_whatsapp = null;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  assert sports_enroll('Kids', '{Chess,Carrom}', ' Anu  R ', 9, 'a', '101', '+91 98400 00001') = '{Chess,Carrom}', 'public can enrol';
  assert sports_enroll('Kids', '{Chess,Cricket}', 'anu r', 9, 'A', '101', '09840000001') = '{Cricket}', 'same entry is not added twice';
  assert pg_temp.fails($q$select sports_enroll('Kids', '{Chess}', 'Old', 14, 'A', '101', '9840000001')$q$), 'above 13 cannot enter Kids';
  assert pg_temp.fails($q$select sports_enroll('Men', '{Chess}', 'Young', 13, 'A', '101', '9840000001')$q$), '13 and under cannot enter Men';
  assert pg_temp.fails($q$select sports_enroll('Girls', '{Chess}', 'Tiny', 4, 'A', '101', '9840000001')$q$), 'under 5 cannot enter';
  assert pg_temp.fails($q$select sports_enroll('Girls', '{Cricket}', 'Girl', 9, 'A', '101', '9840000001')$q$), 'no cricket for Girls';
  assert pg_temp.fails($q$select sports_enroll('Men', '{Tennikoit}', 'Man', 30, 'A', '101', '9840000001')$q$), 'game must belong to category';
  assert pg_temp.fails($q$select sports_enroll('Men', '{}', 'Man', 30, 'A', '101', '9840000001')$q$), 'a game is required';
  assert pg_temp.fails($q$select sports_enroll('Men', '{Chess}', 'Man', null, 'A', '101', '9840000001')$q$), 'age is required';
  assert pg_temp.fails($q$select sports_enroll('Men', '{Chess}', 'Man', 30, 'Z', '999', '9840000001')$q$), 'door must exist';
  assert pg_temp.fails($q$select sports_enroll('Men', '{Chess}', 'Man', 30, 'A', '101', '12345')$q$), 'phone must be valid';
  assert pg_temp.fails('select * from sports_entries'), 'public cannot read entries';
  assert sports_whatsapp() is null, 'public can ask for the invite link';
  update settings set sports_whatsapp = 'https://chat.whatsapp.com/Hack';
  assert sports_whatsapp() is null, 'public cannot set the invite link';
  assert pg_temp.fails($q$insert into sports_entries (category, sport, name, age, flat_id, phone) values ('Men', 'Chess', 'Man', 30, 1, '9840000001')$q$), 'public cannot write the table';
  assert pg_temp.fails($q$select count(sports_enroll('Men', '{Chess}', 'Man ' || n, 30, 'A', '101', '9840000001')) from generate_series(1, 40) n$q$), 'one door is capped';
  perform pg_temp.as_root();
  assert (select count(*) from sports_entries where lower(name) = 'anu r' and phone = '9840000001') = 3, 'name and phone tidied';

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from sports_entries) = 0, 'resident cannot read entries';
  delete from sports_entries;
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert (select count(*) from sports_entries) = 0, 'guard cannot read entries';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  assert (select count(*) from sports_entries) = 3, 'admin reads entries';
  assert pg_temp.fails('update sports_entries set age = 5'), 'nobody edits what a resident entered';
  delete from sports_entries where sport = 'Cricket';
  assert (select count(*) from sports_entries) = 2, 'admin removes an entry';
  perform pg_temp.as_root();
  raise notice 'ALL SPORTS CHECKS PASSED';
end $$;

-- solar: an owner answers once per flat and can change it only from the same phone; only Admin/EC read or remove
do $$
declare base jsonb := '{"block":"A","door":"101","name":"Owner One","phone":"9840000001","choice":"no","noc":"will"}';
  yes jsonb := base || '{"choice":"yes","vendor":"association","payment":"own","kw":"2"}';
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  assert solar_submit(base) = 'saved', 'public can answer';
  assert solar_submit(yes || '{"phone":"+91 98400 00001","eb_number":"09-123-456-789","phase":"3"}') = 'updated', 'same phone can change the answer';
  assert solar_submit(yes || '{"kw":"5","email":" Owner@Example.com "}') = 'updated', '5 kW is offered, email taken';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"email":"not an email"}')), 'email must look right';
  assert solar_submit(yes || '{"eb_number":"","kw":""}') = 'updated', 'same phone again, EB left blank';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"phone":"9840000002"}')), 'another phone cannot change it';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"door":"999"}')), 'door must exist';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"phone":"123"}')), 'phone must be valid';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"choice":"later"}')), 'choice must be known';
  assert pg_temp.fails(format('select solar_submit(%L)', base - 'noc')), 'NOC answer is required';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"noc":"concern"}')), 'a concern needs words';
  assert pg_temp.fails(format('select solar_submit(%L)', base || '{"choice":"yes"}')), 'opting in needs vendor and payment';
  assert pg_temp.fails(format('select solar_submit(%L)', yes || '{"vendor":"own"}')), 'own vendor needs a name';
  assert pg_temp.fails(format('select solar_submit(%L)', yes || '{"kw":"9"}')), 'capacity must be offered';
  assert pg_temp.fails('select * from solar_optins'), 'public cannot read answers';
  assert pg_temp.fails('delete from solar_optins'), 'public cannot remove answers';
  perform pg_temp.as_root();
  assert (select count(*) = 1 and bool_and(email = 'owner@example.com' and eb_number = '09123456789' and phase = 3 and kw is null and choice = 'yes') from solar_optins), 'one row per flat, EB details kept';

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000001');
  assert (select count(*) from solar_optins) = 0, 'resident cannot read answers';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
  assert (select count(*) from solar_optins) = 0, 'guard cannot read answers';
  perform pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
  assert (select count(*) from solar_optins) = 1, 'admin reads answers';
  assert pg_temp.fails('update solar_optins set choice = ''no'''), 'nobody edits an owner''s answer';
  delete from solar_optins;
  assert (select count(*) from solar_optins) = 0, 'admin removes an answer';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  perform solar_submit(yes || '{"eb_number":"09123456789"}');
  perform solar_submit(base);
  perform pg_temp.as_root();
  assert (select eb_number is null and vendor is null and choice = 'no' from solar_optins), 'changing to no clears the solar details';
  raise notice 'ALL SOLAR CHECKS PASSED';
end $$;

rollback;
