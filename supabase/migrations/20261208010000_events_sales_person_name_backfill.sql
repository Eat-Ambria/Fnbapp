-- Run this ONLY after at least one lms-sync has completed successfully since
-- the updated Edge Function was deployed (confirm via:
--   select data from lms_masters where key = 'users';
-- — should return ~80 entries, id -> display name). Applying this before that
-- is a harmless no-op (the join finds nothing), not an error.
update public.events e
set sales_person_name = m.data->>e.lms_entered_by_id
from public.lms_masters m
where m.key = 'users' and e.lms_entered_by_id is not null and e.sales_person_name is null;
