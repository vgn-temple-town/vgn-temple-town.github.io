-- Visitor parking: the committee lists the visitor slots; the guard gives a visitor one at entry.
-- A slot is taken while its visitor is waiting or inside, and frees itself when they leave.
alter table settings add column if not exists visitor_slots text[] not null default '{}';
alter table gate_log add column if not exists parking text;
create unique index if not exists gate_log_parking_taken on gate_log (parking) where parking is not null and status in ('waiting', 'inside');
