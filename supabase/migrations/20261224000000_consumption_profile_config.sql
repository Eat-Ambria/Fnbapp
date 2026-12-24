-- Per-dish/function consumption-scaling config, admin-editable (Access
-- Manager > Masters). Schema + admin UI only -- no yield/production-plan
-- code consumes these yet; this just gives staff a place to enter the
-- coefficients so a future consumption model can read them. RLS matched
-- to this app's real, currently-live policy shape (stage1 permissive
-- `using(true)`, same as kitchen_manpower_base_rules -- see that
-- migration's header comment for why stage 2 is not actually enforced
-- live despite a migration existing for it). No FK to recipe_categories
-- -- same reasoning as kitchen_manpower_trigger_rules.match_value: this
-- migration has no live-DB access to lock in ids, so category_id is
-- plain text the admin UI drives via a dropdown sourced from the live
-- recipe_categories table, not a constraint.

-- 1. Raw LMS `type` string -> canonical function-type bucket (Reception,
-- Sangeet/Cocktail, Corporate, Birthday, Religious, Mehndi/Haldi, Other).
-- `type` itself stays free text/LMS-driven (see lms-sync's getMasters) --
-- this is a separate normalization layer a consumption model can read
-- instead of matching the raw string directly.
create table if not exists public.function_type_buckets (
  raw_type   text primary key,
  bucket     text not null,
  updated_at timestamptz not null default now()
);

-- 2. Community / alcohol consumption coefficients, per SOP section
-- (recipe_categories.id). factor_value is a guest_community option
-- (event_function_plans.guest_community -- see FunctionPlanTab.jsx's
-- COMMUNITY_OPTIONS) when factor_type='community', or the literal
-- 'served' when factor_type='alcohol' (corkage_liquor's absence is
-- already the 1.0 baseline, so there's only one alcohol state worth a
-- row here).
create table if not exists public.consumption_coefficients (
  id           uuid primary key default gen_random_uuid(),
  factor_type  text not null check (factor_type in ('community','alcohol')),
  factor_value text not null,
  category_id  text not null,
  multiplier   numeric not null default 1.0,
  updated_at   timestamptz not null default now(),
  unique (factor_type, factor_value, category_id)
);

-- 3. Per-dish consumption profile. dish_name matches dish_categories'
-- own keying -- the app's lookups normalize case/whitespace client-side
-- the same way DISH_CAT_MAP already does (see recipeData.js's
-- getCatIdForDish), so this stores the dish name as-is.
create table if not exists public.dish_consumption_profiles (
  dish_name          text primary key,
  pct_consumption    numeric,                    -- estimated % of guests who take this dish
  role               text check (role in ('staple','specialty','starter')),
  nonveg_menu_offset numeric not null default 1.0, -- veg-dish crossover coefficient (beta) applied to non-veg guests when the function also serves non-veg
  base_rate          numeric,                    -- calibrated per-guest consumption rate, once known
  base_rate_unit     text not null default 'g' check (base_rate_unit in ('g','pieces','ml')),
  updated_at         timestamptz not null default now()
);

alter table public.function_type_buckets enable row level security;
alter table public.consumption_coefficients enable row level security;
alter table public.dish_consumption_profiles enable row level security;

create policy function_type_buckets_stage1_permissive on public.function_type_buckets
  for all to anon, authenticated using (true) with check (true);
create policy consumption_coefficients_stage1_permissive on public.consumption_coefficients
  for all to anon, authenticated using (true) with check (true);
create policy dish_consumption_profiles_stage1_permissive on public.dish_consumption_profiles
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.function_type_buckets;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.consumption_coefficients;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.dish_consumption_profiles;
exception when duplicate_object then null;
end $$;
