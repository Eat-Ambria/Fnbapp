-- Service Manpower Plan -- Phase 3: per-function manual overrides to a
-- computed Waiter/Captain cell (src/lib/serviceManpowerPlan.js's
-- computeServiceManpowerPlan). The real paper sheet always got hand-corrected
-- on the day, so the computed number is a default, never a locked value --
-- one row per overridden (event, particular, role) cell, deleted entirely
-- when reset back to the computed default (no row = "use the computed
-- value", never a null/sentinel value to special-case in the read path).
--
-- Modeled on this app's own, more recent precedent for a small per-event
-- table (20261130000000_event_item_placements.sql's RLS/realtime shape),
-- not the older dept_checks migration -- that one shipped with RLS
-- disabled outright and only got Stage 1 permissive policies retrofitted
-- later; every table added since event_item_placements goes straight to
-- Stage 1 permissive + replica identity full, confirmed still the real
-- live RLS state (Stage 2 enforced was never actually applied -- see that
-- migration's own note).
create table if not exists public.service_manpower_overrides (
  id             uuid primary key default gen_random_uuid(),
  event_id       text not null,
  particular_key text not null,
  role           text not null check (role in ('waiter','captain')),
  value          numeric not null,
  updated_by     text,
  updated_at     timestamptz not null default now(),
  unique (event_id, particular_key, role)
);

-- FULL so a DELETE's realtime payload carries event_id/particular_key/role
-- (not just the surrogate id) -- exactly what a live client needs to know
-- WHICH override was reset, without a round-trip re-fetch.
alter table public.service_manpower_overrides replica identity full;

alter table public.service_manpower_overrides enable row level security;
create policy service_manpower_overrides_stage1_permissive on public.service_manpower_overrides
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.service_manpower_overrides;
exception when duplicate_object then null;
end $$;
