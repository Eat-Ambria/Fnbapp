// Ambria FnB — shared data/compute for the Service Manpower Plan's "Menu by
// Section" print (src/components/MenuSectionChecklistPrint.jsx) — pulled out
// into its own hook so the fetch/compute logic has exactly one copy (the
// two-copies-of-one-fact trap KNOWN_ISSUES.md documents elsewhere in this
// app). Previously also shared with an on-screen MenuSectionChecklistModal.jsx
// view, removed 2026-12-23 (redundant with this same print button).
import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase.js";
import { MENU_CATEGORIES, computeMenuByCategory, attachGroupTimings } from "../lib/serviceMenuCategories.js";
import { TIMING_FIELD_GROUPS, buildSectionTimingLookup, buildSectionParentByChildName, resolveTimingField, formatSectionTiming } from "../lib/sectionTimingMap.js";
import { subVenueFor, sessionLabelFor } from "./useManpowerPlanData.js";
import { time12 } from "./helpers.js";

// `groups`: one category's own groups, already timing-sorted by
// attachGroupTimings — its first entry is the earliest-timed one if any
// group on this page has a mapped timing at all, so "Live By" always means
// *this page's* earliest counter, not the function as a whole. Falls back to
// the function's own start time (labeled "Function") when nothing on this
// page has a timing mapped — never a guessed time.
// functionStartTime: the FP-declared event_function_plans.function_start_time
// (already "07:00 PM"-formatted), when known — preferred over the raw
// events.time column for the "Function" fallback below, same reasoning
// ServiceManpowerPlanPage's own header gives: events.time is a coarse time
// entered at booking and can go stale once the real Function Plan is filled
// in, which would otherwise contradict this page's own group timings (all
// computed off this same FP field via attachGroupTimings).
export function buildHeaderInfo(event, groups, functionStartTime) {
  var ev = event || {};
  var earliest = (groups || [])[0];
  var hasLiveBy = !!(earliest && earliest.hasTime);
  return {
    subVenue: subVenueFor(ev),
    venue: ev.venue || '',
    session: sessionLabelFor(ev),
    pax: ev.pax ? String(ev.pax) : '',
    liveByLabel: hasLiveBy ? 'Live By' : 'Function',
    liveByValue: hasLiveBy ? earliest.time : (functionStartTime || (ev.time ? time12(ev.time) : '')),
  };
}

export function useMenuSectionCategoryData(event) {
  var [loading, setLoading] = useState(true);
  var [err, setErr] = useState("");
  var [byCategory, setByCategory] = useState({});
  var [reminders, setReminders] = useState({});
  // The FP-declared "Function start" time (event_function_plans.function_start_time,
  // already stored "07:00 PM"-formatted by FunctionPlanTab's own TimeInput12) —
  // exposed for ServiceManpowerPlanPage's header, which otherwise has no other
  // way to reach this same fetch. Deliberately NOT the raw events.time column:
  // that's a coarse time entered at booking and can go stale once the real
  // Function Plan is filled in, the exact two-copies-of-one-fact split this
  // file's own header comment already warns about.
  var [functionStartTime, setFunctionStartTime] = useState('');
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
    // event_function_plans columns: same TIMING_FIELD_GROUPS-driven column
    // list KitchenHub.jsx's own Day Sheet timings fetch uses, just scoped to
    // this one event (Menu by Section is always one function, never a
    // whole-day sheet) rather than a batch of ids. assembly_enabled isn't a
    // TIMING_FIELD_GROUPS entry itself, but formatSectionTiming() gates
    // assembly_time's display on it, so it has to be fetched alongside it.
    var timingCols = ["event_id", "assembly_enabled"].concat(TIMING_FIELD_GROUPS.map(function (g) { return g.id; }))
      .concat(TIMING_FIELD_GROUPS.filter(function (g) { return g.end; }).map(function (g) { return g.end; }));
    Promise.all([
      supabase.from("event_items").select("dish_name").eq("event_id", event.id),
      supabase.from("dish_catalogue_sections").select("id, name, parent_section_id, sort_order"),
      supabase.from("service_menu_category_map").select("section_id, category_key"),
      supabase.from("service_menu_category_checklist").select("category_key, label, sort_order, multi_check").order("sort_order"),
      supabase.from("section_timing_map").select("section_label, timing_field"),
      supabase.from("event_function_plans").select(timingCols.join(",")).eq("event_id", event.id).maybeSingle(),
    ]).then(function (res) {
      if (cancelled) return;
      var firstError = res.map(function (r) { return r && r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;
      var dishNames = (res[0].data || []).map(function (r) { return r.dish_name; }).filter(Boolean);
      // event_items stays empty until this function's Items tab has been
      // opened at least once (see KitchenHub.jsx's daySheetMenuArr, which
      // hit the exact same thing for the Kitchen Day Sheet) — a package
      // already assigned to a brand-new/untouched function means its real
      // dishes sit on events.menu (the Kitchen-only mirror) with nothing in
      // event_items yet, so this printed every "On the menu" section as
      // "Nothing on this function's menu" even though a menu was assigned.
      // Fall back to that mirror ONLY when event_items has genuinely zero
      // rows (this query already throws on a real fetch error, caught
      // below, so reaching this line means the read itself succeeded) —
      // once a function has any real event_items rows, keep trusting them
      // exclusively, same as before.
      if (dishNames.length === 0) {
        var mirror = event.menu;
        var mirrorArr;
        if (Array.isArray(mirror)) mirrorArr = mirror;
        else if (typeof mirror === 'string' && mirror) { try { mirrorArr = JSON.parse(mirror); } catch (e) { mirrorArr = []; } }
        else mirrorArr = [];
        dishNames = mirrorArr.filter(Boolean);
      }
      var sectionsById = {};
      (res[1].data || []).forEach(function (s) { sectionsById[s.id] = s; });
      var categoryMapBySection = {};
      (res[2].data || []).forEach(function (r) { categoryMapBySection[r.section_id] = r.category_key; });
      var sectionTimingMap = buildSectionTimingLookup(res[4].data);
      var sectionParentByChildName = buildSectionParentByChildName(sectionsById);
      var fpRow = res[5].data || null;
      function resolveTime(label) {
        var fieldId = resolveTimingField(label, sectionTimingMap, sectionParentByChildName);
        return fieldId ? formatSectionTiming(fpRow, fieldId) : '';
      }

      var uniqueDishNames = Array.from(new Set(dishNames));
      return supabase.from("dish_section_links").select("dish_name, section_id").in("dish_name", uniqueDishNames.length ? uniqueDishNames : ['']).then(function (linkRes) {
        if (cancelled) return;
        if (linkRes.error) throw linkRes.error;
        var dishSectionsMap = {};
        (linkRes.data || []).forEach(function (r) {
          if (!r.dish_name || !r.section_id) return;
          (dishSectionsMap[r.dish_name] = dishSectionsMap[r.dish_name] || []).push({ section_id: r.section_id });
        });
        var byCat = computeMenuByCategory(uniqueDishNames, dishSectionsMap, sectionsById, categoryMapBySection);
        var startTime = fpRow && fpRow.function_start_time;
        Object.keys(byCat).forEach(function (cat) { byCat[cat] = attachGroupTimings(byCat[cat], resolveTime, startTime); });
        setByCategory(byCat);
        // {label, multiCheck} rather than a bare label string — the print
        // view (MenuSectionChecklistPrint.jsx) groups "check once" items
        // from "check 3x" (Before/During/After Service) ones, so it needs
        // each item's own flag, not just its text.
        var rem = {};
        MENU_CATEGORIES.forEach(function (c) { rem[c.key] = []; });
        (res[3].data || []).forEach(function (r) { if (rem[r.category_key]) rem[r.category_key].push({ label: r.label, multiCheck: !!r.multi_check }); });
        setReminders(rem);
        setFunctionStartTime(startTime || '');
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
    functionStartTime: effectiveLoading ? '' : functionStartTime,
  };
}
