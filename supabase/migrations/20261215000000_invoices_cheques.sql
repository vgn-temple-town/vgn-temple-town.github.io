-- Vendor invoices with online EC approval, and cheques tagged to approved invoices.
-- Flow: invoice added (pending) -> EC members approve (N needed, the uploader can't approve)
--       -> approved -> Treasurer records the signed cheque, tagging one or more approved
--       invoices of the same vendor -> paid -> cheque cleared (or cancelled: invoices go back to approved).
-- Safe to run once in the Supabase SQL Editor after the earlier migrations.

alter table settings add column if not exists invoice_approvals int not null default 2 check (invoice_approvals between 1 and 10);

create table cheques (
  id bigint generated always as identity primary key,
  cheque_no text not null,
  bank text not null,
  cheque_date date not null,
  payee text not null,
  amount numeric(12, 2) not null check (amount > 0),
  signatories text,                    -- who signed, e.g. "President, Treasurer"
  status text not null default 'issued' check (status in ('issued', 'cleared', 'cancelled')),
  issued_by uuid references members on delete set null,
  cleared_on date,
  created_at timestamptz not null default now()
);
-- a cheque number is used once per bank (a cancelled leaf can't be reused either)
create unique index cheques_unique_no on cheques (upper(bank), cheque_no);

create table invoices (
  id bigint generated always as identity primary key,
  vendor text not null,
  invoice_no text,
  invoice_date date not null default current_date,
  amount numeric(12, 2) not null check (amount > 0),
  category text not null,
  description text,
  file text,                           -- photo or PDF in bucket "photos", folder invoices/
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paid')),
  cheque_id bigint references cheques on delete set null,
  created_by uuid not null default auth.uid() references members on delete set null,
  created_at timestamptz not null default now(),
  check ((status = 'paid') = (cheque_id is not null))
);
-- the same vendor invoice can't be entered twice
create unique index invoices_unique_no on invoices (lower(vendor), invoice_no) where invoice_no is not null;
create index on invoices (status);

create table invoice_reviews (
  invoice_id bigint not null references invoices on delete cascade,
  member_id uuid not null references members on delete cascade,
  approve boolean not null,
  note text,
  created_at timestamptz not null default now(),
  primary key (invoice_id, member_id)
);

alter table cheques enable row level security;
alter table invoices enable row level security;
alter table invoice_reviews enable row level security;

create policy read on invoices for select using (has_role('admin', 'committee', 'treasurer'));
create policy add on invoices for insert with check (has_role('admin', 'committee', 'treasurer') and status = 'pending' and cheque_id is null and created_by = auth.uid());
-- only a pending invoice can be corrected, by whoever added it or an admin; status changes go through the functions below
create policy edit on invoices for update
  using (status = 'pending' and (created_by = auth.uid() or has_role('admin')))
  with check (status = 'pending' and cheque_id is null);
create policy remove on invoices for delete using (status in ('pending', 'rejected') and (created_by = auth.uid() or has_role('admin')));

create policy read on invoice_reviews for select using (has_role('admin', 'committee', 'treasurer'));
create policy read on cheques for select using (has_role('admin', 'committee', 'treasurer'));
-- cheques are written only through issue_cheque / set_cheque_status

-- Correcting a pending invoice clears earlier approvals: they approved different numbers.
create or replace function trg_invoice_changed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.vendor, new.invoice_no, new.invoice_date, new.amount, new.category, new.description, new.file)
     is distinct from (old.vendor, old.invoice_no, old.invoice_date, old.amount, old.category, old.description, old.file) then
    if old.status <> 'pending' then raise exception 'An approved or paid invoice cannot be changed'; end if;
    delete from invoice_reviews where invoice_id = new.id;
  end if;
  return new;
end $$;
create trigger changed before update on invoices for each row execute function trg_invoice_changed();

-- EC member approves or rejects. Enough approvals -> approved; any rejection -> rejected.
create or replace function review_invoice(p_id bigint, p_approve boolean, p_note text)
returns text language plpgsql security definer set search_path = public as $$
declare inv invoices; yes int;
begin
  if not has_role('admin', 'committee') then raise exception 'Only EC members can approve invoices'; end if;
  select * into inv from invoices where id = p_id for update;
  if inv.id is null then raise exception 'Invoice not found'; end if;
  if inv.status <> 'pending' then raise exception 'This invoice is already %', inv.status; end if;
  if inv.created_by = auth.uid() then raise exception 'You added this invoice, so another EC member must approve it'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Please give a reason for rejecting'; end if;
  insert into invoice_reviews (invoice_id, member_id, approve, note) values (p_id, auth.uid(), p_approve, nullif(trim(p_note), ''))
  on conflict (invoice_id, member_id) do update set approve = excluded.approve, note = excluded.note, created_at = now();
  select count(*) into yes from invoice_reviews where invoice_id = p_id and approve;
  update invoices set status = case when not p_approve then 'rejected'
                                    when yes >= (select invoice_approvals from settings) then 'approved' else 'pending' end
   where id = p_id;
  return (select status from invoices where id = p_id);
end $$;

-- Treasurer / admin records a signed cheque for one or more approved invoices of one vendor.
create or replace function issue_cheque(p_invoices bigint[], p_no text, p_bank text, p_date date, p_signatories text)
returns bigint language plpgsql security definer set search_path = public as $$
declare n int; vendors int; total numeric; payee text; cid bigint;
begin
  if not has_role('admin', 'treasurer') then raise exception 'Only the Treasurer or an admin can record cheques'; end if;
  if coalesce(trim(p_no), '') = '' or coalesce(trim(p_bank), '') = '' then raise exception 'Cheque number and bank are required'; end if;
  perform 1 from invoices where id = any (p_invoices) for update;
  select count(*), count(distinct lower(vendor)), sum(amount), min(vendor) into n, vendors, total, payee
    from invoices where id = any (p_invoices) and status = 'approved';
  if n = 0 or n <> cardinality(p_invoices) then raise exception 'Every invoice on a cheque must be approved and not yet paid'; end if;
  if vendors > 1 then raise exception 'One cheque can only pay invoices from one vendor'; end if;
  insert into cheques (cheque_no, bank, cheque_date, payee, amount, signatories, issued_by)
  values (trim(p_no), trim(p_bank), p_date, payee, total, nullif(trim(p_signatories), ''), auth.uid()) returning id into cid;
  update invoices set status = 'paid', cheque_id = cid where id = any (p_invoices);
  return cid;
end $$;

-- Mark a cheque cleared by the bank, or cancel it (its invoices become payable again).
create or replace function set_cheque_status(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin', 'treasurer') then raise exception 'Only the Treasurer or an admin can update cheques'; end if;
  if p_status not in ('cleared', 'cancelled') then raise exception 'Unknown status'; end if;
  update cheques set status = p_status, cleared_on = case when p_status = 'cleared' then current_date end
   where id = p_id and status = 'issued';
  if not found then raise exception 'Only an issued cheque can be cleared or cancelled'; end if;
  if p_status = 'cancelled' then
    update invoices set status = 'approved', cheque_id = null where cheque_id = p_id;
  end if;
end $$;

-- ---------------------------------------------------------------- invoice files
-- PDFs allowed (max 2 MB); invoice files are visible only to EC, Treasurer and admin (not Security).
update storage.buckets set allowed_mime_types = array['image/jpeg', 'application/pdf'], file_size_limit = 2097152 where id = 'photos';

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select using (
  bucket_id = 'photos' and case when (storage.foldername(name))[1] = 'invoices' then has_role('admin', 'committee', 'treasurer') else
    has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')
    or ((storage.foldername(name))[1] = 'avatars' and is_member()) end);

drop policy if exists photos_add on storage.objects;
create policy photos_add on storage.objects for insert with check (
  bucket_id = 'photos' and case when (storage.foldername(name))[1] = 'invoices' then has_role('admin', 'committee', 'treasurer') else
    has_role('admin', 'committee', 'guard') or (storage.foldername(name))[2] = my_flat()::text
    or (my_dept() is not null and (storage.foldername(name))[1] = 'complaints')
    or ((storage.foldername(name))[1] in ('avatars', 'attendance') and is_member()) end);
