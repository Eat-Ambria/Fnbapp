-- Service Manpower Plan -- Phase 1: the admin "master control" baseline
-- table only (see src/lib/serviceManpowerPlan.js for the field list and the
-- Multi-Cuisine/Luxury profile-resolution rule this feeds). The per-event
-- picker/calculator (phase 2) is a separate, later piece of work -- this
-- migration only adds what src/components/ServiceManpowerBaselineConfig.jsx
-- (the baseline editor) reads and writes.
--
-- One row per profile ('multicuisine' | 'luxury'). 'multicuisine' is also the
-- fallback baseline for every OTHER menu package (Double Magnum, Magnum,
-- Sapphire, ...) -- only packages actually named "Luxury ..." use the
-- 'luxury' row's own numbers; see resolveServiceManpowerProfile().
--
-- pax_breakpoints: a profile-owned, admin-editable list of pax reference
-- points, e.g. [200,400,600] -- not fixed at 3, the admin can add/remove.
-- values: { [fieldKey]: { waiter: [n0,n1,...], captain: [n0,n1,...] } } --
-- each array is aligned BY INDEX to pax_breakpoints. fieldKey is one of
-- SERVICE_MANPOWER_FIELDS' keys (src/lib/serviceManpowerPlan.js).
--
-- RLS: Stage 1 permissive, matching every other table added this phase of
-- the app (see 20261203000000_kitchen_manpower_plan.sql's own note on why).
create table if not exists public.service_manpower_baselines (
  id              uuid primary key default gen_random_uuid(),
  profile_key     text not null unique check (profile_key in ('multicuisine','luxury')),
  label           text not null,
  pax_breakpoints jsonb not null default '[]'::jsonb,
  values          jsonb not null default '{}'::jsonb,
  updated_at      timestamptz not null default now()
);

insert into public.service_manpower_baselines (profile_key, label, pax_breakpoints, values) values
  ('multicuisine', 'Multi-Cuisine (Veg/Non-Veg) -- also the baseline for every other package', '[200,400,600]'::jsonb, '{}'::jsonb),
  ('luxury',       'Luxury (Veg/Non-Veg) -- its own baseline', '[200,400,600]'::jsonb, '{}'::jsonb)
on conflict (profile_key) do nothing;

alter table public.service_manpower_baselines enable row level security;

create policy service_manpower_baselines_stage1_permissive on public.service_manpower_baselines
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.service_manpower_baselines;
exception when duplicate_object then null;
end $$;
