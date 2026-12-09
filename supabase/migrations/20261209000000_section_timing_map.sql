-- Day Sheet: "section -> timing" map -- lets each menu-package/catalogue
-- section heading on the printed Day Sheet show when the kitchen should
-- have those dishes ready, by pointing the section at one of the Function
-- Plan's own Timings fields (event_function_plans.*_time). Not guessable
-- from the section's own name (confirmed live with the user: the "Soup
-- Station" section goes out during the "Live" counter's time slot, not some
-- section-specific "soup" time) -- admin-editable (SectionTimingConfig.jsx),
-- seeded with only the two mappings confirmed directly with the user; every
-- other section shows no time on the Day Sheet until mapped here.
--
-- RLS matched to this app's currently-live Stage 1 permissive shape, same
-- as the sibling kitchen_manpower_* tables (20261203000000_kitchen_manpower_plan.sql).
create table if not exists public.section_timing_map (
  id            uuid primary key default gen_random_uuid(),
  -- Matched against a Day Sheet group's own label case/whitespace-
  -- insensitively (see src/lib/sectionTimingMap.js's normSectionLabel) --
  -- the unique constraint is on the raw column, so two rows differing only
  -- by case/whitespace could both exist; the admin editor itself also
  -- checks the normalized form before insert/update to avoid that.
  section_label text not null unique,
  timing_field  text not null check (timing_field in (
    'function_start_time','chaat_time','assembly_time','snacks_time',
    'main_course_time','live_start_time','jaimala_time','valet_start_time',
    'phera_time','windup_time'
  )),
  updated_at    timestamptz not null default now()
);

insert into public.section_timing_map (section_label, timing_field) values
  ('Pan Asian Snacks', 'snacks_time'),
  ('Soup Station', 'live_start_time')
on conflict (section_label) do nothing;

alter table public.section_timing_map enable row level security;

create policy section_timing_map_stage1_permissive on public.section_timing_map
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.section_timing_map;
exception when duplicate_object then null;
end $$;
