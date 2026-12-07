alter table public.event_function_plans
  add column if not exists bhaat_function_enabled boolean not null default false;
alter table public.event_function_plans
  add column if not exists bhaat_function_pax integer;
alter table public.event_function_plans
  add column if not exists bhaat_function_start_time text;
alter table public.event_function_plans
  add column if not exists bhaat_function_end_time text;
