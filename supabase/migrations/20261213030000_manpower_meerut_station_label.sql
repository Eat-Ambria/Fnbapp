-- Kitchen Manpower Plan: shorten the "Biscuit Roti (Meerut item)" trigger
-- rule's label -- it read confusingly next to "Tandoor Boys"/"Fulka"/
-- "Muradabadi Dal" once all four lines sat stacked in the same cell. Pure
-- label-text rename, match_value/match_type unchanged -- the rule still
-- fires on exactly the same dish (match_value 'biscuit').
update public.kitchen_manpower_trigger_rules set label = 'Meerut Station' where counter_key = 'tandoor' and match_value = 'biscuit';
