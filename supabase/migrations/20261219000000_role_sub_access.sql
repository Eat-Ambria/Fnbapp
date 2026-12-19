-- Granular sub-tab permissions (view/edit per sub-tab) + per-staff override,
-- plus making the "admin" role a normal editable role (no more blanket
-- role==='admin' bypass in code — see src/data/permissions.js). A single
-- break-glass account (staff_id = 'PRATIK') stays hard-coded as always-full
-- in code, independent of this table, so an edit here can never lock
-- everyone out.

alter table public.role_definitions
  add column if not exists sub_access jsonb not null default '{}'::jsonb;
alter table public.role_definitions
  drop constraint if exists role_definitions_sub_access_is_object;
alter table public.role_definitions
  add constraint role_definitions_sub_access_is_object check (jsonb_typeof(sub_access) = 'object');

alter table public.staff
  add column if not exists sub_access jsonb not null default '{}'::jsonb;
alter table public.staff
  drop constraint if exists staff_sub_access_is_object;
alter table public.staff
  add constraint staff_sub_access_is_object check (jsonb_typeof(sub_access) = 'object');

-- The admin role's `screens` array was previously incomplete (missing
-- function_plans/production_closing/logs) because canAccessScreen's old
-- role==='admin' bypass made those screens visible to admins regardless of
-- what was actually stored here. Now that the bypass only applies to the
-- single PRATIK break-glass account, every other admin must get these
-- screens explicitly or they'd lose access to Activity Log, Closing and
-- Function Plans the moment this ships.
update public.role_definitions
set screens = (
  select jsonb_agg(distinct v)
  from jsonb_array_elements(
    screens || '["function_plans","production_closing","logs"]'::jsonb
  ) v
)
where role_key = 'admin';
