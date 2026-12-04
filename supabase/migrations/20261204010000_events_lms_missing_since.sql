-- lms-sync's own "clean up cancelled/removed LMS events" pass has had
-- auto-delete permanently disabled since 2026-11-14 (see that function's own
-- comment: "missing from this fetch" was wrong three times in one day, each
-- time hard-deleting a real, non-cancelled event with no recovery) -- it now
-- only console.warns and leaves the row alone forever, with zero visible
-- signal anywhere in the app that a function has gone missing from LMS.
-- This column lets the sync persist that same signal instead of just logging
-- it, so Booked Functions can surface it as a "possibly cancelled, review and
-- delete" badge: set to the first time an LMS-sourced event was found
-- missing from a sync's fetch, cleared back to null the next time it
-- reappears. Still just a signal for a human to confirm, never an
-- auto-delete trigger -- that stays permanently off.
alter table public.events
  add column if not exists lms_missing_since timestamptz;
