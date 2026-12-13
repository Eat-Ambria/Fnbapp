-- Kitchen Manpower Plan: a shared, reusable vocabulary of "custom line"
-- labels per counter (e.g. a one-off like "Pushkar Tea" typed into the
-- editing screen's "+ Add" form). Whenever a custom line is added,
-- useManpowerPlanData.js's addCustomLine() upserts its label here too, so
-- the next time anyone opens "+ Add" on that same counter they see it as a
-- pick-from-list suggestion (a <datalist>, same pattern
-- ManpowerRulesConfig.jsx already uses for its dish/section pickers)
-- instead of having to remember and retype it.
--
-- Same RLS/realtime shape as every sibling table in this feature (see
-- 20261203000000_kitchen_manpower_plan.sql's own comment on why Stage 1
-- permissive, not Stage 2).
create table if not exists public.kitchen_manpower_custom_labels (
  id         uuid primary key default gen_random_uuid(),
  counter_key text not null check (counter_key in
    ('tandoor','snacks','indian_curry','chinese','conti','indian_sweet','chaat','other')),
  label      text not null,
  updated_at timestamptz not null default now(),
  unique (counter_key, label)
);

-- The realtime DELETE handler reads row.counter_key/row.label off
-- payload.old (not just the PK) to update the in-memory suggestion list --
-- same reasoning as event_manpower_plan/kitchen_manpower_day_adjustments'
-- own replica identity full.
alter table public.kitchen_manpower_custom_labels replica identity full;

alter table public.kitchen_manpower_custom_labels enable row level security;

create policy kitchen_manpower_custom_labels_stage1_permissive on public.kitchen_manpower_custom_labels
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.kitchen_manpower_custom_labels;
exception when duplicate_object then null;
end $$;
