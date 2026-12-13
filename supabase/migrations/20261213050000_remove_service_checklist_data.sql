-- The old flat, tickable "Service Checklist" (Event Briefing Done, Tables &
-- Chairs Setup, Buffet Counter Setup, ...) is removed — superseded by the
-- new per-menu-section "Menu by Section" reminders (see
-- service_menu_category_checklist, migration 20261213040000). Both the
-- `checklists` table (type='service' rows: the admin-editable item list)
-- and `dept_checks` (dept='service' rows: each function's tick-off state)
-- are SHARED tables other screens still use for their own, unrelated types
-- ('odc' in checklists; 'crockery'/'beverages'/'fruits'/'transport_load'/
-- 'odc' in dept_checks) — only the service-specific rows are removed here,
-- the tables themselves stay.
delete from public.checklists where type = 'service';
delete from public.dept_checks where dept = 'service';
