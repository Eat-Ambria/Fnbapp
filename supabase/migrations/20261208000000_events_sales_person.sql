-- Who entered the LMS contract (fisc_entryby / chc_cater_entryby), and that
-- id resolved through LMS get_user_list (lms_masters key 'users').
-- NULL for manually created (non-LMS) events, by design.
alter table public.events
  add column if not exists lms_entered_by_id text,   -- raw LMS user id as sent, for audit
  add column if not exists sales_person_name text;   -- resolved display name at sync time

-- Backfill the raw id for every already-synced row. lms_raw already has it
-- (stripFinancials keeps it, see supabase/functions/lms-sync/index.ts). Past
-- events outside lms-sync's 7-days-back window are never re-synced, so this
-- backfill is their only source for the raw id.
update public.events
set lms_entered_by_id = nullif(trim(case lms_source
      when 'venue'    then lms_raw->>'fisc_entryby'
      when 'catering' then lms_raw->>'chc_cater_entryby' end), '')
where lms_raw is not null and lms_entered_by_id is null;

-- sales_person_name is filled separately, AFTER the first post-deploy lms-sync
-- run has populated lms_masters.key='users' — see
-- 20261208010000_events_sales_person_name_backfill.sql. Applying that one
-- before a sync has run would be a no-op (no users master to join against).
