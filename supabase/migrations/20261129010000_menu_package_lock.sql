-- Lets an admin lock a menu package's own definition (dishes, sections,
-- pricing) so it can't be edited until unlocked with the shared
-- package_unlock_code (set in Access Manager, stored in app_settings — same
-- pattern as the existing FP re-open code). Does not affect any
-- event/proposal already built from this package; those stay editable in
-- their own Menu Builder regardless, by design.
alter table menu_packages
  add column if not exists locked boolean not null default false,
  add column if not exists locked_by text,
  add column if not exists locked_at timestamptz;
