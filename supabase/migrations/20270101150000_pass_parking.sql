-- A resident can ask for visitor parking on a guest pass; the guard sees it when the pass is used.
alter table passes add column if not exists needs_parking boolean not null default false;

create or replace function use_pass(p_code text, p_gate text default null) returns gate_log
language plpgsql security definer set search_path = public as $$
declare p passes; e gate_log;
begin
  if not has_role('guard', 'admin', 'committee') then raise exception 'Not allowed'; end if;
  select * into p from passes
   where code = trim(p_code) and now() between valid_from and valid_to and (multi_use or used_at is null)
   for update;
  if not found then raise exception 'Invalid or expired code'; end if;
  update passes set used_at = now() where id = p.id;
  insert into gate_log (kind, name, phone, plate, flat_id, pass_id, status, in_at, gate, note)
  values ('guest', p.guest_name, p.guest_phone, p.plate, p.flat_id, p.id, 'inside', now(), p_gate,
          case when p.needs_parking then 'Parking requested' end)
  returning * into e;
  return e;
end $$;
