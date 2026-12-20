-- LMS sync data-loss audit — SELECT-only, safe to paste into the Supabase
-- SQL editor (or run via `npx supabase db query --remote --read-only`) at
-- any time. Written after the 2026-12-20 incident (26 real functions found
-- invisible due to a 2026-11-15 lms-sync bug, see
-- supabase/migrations/20261220000000_lms_sync_review.sql for the full
-- story) — this is the repeatable version of the one-off query used to
-- find them, so nobody has to re-derive it from scratch next time.
--
-- Once lms-sync's own hardening (see its own changes) is live, new
-- occurrences of all three sections below should mostly show up in
-- `lms_sync_review` / LmsReviewPanel instead — this script is for a manual
-- sweep (e.g. right after deploying the fix, to confirm nothing older is
-- still hiding) or for auditing a different child table this plan didn't
-- anticipate.
--
-- Every section surfaces child-data counts (event_items / event_configs /
-- kitchen_tracking / Function Plan) because the right id to revive is NOT
-- always "whichever synced most recently" — it has been, in every case seen
-- so far, but a human should see the counts and override the suggestion
-- rather than trust it blindly (contract 00589 in the 2026-12-20 incident
-- had 127 real event_items on one sibling — the script makes that visible,
-- it does not revive anything itself).

-- ── Section A: tombstoned rows that still own real child data ──
-- Needs no timestamp/grouping assumption at all — catches a tombstoned
-- sibling even when some OTHER sibling of the same contract is still
-- active (a contract with 2+ real functions, one of which got wrongly
-- deleted), which Section B's "every sibling tombstoned" rule would miss.
select
  'A: tombstoned with child data' as section,
  e.id, e.lms_source, e.lms_contract, e.guest, e.date, e.venue, e.pax,
  e.is_deleted, e.deleted_at, e.deleted_by, e.lms_synced_at,
  (select count(*) from event_items ei where ei.event_id = e.id) as items_count,
  (select count(*) from event_configs ec where ec.event_id = e.id) as configs_count,
  (select count(*) from kitchen_tracking kt where kt.ev_id = e.id) as kt_count,
  (select count(*) from event_function_plans fp where fp.event_id = e.id) as fp_count,
  (select bool_or(fp.locked) from event_function_plans fp where fp.event_id = e.id) as fp_locked,
  (select bool_or(fp.sent_to_kitchen) from event_function_plans fp where fp.event_id = e.id) as fp_sent_to_kitchen
from events e
where e.is_deleted = true
  and e.id like 'LMS-%'
  and (
    exists (select 1 from event_items ei where ei.event_id = e.id)
    or exists (select 1 from event_configs ec where ec.event_id = e.id)
    or exists (select 1 from kitchen_tracking kt where kt.ev_id = e.id)
    or exists (select 1 from event_function_plans fp where fp.event_id = e.id)
  )
order by e.lms_contract, e.id;

-- ── Section B: every sibling id for a contract is tombstoned ──
-- synced_spread_seconds: how far apart (in time) the siblings' own
-- lms_synced_at values are. A near-zero spread across a BATCH of contracts
-- (not just one) is the signature of a single buggy sync run tombstoning
-- several contracts at once (exactly the 2026-11-15 incident) rather than
-- ordinary, independent admin deletes spread out over weeks.
-- suggested_revive: the sibling with the most child data (ties broken by
-- latest lms_synced_at) — a suggestion to look at, not to trust blindly.
with siblings as (
  select
    e.lms_source, e.lms_contract, e.id, e.guest, e.date, e.venue, e.pax,
    e.is_deleted, e.deleted_at, e.deleted_by, e.lms_synced_at,
    (select count(*) from event_items ei where ei.event_id = e.id) as items_count,
    (select count(*) from event_configs ec where ec.event_id = e.id) as configs_count,
    (select count(*) from kitchen_tracking kt where kt.ev_id = e.id) as kt_count,
    (select count(*) from event_function_plans fp where fp.event_id = e.id) as fp_count
  from events e
  where e.id like 'LMS-%' and e.lms_contract is not null
),
groups as (
  select
    lms_source, lms_contract,
    count(*) as total_siblings,
    count(*) filter (where is_deleted) as deleted_siblings,
    max(lms_synced_at) - min(lms_synced_at) as synced_spread
  from siblings
  group by lms_source, lms_contract
  having count(*) filter (where is_deleted) = count(*)  -- every sibling tombstoned
)
select
  'B: all siblings tombstoned' as section,
  s.lms_contract, s.id, s.guest, s.date, s.venue, s.pax,
  s.is_deleted, s.deleted_at, s.deleted_by, s.lms_synced_at,
  s.items_count, s.configs_count, s.kt_count, s.fp_count,
  g.total_siblings as active_siblings,
  extract(epoch from g.synced_spread)::int as synced_spread_seconds,
  first_value(s.id) over (
    partition by s.lms_source, s.lms_contract
    order by (s.items_count + s.configs_count + s.kt_count + s.fp_count) desc, s.lms_synced_at desc
  ) as suggested_revive
from siblings s
join groups g using (lms_source, lms_contract)
order by g.synced_spread asc, s.lms_contract, s.id;
-- ^ change `having count(*) filter (where is_deleted) = count(*)` to also
-- include partially-tombstoned contracts if ever needed — left strict here
-- to match Section A's "still has an active sibling" exclusion.

-- ── Section C: active rows flagged lms_missing_since that own real data ──
-- Separate failure mode (confirmed 2026-12-20, NOT the tombstone bug): any
-- active (is_deleted = false) row flagged lms_missing_since is hidden
-- entirely from Booked Functions / Dashboard / Reports (per 8046a91,
-- 2026-12-15, explicit request) with no badge or toggle to reveal it. A
-- false positive here (sync truncation, an LMS account-visibility quirk —
-- both already documented in lms-sync/index.ts) silently hides a real,
-- still-current function with no way to notice short of this query.
select
  'C: active but hidden by lms_missing_since' as section,
  e.id, e.lms_source, e.lms_contract, e.guest, e.date, e.venue, e.pax,
  e.lms_missing_since,
  (select count(*) from event_items ei where ei.event_id = e.id) as items_count,
  (select count(*) from event_configs ec where ec.event_id = e.id) as configs_count,
  (select count(*) from event_function_plans fp where fp.event_id = e.id) as fp_count
from events e
where e.is_deleted = false
  and e.lms_missing_since is not null
order by e.lms_missing_since desc;
