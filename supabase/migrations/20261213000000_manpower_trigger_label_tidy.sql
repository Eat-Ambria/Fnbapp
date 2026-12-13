-- Kitchen Manpower Plan: tidy up trigger-rule labels shown on the printed/
-- edited plan. The original seed labels appended an implementation
-- descriptor ("Counter section", "station") or a slash-separated alt name
-- that read as noise once printed next to the counter's own column header
-- -- e.g. "1 Chinese & Conti snacks crew, Assembly Menu section present +1"
-- on the Chinese column. Pure label-text rename, no match_value/match_type
-- change -- every rule still fires on exactly the same dish/section it did
-- before.
update public.kitchen_manpower_trigger_rules set label = 'Kebab' where counter_key = 'snacks' and match_value = 'Kebab Counter';
update public.kitchen_manpower_trigger_rules set label = 'Galouti' where counter_key = 'snacks' and match_value = 'Galouti Counter';
update public.kitchen_manpower_trigger_rules set label = 'Dimsum' where counter_key = 'chinese' and match_value = 'dimsum';
update public.kitchen_manpower_trigger_rules set label = 'Teppanyaki' where counter_key = 'chinese' and match_value = 'mongolian';
update public.kitchen_manpower_trigger_rules set label = 'Assembly Menu' where counter_key = 'chinese' and match_value = 'Assembly Menu';
update public.kitchen_manpower_trigger_rules set label = 'Ram Babu Paratha' where counter_key = 'indian_sweet' and match_value = 'Ram Babu Paratha';
