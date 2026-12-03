-- Kitchen Manpower Plan -- a new per-day, per-function staffing report
-- (see the session's plan file for full context/worked rule derivation).
-- Three tables:
--   1. kitchen_manpower_base_rules  -- pax-tier BASE crew per counter
--   2. kitchen_manpower_trigger_rules -- dish/section-triggered add-ons
--   3. event_manpower_plan          -- per-function manual overrides + notes
--
-- RLS: matched to this app's REAL, currently-live policy shape -- confirmed
-- by the most recent sibling migration (20261130000000_event_item_placements.sql)
-- that every table today is still Stage 1 permissive (`using(true)`), not the
-- Stage 2 is_active_staff() policy a migration file exists for but was never
-- actually applied. Matching that here, not inventing a stricter one-off.

-- 1. Pax-tier base-crew rules. Same shape as the existing
-- staff_allocation_rules table (src/lib/dbConfig.js's transformAllocRules,
-- consumed via src/lib/staffAllocation.js's calcTierStaff) -- every one of
-- these 5 counters is currently a flat step function, so per_100/per_50 are
-- seeded at 0 (calcTierStaff degrades cleanly to a pure nearest-ref-point
-- lookup when they're 0 -- no special-casing needed for "this one doesn't
-- scale beyond its own ref points").
create table if not exists public.kitchen_manpower_base_rules (
  id         uuid primary key default gen_random_uuid(),
  counter_key text not null unique,
  label      text not null,
  ref_data   jsonb not null default '[]'::jsonb,
  per_100    numeric not null default 0,
  per_50     numeric not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.kitchen_manpower_base_rules (counter_key, label, ref_data, per_100, per_50) values
  ('tandoor_base',       'Tandoor sets (0-200: 2, 200-600: 4, 600+: 6 people)', '[{"pax":0,"staff":2},{"pax":200,"staff":4},{"pax":600,"staff":6}]'::jsonb, 0, 0),
  ('tandoor_fulka',      'Fulka crew (PLACEHOLDER -- confirm real pax tiers)', '[{"pax":0,"staff":2}]'::jsonb, 0, 0),
  ('snacks_base',        'Tandoori snacks crew (PLACEHOLDER -- confirm real pax tiers)', '[{"pax":0,"staff":2}]'::jsonb, 0, 0),
  ('chinese_conti_base', 'Chinese & Conti snacks crew (flat 2, confirmed)', '[{"pax":0,"staff":2}]'::jsonb, 0, 0),
  ('fruit_base',         'Fruit crew (0-200: 2, 200-500: 3, 500+: 4 people)', '[{"pax":0,"staff":2},{"pax":200,"staff":3},{"pax":500,"staff":4}]'::jsonb, 0, 0)
on conflict (counter_key) do nothing;

-- 2. Dish/section-triggered add-ons. match_value is plain text (a dish name,
-- an ILIKE-style substring pattern, or a dish_catalogue_sections.name) --
-- matched by NAME rather than a stored catalogue_section_id, since this
-- migration has no live-DB access to confirm real section ids; the Phase 4
-- admin editor lets the user re-point any seed row at the exact live
-- dish/section once confirmed, which only ever means editing match_value,
-- not a schema change.
create table if not exists public.kitchen_manpower_trigger_rules (
  id          uuid primary key default gen_random_uuid(),
  counter_key text not null check (counter_key in
    ('tandoor','snacks','indian_curry','chinese','conti','indian_sweet','chaat','other')),
  label       text not null,
  match_type  text not null check (match_type in ('dish','dish_pattern','section')),
  match_value text not null,
  headcount   numeric not null default 1,
  share_group text,
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  updated_at  timestamptz not null default now(),
  unique (counter_key, match_type, match_value)
);

insert into public.kitchen_manpower_trigger_rules (counter_key, label, match_type, match_value, headcount, share_group, sort_order) values
  ('tandoor',      'Meerut tandoor item',          'dish_pattern', 'meerut',           1, null, 10),
  ('tandoor',      'Muradabadi Dal',               'dish_pattern', 'muradabadi',       1, null, 20),
  ('tandoor',      'Biscuit Roti (Meerut item)',   'dish_pattern', 'biscuit',          1, null, 30),
  ('snacks',       'Kebab Counter section',        'section',      'Kebab Counter',    1, null, 10),
  ('snacks',       'Galouti Counter section',      'section',      'Galouti Counter',  1, null, 20),
  ('indian_curry', 'Assorted Vegetable On Tawa Live','dish',       'Assorted Vegetable On Tawa Live', 1, null, 10),
  ('chinese',      'Dimsum station',               'dish_pattern', 'dimsum',           3, null, 10),
  ('chinese',      'Sushi',                         'dish_pattern', 'sushi',            2, null, 20),
  ('chinese',      'Mongolian / Teppanyaki',        'dish_pattern', 'mongolian',        1, null, 30),
  ('chinese',      'Momos',                         'dish_pattern', 'momo',             2, null, 40),
  ('chinese',      'Assembly Menu section present', 'section',      'Assembly Menu',    1, null, 50),
  ('conti',        'Pizza',                         'dish_pattern', 'pizza',            1, null, 10),
  ('conti',        'Pasta',                         'dish_pattern', 'pasta',            1, null, 20),
  ('conti',        'Shawarma',                      'dish_pattern', 'shawarma',         1, null, 30),
  ('conti',        'Salad',                         'dish_pattern', 'salad',            1, null, 40),
  ('conti',        'Maggi',                         'dish_pattern', 'maggi',            1, null, 50),
  ('conti',        'Vol-au-vent',                   'dish_pattern', 'vol-au-vent',      1, 'conti_vol_brus', 60),
  ('conti',        'Bruschetta',                    'dish_pattern', 'bruschetta',       1, 'conti_vol_brus', 61),
  ('indian_sweet', 'Jalebi',                        'dish_pattern', 'jalebi',           1, null, 10),
  ('indian_sweet', 'Halwa (any)',                   'dish_pattern', 'halwa',            1, null, 20),
  ('indian_sweet', 'Ghewar',                        'dish_pattern', 'ghewar',           2, null, 30),
  ('indian_sweet', 'Tilla Kulfi',                   'dish_pattern', 'tilla kulfi',      2, null, 40),
  ('indian_sweet', 'Doodh Ki Kadhai',               'dish_pattern', 'doodh ki kadhai',  2, null, 50),
  ('indian_sweet', 'Ram Babu Paratha section',      'section',      'Ram Babu Paratha', 2, null, 60)
on conflict do nothing;

-- 3. Per-function manual overrides + notes -- everything else is always
-- recomputed live from the current menu + current rules above, so a menu
-- change updates the plan automatically unless a cell has been explicitly
-- overridden here.
create table if not exists public.event_manpower_plan (
  id         uuid primary key default gen_random_uuid(),
  -- on delete restrict, not cascade -- see 20261114200000_no_more_cascade_delete_on_events.sql:
  -- a plain `delete from events` must never silently take real work down with it.
  event_id   text not null unique references public.events(id) on delete restrict,
  overrides  jsonb not null default '{}'::jsonb,
  notes      text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.event_manpower_plan replica identity full;

alter table public.kitchen_manpower_base_rules enable row level security;
alter table public.kitchen_manpower_trigger_rules enable row level security;
alter table public.event_manpower_plan enable row level security;

create policy kitchen_manpower_base_rules_stage1_permissive on public.kitchen_manpower_base_rules
  for all to anon, authenticated using (true) with check (true);
create policy kitchen_manpower_trigger_rules_stage1_permissive on public.kitchen_manpower_trigger_rules
  for all to anon, authenticated using (true) with check (true);
create policy event_manpower_plan_stage1_permissive on public.event_manpower_plan
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.kitchen_manpower_base_rules;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.kitchen_manpower_trigger_rules;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.event_manpower_plan;
exception when duplicate_object then null;
end $$;
