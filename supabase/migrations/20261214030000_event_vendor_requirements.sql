-- Service Manpower Plan -- per-function Vendor Requirement: which outside
-- vendors (service_vendors, see 20261214020000_service_vendors.sql) are
-- being asked to supply Waiters/Captains for THIS function, how many were
-- Planned from each, and how many Actually showed up. One row per (event,
-- vendor) a staff member has explicitly added to the function -- adding a
-- vendor is "insert this row", removing one from the list is a real
-- DELETE (not a soft "set counts to 0"), same convention as every other
-- per-cell manual-entry table this feature already has
-- (service_manpower_overrides/actuals).
--
-- Planned and Actual live on the SAME row (unlike the overrides/actuals
-- pair, which are two separate tables keyed by particular+role) because a
-- vendor requirement isn't many independent "particulars" -- it's one
-- single ask per vendor, so one row per vendor is already the natural
-- grain. planned_* default to 0 (the row existing at all already means
-- "this vendor is on the list"); actual_* are nullable -- null means
-- "not yet recorded", matching service_manpower_actuals' own "no value
-- yet" semantics, just inline instead of "no row yet".
--
-- vendor_id -> service_vendors(id) ON DELETE RESTRICT: never let deleting
-- a vendor from the master list silently blow away real per-function
-- headcount history -- an admin who wants to retire a vendor that still
-- has requirement rows attached must deal with those explicitly first,
-- same spirit as 20261114200000_no_more_cascade_delete_on_events.sql's
-- RESTRICT-not-CASCADE rule for events' own real children.
--
-- RLS: Stage 1 permissive + replica identity full, same precedent as
-- service_manpower_overrides/actuals (20261211010000/20261211020000) --
-- FULL so a DELETE's realtime payload carries event_id/vendor_id, not just
-- the surrogate id.
create table if not exists public.event_vendor_requirements (
  id              uuid primary key default gen_random_uuid(),
  event_id        text not null,
  vendor_id       uuid not null references public.service_vendors(id) on delete restrict,
  planned_waiter  numeric not null default 0,
  planned_captain numeric not null default 0,
  actual_waiter   numeric,
  actual_captain  numeric,
  updated_by      text,
  updated_at      timestamptz not null default now(),
  unique (event_id, vendor_id)
);

alter table public.event_vendor_requirements replica identity full;

alter table public.event_vendor_requirements enable row level security;

create policy event_vendor_requirements_stage1_permissive on public.event_vendor_requirements
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.event_vendor_requirements;
exception when duplicate_object then null;
end $$;
