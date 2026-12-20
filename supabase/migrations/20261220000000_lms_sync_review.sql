-- LMS sync data-loss incident (2026-12-20): a user report that a real LMS
-- function (Ashneet Kaur, contract 00677) wasn't showing in Booked Functions
-- led to finding 25 more contracts hit by the same root cause -- lms-sync's
-- id-migration logic (supabase/functions/lms-sync/index.ts, migrateEventId)
-- had a bug on 2026-11-15 where migrating onto an already-tombstoned target
-- id left BOTH of a contract's ids tombstoned, including one case
-- (contract 00589) with 127 real event_items and a finalized Function Plan
-- sitting invisible for over two weeks. A same-day guard stopped this EXACT
-- shape from recurring, but only ever logged a console.warn -- which nobody
-- watches -- so there was no way to tell it happened at all short of a
-- direct SQL query, and no way to tell a genuine admin delete apart from a
-- sync-caused tombstone after the fact. This migration adds the two pieces
-- needed to close that gap: an attributable "who/when tombstoned this" trail
-- on `events` itself, and a queue table the app can actually show staff,
-- instead of Edge Function logs nobody reads.

-- ── events.deleted_at / deleted_by ──
-- Every tombstone writer today (src/App.jsx's user-delete action,
-- lms-sync's migrateEventId) just flips is_deleted -- there was no record of
-- WHO or WHEN, which is exactly why today's 26 recovered rows had to be
-- diagnosed by eye from lms_synced_at clustering instead of a direct query.
alter table public.events add column if not exists deleted_at timestamptz;
alter table public.events add column if not exists deleted_by text;

-- Stamps deleted_at automatically on ANY writer that flips is_deleted to
-- true (manual SQL included) unless that same statement already supplied
-- one -- a safety net, not the only way this gets set (App.jsx and
-- lms-sync's migrateEventId set deleted_by explicitly in the same write,
-- see their own changes). Un-tombstoning (is_deleted -> false) clears both
-- fields so a later re-delete gets a fresh, accurate stamp rather than
-- carrying a stale one forward -- this is exactly what happened to the 26
-- rows recovered just before this migration.
create or replace function public.stamp_events_deleted_at()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.is_deleted, false) = true and coalesce(old.is_deleted, false) = false then
    if new.deleted_at is null then
      new.deleted_at := now();
    end if;
  elsif coalesce(new.is_deleted, false) = false then
    new.deleted_at := null;
    new.deleted_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_events_deleted_at on public.events;
create trigger trg_events_deleted_at
before update on public.events
for each row
execute function public.stamp_events_deleted_at();

-- ── lms_sync_review: a human-actionable queue, not just a log line ──
-- Four kinds, each written by lms-sync (see its own changes):
--   tombstoned_target      -- migration target already tombstoned, skipped
--                              (the exact 2026-11-15 shape -- the guard
--                              already existed, it just never told anyone)
--   live_in_lms_but_deleted -- LMS still reports an id that is_deleted here
--                              (the general form of the same failure mode,
--                              whatever caused the tombstone)
--   id_change_unmigrated   -- an ambiguous/mismatched id swap, left to the
--                              normal insert/delete path, where the
--                              disappearing row still owns real child data
--   migration_incomplete   -- migrateEventId's own child-table re-point
--                              failed partway; the old row is deliberately
--                              NOT tombstoned in that case (see index.ts)
-- dedupe_key lets lms-sync safely upsert on every run (bump last_seen_at)
-- without spamming a new row per sync for the same unresolved issue.
create table if not exists public.lms_sync_review (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('tombstoned_target', 'live_in_lms_but_deleted', 'id_change_unmigrated', 'migration_incomplete')),
  dedupe_key text not null unique,
  lms_source text,
  lms_contract text,
  event_ids text[] not null default '{}',
  details jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by text,
  resolved_at timestamptz,
  note text
);

create index if not exists lms_sync_review_open_idx on public.lms_sync_review (status) where status = 'open';

-- RLS: Stage 1 permissive, matching this table's actual live siblings --
-- 20261112010000_rls_stage2_enforced.sql exists in this repo but was never
-- actually applied (confirmed live: `events` and everything else still runs
-- the Stage 1 `using (true) with check (true)` policy for anon+authenticated,
-- see event_item_placements' own migration for the same finding). Gating
-- this table on is_active_admin() while nothing else in the schema enforces
-- that yet would be inconsistent and untested against the real app; the
-- admin-only restriction lives in the UI layer (LmsReviewPanel.jsx, same as
-- every other admin-only screen in this codebase) until Stage 2 is for-real
-- deployed, at which point this table should fold into that migration's
-- table list like the comment there already asks for new tables to do.
alter table public.lms_sync_review enable row level security;
create policy lms_sync_review_stage1_permissive on public.lms_sync_review
  for all to anon, authenticated using (true) with check (true);

do $$
begin
  alter publication supabase_realtime add table public.lms_sync_review;
exception when duplicate_object then null;
end $$;
