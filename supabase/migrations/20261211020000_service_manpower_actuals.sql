-- Service Manpower Plan -- "Actual" columns beside the computed/overridden
-- "Planned" ones: how many Waiter/Captain staff actually showed up for a
-- function, filled in during/after it, independent of the Planned number
-- (src/lib/serviceManpowerPlan.js never touches this -- it's pure manual
-- entry, never auto-computed, so there's no "reset to computed" concept
-- here, just "has this been recorded yet or not"). Same shape and the same
-- Stage 1 permissive + realtime precedent as service_manpower_overrides'
-- own migration (20261211010000) -- one row per recorded (event, particular,
-- role) cell, deleted entirely when cleared back to "not yet recorded"
-- rather than a null/sentinel value.
create table if not exists public.service_manpower_actuals (
  id             uuid primary key default gen_random_uuid(),
  event_id       text not null,
  particular_key text not null,
  role           text not null check (role in ('waiter','captain')),
  value          numeric not null,
  updated_by     text,
  updated_at     timestamptz not null default now(),
  unique (event_id, particular_key, role)
);

alter table public.service_manpower_actuals replica identity full;

alter table public.service_manpower_actuals enable row level security;
create policy service_manpower_actuals_stage1_permissive on public.service_manpower_actuals
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.service_manpower_actuals;
exception when duplicate_object then null;
end $$;
