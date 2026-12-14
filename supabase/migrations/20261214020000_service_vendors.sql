-- Service Manpower -- outside vendor roster (name + contact number) who
-- supply Waiters/Captains on function days. Edited from a new "Vendors"
-- sub-tab inside src/components/ServiceManpowerBaselineConfig.jsx, beside
-- the existing pax-tier baseline editor.
--
-- Phase 1 here is just the roster itself -- a later phase will add a
-- per-function "how many from which vendor" requirement sheet in the
-- Service tab that references vendor rows by id.
--
-- RLS: Stage 1 permissive, matching every other admin master table added
-- this phase of the app (see 20261203000000_kitchen_manpower_plan.sql's
-- own note on why, and 20261211000000_service_manpower_baselines.sql for
-- the sibling table this one is modeled on).
create table if not exists public.service_vendors (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  contact_number  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table public.service_vendors enable row level security;

create policy service_vendors_stage1_permissive on public.service_vendors
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.service_vendors;
exception when duplicate_object then null;
end $$;
