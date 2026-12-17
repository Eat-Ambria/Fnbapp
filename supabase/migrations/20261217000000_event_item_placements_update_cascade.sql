-- Fix: merging two dishes in Dish Library ("Find Duplicates") throws
-- "update or delete on table event_items violates foreign key constraint
-- event_item_placements_event_id_dish_name_fkey" whenever the merge needs
-- to RENAME a source dish's event_items row onto the target name (the
-- branch of DishLibrary.jsx's applyRenameToBookings that runs when no
-- event_items row for the target already exists on that event -- see
-- `toRenameByName`). event_item_placements' composite FK to event_items
-- (event_id, dish_name) was given ON DELETE CASCADE
-- (20261130000000_event_item_placements.sql) but no ON UPDATE action, so
-- `UPDATE event_items SET dish_name = target WHERE ...` leaves any
-- referencing placement row pointing at a dish_name no longer present in
-- event_items -- Postgres rejects the UPDATE under the default (NO ACTION)
-- behavior for a composite FK with no ON UPDATE clause.
--
-- ON UPDATE CASCADE is safe here: a placement row can only exist for an
-- (event_id, dish_name) pair that already has a matching event_items row
-- (the FK itself guarantees that), so applyRenameToBookings's rename
-- branch only ever fires for events where the TARGET name has no existing
-- event_items row yet -- meaning no placement row can already exist under
-- the target name for that same event either. Cascading the rename can
-- therefore never collide with this table's own
-- unique(event_id, dish_name, catalogue_section_id) constraint.
alter table public.event_item_placements
  drop constraint event_item_placements_event_id_dish_name_fkey,
  add constraint event_item_placements_event_id_dish_name_fkey
    foreign key (event_id, dish_name) references public.event_items(event_id, dish_name)
    on delete cascade on update cascade;
