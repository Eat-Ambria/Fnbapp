-- Either-or ("alternative group") choices the team has ever deliberately
-- resolved for this event, e.g. { "doodh_ki_kadhai_or_roller_kulfi": true }.
-- A one-way latch, never cleared: once a group has been resolved (one of its
-- dishes picked), the Menu Builder's mandatory gate never re-opens for that
-- group again, even if every dish in it is later deselected (a deliberate
-- "neither of these, remove it from the menu" decision, not "never decided").
-- See src/utils/useMenuItemGrouping.js's altGroupsByDept and
-- src/components/EventMenuBuilderView.jsx's own persist effect.
alter table public.events add column if not exists alt_group_resolved jsonb not null default '{}';
