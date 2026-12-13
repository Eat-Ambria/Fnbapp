-- Kitchen Manpower Plan: shorten the Indian Curry trigger-rule's label --
-- it was seeded identical to its own match_value ("Assorted Vegetable On
-- Tawa Live"), which read as a full dish name rather than a short
-- admin-facing label once it started showing up in the "+ Add" suggestion
-- list. Pure label-text rename, match_value/match_type unchanged -- the
-- rule still fires on exactly the same dish.
update public.kitchen_manpower_trigger_rules set label = 'Veg tawa live' where counter_key = 'indian_curry' and match_value = 'Assorted Vegetable On Tawa Live';
