-- The Super Admin may set their own flat (to live in the app as a resident too);
-- everything else about the Super Admin stays locked.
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
      if not (old.id = auth.uid() and (new.role, new.status, new.id, new.department) is not distinct from (old.role, old.status, old.id, old.department)) then
        raise exception 'The Super Admin cannot be changed from the app (only their own flat)';
      end if;
    elsif (old.role = 'admin' or new.role = 'admin') and (new.role, new.status) is distinct from (old.role, old.status) and not is_super() then
      raise exception 'Only the Super Admin can add or remove admins';
    end if;
  end if;
  return new;
end $$;
