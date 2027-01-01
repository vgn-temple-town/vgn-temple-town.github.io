-- WhatsApp group invite shown to residents right after they enrol for sports. Admin sets it in the sports dashboard.
alter table settings add column if not exists sports_whatsapp text check (sports_whatsapp ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$');
-- the public can't read settings, so this hands out only the invite link
create or replace function sports_whatsapp() returns text language sql stable security definer set search_path = public as $$
  select s.sports_whatsapp from settings s limit 1
$$;
revoke execute on function sports_whatsapp from public;
grant execute on function sports_whatsapp to anon, authenticated;
