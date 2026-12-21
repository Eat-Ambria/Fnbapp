// Ambria FnB — shared data/compute for the Service Manpower Plan's "Menu by
// Section" view (src/components/MenuSectionChecklistModal.jsx, the
// on-screen read-only view) and its print counterpart
// (src/components/MenuSectionChecklistPrint.jsx) — pulled out of the modal
// into its own hook so the two don't each carry their own copy of the same
// fetch/compute logic (the two-copies-of-one-fact trap KNOWN_ISSUES.md
// documents elsewhere in this app).
import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase.js";
import { MENU_CATEGORIES, computeMenuByCategory } from "../lib/serviceMenuCategories.js";

export function useMenuSectionCategoryData(event) {
  var [loading, setLoading] = useState(true);
  var [err, setErr] = useState("");
  var [byCategory, setByCategory] = useState({});
  var [reminders, setReminders] = useState({});
  // Which event id `byCategory`/`reminders` actually belong to. Switching to
  // a different event only flips `loading` back to true once this effect
  // RUNS (after the prop change has already painted), so a close-then-
  // reopen-for-a-different-function could otherwise flash the previous
  // function's stale menu for one frame under the new function's header.
  // Comparing ids at render time (below) instead of waiting on that effect
  // closes the gap.
  var [loadedForId, setLoadedForId] = useState(null);

  useEffect(function () {
    if (!event || !event.id) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      supabase.from("event_items").select("dish_name").eq("event_id", event.id),
      supabase.from("dish_catalogue_sections").select("id, name, parent_section_id, sort_order"),
      supabase.from("service_menu_category_map").select("section_id, category_key"),
      supabase.from("service_menu_category_checklist").select("category_key, label, sort_order").order("sort_order"),
    ]).then(function (res) {
      if (cancelled) return;
      var firstError = res.map(function (r) { return r && r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;
      var dishNames = (res[0].data || []).map(function (r) { return r.dish_name; }).filter(Boolean);
      var sectionsById = {};
      (res[1].data || []).forEach(function (s) { sectionsById[s.id] = s; });
      var categoryMapBySection = {};
      (res[2].data || []).forEach(function (r) { categoryMapBySection[r.section_id] = r.category_key; });

      var uniqueDishNames = Array.from(new Set(dishNames));
      return supabase.from("dish_section_links").select("dish_name, section_id").in("dish_name", uniqueDishNames.length ? uniqueDishNames : ['']).then(function (linkRes) {
        if (cancelled) return;
        if (linkRes.error) throw linkRes.error;
        var dishSectionsMap = {};
        (linkRes.data || []).forEach(function (r) {
          if (!r.dish_name || !r.section_id) return;
          (dishSectionsMap[r.dish_name] = dishSectionsMap[r.dish_name] || []).push({ section_id: r.section_id });
        });
        setByCategory(computeMenuByCategory(uniqueDishNames, dishSectionsMap, sectionsById, categoryMapBySection));
        var rem = {};
        MENU_CATEGORIES.forEach(function (c) { rem[c.key] = []; });
        (res[3].data || []).forEach(function (r) { if (rem[r.category_key]) rem[r.category_key].push(r.label); });
        setReminders(rem);
        setLoading(false);
        setLoadedForId(event.id);
      });
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[useMenuSectionCategoryData] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
      setLoadedForId(event.id); // settled (failed) for this id -- lets the error render instead of being masked as "still loading"
    });
    return function () { cancelled = true; };
  }, [event && event.id]);

  var currentId = event && event.id;
  var effectiveLoading = loading || loadedForId !== currentId;
  return {
    loading: effectiveLoading,
    err: err,
    byCategory: effectiveLoading ? {} : byCategory,
    reminders: effectiveLoading ? {} : reminders,
  };
}
