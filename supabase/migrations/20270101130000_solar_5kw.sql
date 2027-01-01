-- owners can also ask for 5 kW
alter table solar_optins drop constraint if exists solar_optins_kw_check;
alter table solar_optins add constraint solar_optins_kw_check check (kw in (1, 2, 3, 5));
