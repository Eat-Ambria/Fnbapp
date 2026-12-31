-- Standing "Keep in mind" reminders (service_menu_category_checklist, see
-- 20261213040000_service_menu_section_categories.sql) were always a single
-- tick-mark item. Some items genuinely need checking more than once across
-- the function (e.g. "Counter Hygiene and Cleanliness" before, during AND
-- after service) — multi_check flags those; the print view
-- (MenuSectionChecklistPrint.jsx) renders a flagged item as one row with 3
-- boxes (Before/During/After Service) instead of a single ☐.
alter table public.service_menu_category_checklist
  add column if not exists multi_check boolean not null default false;
