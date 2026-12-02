-- Closing tab: capture how much of a dish was actually MADE, not just the
-- planned target (planned_kg, from production_plans) and what's left after
-- service (leftover_kg). Nullable, same shape as the other closing fields —
-- a dish can be closed without this ever being filled in.
alter table public.production_closings
  add column if not exists made_kg numeric;
