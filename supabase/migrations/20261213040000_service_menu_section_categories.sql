-- Service Manpower Plan's per-function "Menu by Section" view groups a
-- function's actual built menu (from the Menu Builder / event_items — see
-- src/lib/serviceMenuCategories.js) into 6 fixed operational buckets (Chaat,
-- Pre-Dining Live, Beverages, Pass Around Snacks, Main Course, Assembly
-- Menu), alongside a master, admin-editable list of standing reminders for
-- each bucket (e.g. Beverages: "Check ice stock") — the reminders are
-- reference-only, not per-function tick state, so there's no third table
-- for check-off state.
--
-- Two tables:
--  - service_menu_category_map: which of the 6 buckets a real catalogue
--    section (dish_catalogue_sections) rolls up into. Keyed by section_id so
--    an admin can repoint a section's bucket without touching code; a
--    section with no row here simply doesn't surface in the grouped view.
--    Subsections (parent_section_id set) inherit their top-level ancestor's
--    mapping at read time (src/lib/serviceMenuCategories.js's
--    topSectionIdFor) rather than needing their own row.
--  - service_menu_category_checklist: the master reminder text items per
--    bucket, admin add/edit/delete/reorder, same shape/intent as the
--    existing `checklists` table AccessManager.jsx's Service Checklist
--    Manager already edits — kept as its own table rather than folded into
--    `checklists` because that table's rows aren't category-keyed and this
--    one's `category_key` is checked against the same 6-value enum the map
--    table uses, so the two stay in lockstep.
create table if not exists public.service_menu_category_map (
  section_id   uuid primary key references public.dish_catalogue_sections(id) on delete cascade,
  category_key text not null check (category_key in ('chaat','pre_dining_live','beverages','pass_around_snacks','main_course','assembly_menu')),
  updated_at   timestamptz not null default now()
);

create table if not exists public.service_menu_category_checklist (
  id           uuid primary key default gen_random_uuid(),
  category_key text not null check (category_key in ('chaat','pre_dining_live','beverages','pass_around_snacks','main_course','assembly_menu')),
  label        text not null,
  sort_order   int not null default 0,
  updated_at   timestamptz not null default now()
);

alter table public.service_menu_category_map replica identity full;
alter table public.service_menu_category_checklist replica identity full;

alter table public.service_menu_category_map enable row level security;
create policy service_menu_category_map_stage1_permissive on public.service_menu_category_map
  for all to anon, authenticated using (true) with check (true);

alter table public.service_menu_category_checklist enable row level security;
create policy service_menu_category_checklist_stage1_permissive on public.service_menu_category_checklist
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.service_menu_category_map;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.service_menu_category_checklist;
exception when duplicate_object then null;
end $$;
