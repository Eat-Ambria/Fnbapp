-- Kitchen Manpower Plan -- day-level footer rows: per-counter column totals,
-- a last-minute "Others" addition row, a Salaried Staff row, and a computed
-- Casual Needed row (Total + Others - Salaried). Only Others/Salaried are
-- actually persisted (Total/Casual Needed are always recomputed); keyed by
-- `plan_key` (the date, or "start..end" for a date range) rather than by
-- event, since these apply to the whole day's/range's view, not one function.
--
-- RLS/realtime matched to this feature's own sibling migration
-- (20261203000000_kitchen_manpower_plan.sql) -- Stage 1 permissive, same as
-- every other table in this app today.
create table if not exists public.kitchen_manpower_day_adjustments (
  id          uuid primary key default gen_random_uuid(),
  plan_key    text not null,
  counter_key text not null check (counter_key in
    ('tandoor','snacks','indian_curry','chinese','conti','indian_sweet','chaat','other')),
  additions   numeric not null default 0,
  salaried    numeric not null default 0,
  updated_at  timestamptz not null default now(),
  unique (plan_key, counter_key)
);
alter table public.kitchen_manpower_day_adjustments replica identity full;

alter table public.kitchen_manpower_day_adjustments enable row level security;
create policy kitchen_manpower_day_adjustments_stage1_permissive on public.kitchen_manpower_day_adjustments
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.kitchen_manpower_day_adjustments;
exception when duplicate_object then null;
end $$;
