alter table public.event_function_plans
  add column if not exists assembly_enabled boolean not null default false;
alter table public.event_function_plans
  add column if not exists assembly_pax integer;

-- Assembly already had a plain start-time field (assembly_time, edited inline
-- in the old flat Timings grid) before it became its own on/off card here —
-- backfill enabled=true for any function that already has one set, so it
-- doesn't appear to have silently lost its Assembly time once the card ships.
update public.event_function_plans
  set assembly_enabled = true
  where assembly_time is not null and assembly_time <> '';
