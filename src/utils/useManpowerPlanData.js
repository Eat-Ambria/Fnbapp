// Ambria FnB — Kitchen Manpower Plan: shared data hook.
//
// Extracted out of ManpowerPlanPrint.jsx so a second, editing-focused screen
// (ManpowerPlanEdit.jsx) can reuse the exact same fetch/realtime/save/compute
// logic instead of duplicating ~150 lines of it. Both screens read the same
// `event_manpower_plan` + `kitchen_manpower_day_adjustments` tables and must
// stay in lockstep (an edit in one view has to show in the other) -- a single
// hook is the only way to guarantee that.
import React from "react";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { buildDishSectionsMap, sectionIdsFor } from "../lib/dishSections.js";
import { computeManpowerRow, setLabelFor, MANPOWER_COUNTERS } from "../lib/manpowerPlan.js";
import { resolvePkgName } from "../lib/eventItems.js";

export function pkgNameFor(ev) {
  var raw = ev.menu_package || ev.menuPackage || "";
  return resolvePkgName(raw) || raw;
}

// The specific lawn/hall within the venue property (e.g. "EMERALD LAWN +
// GLASS HOUSE" at "Manaktala Farm") -- only carried on events.lms_raw.address1,
// with events.odc_location as the ODC-contract equivalent (see
// FunctionPlanPrintView.jsx's own subVenue/addressValue split).
export function subVenueFor(ev) {
  var raw = ev.lms_raw || {};
  function clean(v) { return (v && String(v).trim()) || ""; }
  return clean(raw.address1) || clean(ev.odc_location);
}

// Meal timing (Lunch/Dinner/...), NOT the event occasion type (Reception,
// Sangeet, ...) -- same fiscd_session/chcd_session pair FunctionPlanPrintView.jsx's
// own sessionLabel already reads (a venue contract carries fiscd_session, a
// catering contract carries chcd_session; never both on the same row).
export function sessionLabelFor(ev) {
  var raw = ev.lms_raw || {};
  return (raw.fiscd_session || raw.chcd_session) || "";
}

export function breakdownText(b) {
  if (b.display) return b.display;
  if (b.kind === "base" || b.kind === "override" || b.kind === "count") return b.label;
  return b.label + " +" + b.headcount;
}
export function cellTitle(breakdown) {
  return (breakdown || []).map(breakdownText).join("\n");
}

export function prettyDate(d) {
  try {
    var dp = String(d).split("-");
    var dObj = new Date(+dp[0], (+dp[1]) - 1, +dp[2]);
    return dObj.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", weekday: "long" });
  } catch (e) { return d; }
}

function parseBaseRules(rows) {
  var map = {};
  (rows || []).forEach(function (r) {
    var ref = r.ref_data;
    if (typeof ref === "string") { try { ref = JSON.parse(ref); } catch (e) { ref = []; } }
    map[r.counter_key] = { ref: ref || [], per100: +r.per_100 || 0, per50: +r.per_50 || 0 };
  });
  return map;
}

// Sentinel eventId for the day-level footer rows (Others/Salaried Staff) --
// shares the same "editing one thing at a time" idea every caller's own
// local `editing` state uses, just keyed by this instead of a real event id.
export var DAY_ADJ_ID = "__day_adjustments__";

// `dateEvs`: the functions on this date/range (same shape KitchenHub already
// passes to ManpowerPlanPrint). `date`/`rangeEnd`/`isRange`: drive the
// footer rows' plan_key, same meaning as elsewhere in this feature.
export function useManpowerPlanData({ dateEvs, date, rangeEnd, isRange }) {
  var [loading, setLoading] = React.useState(true);
  var [dishNamesByEvent, setDishNamesByEvent] = React.useState({});
  var [sectionNameById, setSectionNameById] = React.useState({});
  var [dishSectionsMap, setDishSectionsMap] = React.useState({});
  var [baseRules, setBaseRules] = React.useState({});
  var [triggerRules, setTriggerRules] = React.useState([]);
  var [planByEvent, setPlanByEvent] = React.useState({}); // { [event_id]: { overrides, notes } }
  var [dayAdjustments, setDayAdjustments] = React.useState({}); // { [counterKey]: { additions, salaried } } -- day-level footer rows, keyed by planKey, not by event
  var [customLabelsByCounter, setCustomLabelsByCounter] = React.useState({}); // { [counterKey]: [label, ...] } -- the reusable "+ Add" suggestion list, shared across every function/date, not scoped to this report's own evIds/planKey
  var [loadError, setLoadError] = React.useState(null);

  var evIds = (dateEvs || []).map(function (e) { return e.id; });
  var evIdsKey = evIds.slice().sort().join(",");
  // Identifies this report's footer-row data (Others/Salaried Staff apply to
  // the whole date/range being viewed, not to one function) -- a plain date,
  // or "start..end" for a date range.
  var planKey = isRange ? (date + ".." + rangeEnd) : date;

  React.useEffect(function () {
    var cancelled = false;
    if (evIds.length === 0) { setLoading(false); return; }
    setLoading(true);
    setLoadError(null);
    Promise.all([
      supabase.from("dish_catalogue_sections").select("id, name"),
      fetchAllRows(function () { return supabase.from("dish_section_links").select("dish_name, section_id, sort_order, created_at"); }),
      supabase.from("kitchen_manpower_base_rules").select("*"),
      supabase.from("kitchen_manpower_trigger_rules").select("*").eq("is_active", true),
      // .order('ordering') is required, not optional — fetchAllRows pages
      // through .range() in a loop, and without a stable sort Postgres can
      // return a different row order on every call, silently dropping rows
      // that fall in the gap between two differently-ordered paginated
      // requests once a day's combined event_items passes 1000 rows. This
      // exact bug (same table, same per-day batching) silently dropped 2 of
      // 11 functions from the sibling Day Sheet feature — see
      // KitchenHub.jsx's own event_items fetch for the full writeup.
      fetchAllRows(function () { return supabase.from("event_items").select("event_id, dish_name").in("event_id", evIds).order("ordering", { ascending: true }); }),
      supabase.from("event_manpower_plan").select("*").in("event_id", evIds),
      supabase.from("kitchen_manpower_day_adjustments").select("*").eq("plan_key", planKey),
      supabase.from("kitchen_manpower_custom_labels").select("counter_key, label").order("label", { ascending: true }),
    ]).then(function (res) {
      if (cancelled) return;
      var firstError = [res[0], res[2], res[3], res[5]].map(function (r) { return r && r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;
      var secRows = (res[0] && res[0].data) || [];
      var linkRows = res[1] || [];
      var baseRuleRows = (res[2] && res[2].data) || [];
      var triggerRuleRows = (res[3] && res[3].data) || [];
      var itemRows = res[4] || [];
      var planRows = (res[5] && res[5].data) || [];
      // The day-adjustments footer rows and the "+ Add" suggestion list are
      // both secondary add-ons to the main report -- a missing migration or
      // a transient failure here degrades to "no adjustments yet"/"no
      // suggestions yet" instead of blocking the whole per-function report
      // with a loadError banner.
      if (res[6] && res[6].error) console.warn("[useManpowerPlanData] failed to load day adjustments (migration not applied yet?)", res[6].error);
      var adjRows = (res[6] && res[6].data) || [];
      if (res[7] && res[7].error) console.warn("[useManpowerPlanData] failed to load custom-label suggestions (migration not applied yet?)", res[7].error);
      var customLabelRows = (res[7] && res[7].data) || [];

      var secNameMap = {};
      secRows.forEach(function (s) { secNameMap[s.id] = s.name; });
      setSectionNameById(secNameMap);
      setDishSectionsMap(buildDishSectionsMap(linkRows));
      setBaseRules(parseBaseRules(baseRuleRows));
      setTriggerRules(triggerRuleRows);

      var byEvent = {};
      itemRows.forEach(function (r) {
        if (!byEvent[r.event_id]) byEvent[r.event_id] = [];
        byEvent[r.event_id].push(r.dish_name);
      });
      setDishNamesByEvent(byEvent);

      var planMap = {};
      planRows.forEach(function (r) { planMap[r.event_id] = { overrides: r.overrides || {}, notes: r.notes || "" }; });
      setPlanByEvent(planMap);

      var adjMap = {};
      adjRows.forEach(function (r) { adjMap[r.counter_key] = { additions: +r.additions || 0, salaried: +r.salaried || 0 }; });
      setDayAdjustments(adjMap);

      var labelMap = {};
      customLabelRows.forEach(function (r) {
        if (!labelMap[r.counter_key]) labelMap[r.counter_key] = [];
        labelMap[r.counter_key].push(r.label);
      });
      setCustomLabelsByCounter(labelMap);
      setLoading(false);
    }).catch(function (e) {
      console.error("[useManpowerPlanData] failed to load", e);
      if (!cancelled) { setLoadError((e && e.message) || String(e)); setLoading(false); }
    });
    return function () { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evIdsKey, planKey]);

  // Realtime: an override saved from another device/tab shows here live,
  // same expectation as every other planning screen in this app.
  React.useEffect(function () {
    if (!supabase || evIds.length === 0) return;
    var ch = supabase.channel("manpower_plan_rt_" + Date.now())
      .on("postgres_changes", { event: "*", schema: "public", table: "event_manpower_plan" }, function (payload) {
        var row = (payload.new && Object.keys(payload.new).length) ? payload.new : payload.old;
        if (!row || evIds.indexOf(row.event_id) === -1) return;
        setPlanByEvent(function (p) {
          var next = Object.assign({}, p);
          if (payload.eventType === "DELETE") { delete next[row.event_id]; return next; }
          next[row.event_id] = { overrides: payload.new.overrides || {}, notes: payload.new.notes || "" };
          return next;
        });
      }).subscribe();
    return function () { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evIdsKey]);

  // Realtime for the day-level footer rows (Others/Salaried Staff) -- same
  // reasoning as the subscription above, just a different table/key.
  React.useEffect(function () {
    if (!supabase || evIds.length === 0) return;
    var ch = supabase.channel("manpower_day_adj_rt_" + Date.now())
      .on("postgres_changes", { event: "*", schema: "public", table: "kitchen_manpower_day_adjustments" }, function (payload) {
        var row = (payload.new && Object.keys(payload.new).length) ? payload.new : payload.old;
        if (!row || row.plan_key !== planKey) return;
        setDayAdjustments(function (p) {
          var next = Object.assign({}, p);
          if (payload.eventType === "DELETE") { delete next[row.counter_key]; return next; }
          next[row.counter_key] = { additions: +payload.new.additions || 0, salaried: +payload.new.salaried || 0 };
          return next;
        });
      }).subscribe();
    return function () { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evIdsKey, planKey]);

  // Realtime for the "+ Add" suggestion list -- a label saved from another
  // device/tab shows up here live too, same expectation as every other
  // piece of this feature. Not scoped to evIds/planKey at all (this is a
  // shared, date-independent vocabulary), so it only needs re-subscribing
  // when the screen itself mounts/unmounts a real set of functions.
  React.useEffect(function () {
    if (!supabase || evIds.length === 0) return;
    var ch = supabase.channel("manpower_custom_labels_rt_" + Date.now())
      .on("postgres_changes", { event: "*", schema: "public", table: "kitchen_manpower_custom_labels" }, function (payload) {
        var row = (payload.new && Object.keys(payload.new).length) ? payload.new : payload.old;
        if (!row) return;
        setCustomLabelsByCounter(function (p) {
          var current = p[row.counter_key] || [];
          if (payload.eventType === "DELETE") {
            var without = current.filter(function (l) { return l !== row.label; });
            if (without.length === current.length) return p;
            var next = Object.assign({}, p);
            next[row.counter_key] = without;
            return next;
          }
          if (current.indexOf(payload.new.label) !== -1) return p;
          var nextList = current.concat([payload.new.label]).sort();
          var nextMap = Object.assign({}, p);
          nextMap[row.counter_key] = nextList;
          return nextMap;
        });
      }).subscribe();
    return function () { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evIdsKey]);

  function sectionsForDish(name) {
    return sectionIdsFor(name, dishSectionsMap).map(function (id) { return sectionNameById[id]; }).filter(Boolean);
  }

  function dishNamesFor(ev) {
    if (ev.external_caterer) return [];
    var names = dishNamesByEvent[ev.id] || [];
    var out = ev.outsourced_dishes;
    if (Array.isArray(out) && out.length > 0) {
      var skip = {};
      out.forEach(function (n) { skip[n] = true; });
      names = names.filter(function (n) { return !skip[n]; });
    }
    return names;
  }

  // `overrides` shape: { [counterKey]: number } for a whole-cell manual
  // total (legacy, still supported for a counter whose formula missed
  // something entirely), PLUS `overrides.lines: { [counterKey]: {
  // [breakdownEntryKey]: number } }` for overriding one contributing entry
  // at a time -- the two are mutually exclusive per counter (see
  // saveOverride/saveLineOverride below): whichever was edited most
  // recently wins and clears the other for that counter. Two more, added
  // for the edit screen's "remove a line"/"add a custom line" asks:
  // `overrides.removedLines: { [counterKey]: { [breakdownEntryKey]: true } }`
  // hides an auto-computed line entirely (distinct from a line override of
  // 0, which still shows the line) -- the paper sheet's own "just cross it
  // out" move. `overrides.customLines: { [counterKey]: [{key,label,
  // headcount}] }` adds a line the formula never produced at all (e.g. a
  // one-off like "Pushkar Tea"), each with its own stable key so it can be
  // individually re-edited or removed later. Both are no-ops when the whole
  // cell is already manually overridden -- same "whichever was edited most
  // recently wins" precedence as the existing total-vs-lines split.
  function rowFor(ev) {
    var base = computeManpowerRow({
      dishNames: dishNamesFor(ev),
      sectionsForDish: sectionsForDish,
      baseRules: baseRules,
      triggerRules: triggerRules,
      pax: ev.pax,
    });
    var overrides = (planByEvent[ev.id] && planByEvent[ev.id].overrides) || {};
    var lineOverrides = overrides.lines || {};
    var removedLines = overrides.removedLines || {};
    var customLines = overrides.customLines || {};
    Object.keys(base).forEach(function (counterKey) {
      var cell = base[counterKey];
      var wholeOverride = overrides[counterKey];
      if (wholeOverride != null) {
        // Keep the auto-computed breakdown visible even once the total is
        // manually overridden -- a manual edit means "the formula's answer
        // is wrong," not "forget how it was computed."
        base[counterKey] = Object.assign({}, cell, { total: +wholeOverride, overridden: true });
        return;
      }
      var counterLines = lineOverrides[counterKey];
      var counterRemoved = removedLines[counterKey] || {};
      var counterCustom = customLines[counterKey] || [];
      var hasRemoved = Object.keys(counterRemoved).length > 0;
      var hasCustom = counterCustom.length > 0;
      if (!(counterLines && Object.keys(counterLines).length > 0) && !hasRemoved && !hasCustom) return;
      var anyOverridden = hasRemoved;
      var newBreakdown = cell.breakdown
        .filter(function (b) { return !(b.key != null && counterRemoved[b.key]); })
        .map(function (b) {
          if (b.key == null || !counterLines || !Object.prototype.hasOwnProperty.call(counterLines, b.key)) return b;
          anyOverridden = true;
          var headcount = +counterLines[b.key];
          return Object.assign({}, b, {
            headcount: headcount,
            display: b.kind === "base" ? setLabelFor(b.key, headcount) : b.display,
            overridden: true,
          });
        });
      if (hasCustom) {
        anyOverridden = true;
        counterCustom.forEach(function (c) {
          newBreakdown.push({ key: c.key, label: c.label, headcount: +c.headcount || 0, kind: "custom", overridden: true });
        });
      }
      var newTotal = newBreakdown.reduce(function (sum, b) { return sum + (+b.headcount || 0); }, 0);
      base[counterKey] = Object.assign({}, cell, {
        breakdown: newBreakdown, total: newTotal, overridden: anyOverridden,
        removedCount: hasRemoved ? Object.keys(counterRemoved).length : undefined,
      });
    });
    return base;
  }

  async function persistOverrides(eventId, nextOverrides) {
    var previous = planByEvent[eventId];
    setPlanByEvent(function (p) {
      var next = Object.assign({}, p);
      next[eventId] = { overrides: nextOverrides, notes: (p[eventId] && p[eventId].notes) || "" };
      return next;
    });
    try {
      var res = await supabase.from("event_manpower_plan")
        .upsert({ event_id: eventId, overrides: nextOverrides, updated_at: new Date().toISOString() }, { onConflict: "event_id" });
      if (res.error) throw res.error;
    } catch (e) {
      console.error("[useManpowerPlanData] failed to save override", e);
      alert("Could not save that change: " + e.message);
      setPlanByEvent(function (p) {
        var next = Object.assign({}, p);
        if (previous) next[eventId] = previous; else delete next[eventId];
        return next;
      });
    }
  }

  function saveOverride(eventId, counterKey, value) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var nextOverrides = Object.assign({}, existing);
    if (value === "" || value == null) delete nextOverrides[counterKey];
    else nextOverrides[counterKey] = +value;
    // A freshly-typed whole-cell total replaces whatever line-level edits
    // were underneath it -- there's no "the lines summed this way" story
    // left once the user's just typed a number for the counter.
    if (nextOverrides.lines && nextOverrides.lines[counterKey]) {
      nextOverrides.lines = Object.assign({}, nextOverrides.lines);
      delete nextOverrides.lines[counterKey];
      if (Object.keys(nextOverrides.lines).length === 0) delete nextOverrides.lines;
    }
    return persistOverrides(eventId, nextOverrides);
  }

  function saveLineOverride(eventId, counterKey, lineKey, value) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var nextOverrides = Object.assign({}, existing);
    // Editing one line means trusting the formula's bifurcation again, just
    // correcting a single contributor -- drop any earlier whole-cell
    // override for this counter so the breakdown's own sum drives the total.
    delete nextOverrides[counterKey];
    var existingLines = existing.lines || {};
    var counterLines = Object.assign({}, existingLines[counterKey]);
    if (value === "" || value == null) delete counterLines[lineKey];
    else counterLines[lineKey] = +value;
    var nextLines = Object.assign({}, existingLines);
    if (Object.keys(counterLines).length === 0) delete nextLines[counterKey];
    else nextLines[counterKey] = counterLines;
    if (Object.keys(nextLines).length === 0) delete nextOverrides.lines;
    else nextOverrides.lines = nextLines;
    return persistOverrides(eventId, nextOverrides);
  }

  // Hides an auto-computed (base/trigger/count) line entirely -- the
  // formula still runs every render, this just drops that one entry from
  // the breakdown/total before display. Distinct from saveLineOverride's
  // "" case (which reverts to the formula's own answer): removing means
  // "this doesn't apply to this function," not "I don't know the number."
  // Clears any headcount override sitting under the same key first -- it
  // would otherwise linger unused in storage once the line is hidden.
  function removeLine(eventId, counterKey, lineKey) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var nextOverrides = Object.assign({}, existing);
    var existingRemoved = existing.removedLines || {};
    var counterRemoved = Object.assign({}, existingRemoved[counterKey]);
    counterRemoved[lineKey] = true;
    var nextRemoved = Object.assign({}, existingRemoved);
    nextRemoved[counterKey] = counterRemoved;
    nextOverrides.removedLines = nextRemoved;
    if (existing.lines && existing.lines[counterKey] && Object.prototype.hasOwnProperty.call(existing.lines[counterKey], lineKey)) {
      var counterLines = Object.assign({}, existing.lines[counterKey]);
      delete counterLines[lineKey];
      nextOverrides.lines = Object.assign({}, existing.lines);
      if (Object.keys(counterLines).length === 0) delete nextOverrides.lines[counterKey];
      else nextOverrides.lines[counterKey] = counterLines;
      if (Object.keys(nextOverrides.lines).length === 0) delete nextOverrides.lines;
    }
    return persistOverrides(eventId, nextOverrides);
  }

  // Un-hides every line removed from this one counter on this one function
  // -- a single bulk "bring them all back" rather than per-line restore
  // granularity, since once a line's hidden its own Field is gone from the
  // UI (nothing left to click to restore just that one).
  function restoreRemovedLines(eventId, counterKey) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    if (!existing.removedLines || !existing.removedLines[counterKey]) return;
    var nextOverrides = Object.assign({}, existing);
    nextOverrides.removedLines = Object.assign({}, existing.removedLines);
    delete nextOverrides.removedLines[counterKey];
    if (Object.keys(nextOverrides.removedLines).length === 0) delete nextOverrides.removedLines;
    return persistOverrides(eventId, nextOverrides);
  }

  // Upserts a label into the shared, reusable "+ Add" suggestion list for
  // this counter (kitchen_manpower_custom_labels) -- called automatically
  // from addCustomLine below, not a separate user action, so "stays saved
  // for future use" needs no extra step beyond adding the line once.
  // Case-insensitive dedupe against what's already loaded (the table's own
  // unique constraint is exact-string, a belt-and-braces backstop, not the
  // primary guard -- this avoids even issuing a write for "pushkar tea"
  // after "Pushkar Tea" already exists). Best-effort: a failure here never
  // blocks the actual override save in addCustomLine, it just means this
  // one label doesn't show up as a future suggestion.
  async function saveCustomLabel(counterKey, label) {
    var trimmed = (label || "").trim();
    if (!trimmed) return;
    var current = customLabelsByCounter[counterKey] || [];
    if (current.some(function (l) { return l.toLowerCase() === trimmed.toLowerCase(); })) return;
    setCustomLabelsByCounter(function (p) {
      var next = Object.assign({}, p);
      next[counterKey] = current.concat([trimmed]).sort();
      return next;
    });
    try {
      var res = await supabase.from("kitchen_manpower_custom_labels")
        .upsert({ counter_key: counterKey, label: trimmed, updated_at: new Date().toISOString() }, { onConflict: "counter_key,label" });
      if (res.error) throw res.error;
    } catch (e) {
      console.warn("[useManpowerPlanData] failed to save custom-label suggestion (non-fatal)", e);
    }
  }

  // Adds a line the formula never produced (a one-off like "Pushkar Tea")
  // -- its own stable key (not derived from any rule) so it can be
  // individually re-edited or removed afterwards, same as an auto line.
  function addCustomLine(eventId, counterKey, label, headcount) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var existingCustom = existing.customLines || {};
    var counterCustom = (existingCustom[counterKey] || []).slice();
    var key = "custom_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    counterCustom.push({ key: key, label: label, headcount: +headcount || 0 });
    var nextOverrides = Object.assign({}, existing);
    nextOverrides.customLines = Object.assign({}, existingCustom);
    nextOverrides.customLines[counterKey] = counterCustom;
    saveCustomLabel(counterKey, label);
    return persistOverrides(eventId, nextOverrides);
  }

  function updateCustomLineHeadcount(eventId, counterKey, lineKey, value) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var existingCustom = existing.customLines || {};
    var counterCustom = (existingCustom[counterKey] || []).map(function (c) {
      return c.key === lineKey ? Object.assign({}, c, { headcount: +value || 0 }) : c;
    });
    var nextOverrides = Object.assign({}, existing);
    nextOverrides.customLines = Object.assign({}, existingCustom);
    nextOverrides.customLines[counterKey] = counterCustom;
    return persistOverrides(eventId, nextOverrides);
  }

  // A custom line has no formula answer to "revert to" -- removing it
  // deletes it outright, rather than hiding-with-a-restore-affordance like
  // removeLine/restoreRemovedLines does for an auto-computed line.
  function removeCustomLine(eventId, counterKey, lineKey) {
    var existing = (planByEvent[eventId] && planByEvent[eventId].overrides) || {};
    var existingCustom = existing.customLines || {};
    var counterCustom = (existingCustom[counterKey] || []).filter(function (c) { return c.key !== lineKey; });
    var nextOverrides = Object.assign({}, existing);
    nextOverrides.customLines = Object.assign({}, existingCustom);
    if (counterCustom.length === 0) delete nextOverrides.customLines[counterKey];
    else nextOverrides.customLines[counterKey] = counterCustom;
    if (Object.keys(nextOverrides.customLines).length === 0) delete nextOverrides.customLines;
    return persistOverrides(eventId, nextOverrides);
  }

  // Day-level footer rows (Others/Salaried Staff) -- one row per plan_key +
  // counter_key, independent of any single function.
  async function persistAdjustment(counterKey, nextRow) {
    var previous = dayAdjustments[counterKey];
    setDayAdjustments(function (p) {
      var next = Object.assign({}, p);
      next[counterKey] = nextRow;
      return next;
    });
    try {
      var res = await supabase.from("kitchen_manpower_day_adjustments")
        .upsert({ plan_key: planKey, counter_key: counterKey, additions: nextRow.additions || 0, salaried: nextRow.salaried || 0, updated_at: new Date().toISOString() }, { onConflict: "plan_key,counter_key" });
      if (res.error) throw res.error;
    } catch (e) {
      console.error("[useManpowerPlanData] failed to save day adjustment", e);
      alert("Could not save that change: " + e.message);
      setDayAdjustments(function (p) {
        var next = Object.assign({}, p);
        if (previous) next[counterKey] = previous; else delete next[counterKey];
        return next;
      });
    }
  }

  function saveAdjustment(counterKey, field, value) {
    var current = dayAdjustments[counterKey] || { additions: 0, salaried: 0 };
    var nextVal = (value === "" || value == null) ? 0 : +value;
    var nextRow = Object.assign({}, current);
    nextRow[field] = nextVal;
    return persistAdjustment(counterKey, nextRow);
  }

  // Computed once per render and reused by every consumer, so two screens
  // (or a screen and its own header) never disagree.
  var rowsByEvent = {};
  if (!loading && !loadError) {
    (dateEvs || []).forEach(function (ev) { rowsByEvent[ev.id] = rowFor(ev); });
  }
  var dayTotal = Object.keys(rowsByEvent).reduce(function (sum, id) {
    var row = rowsByEvent[id];
    return sum + MANPOWER_COUNTERS.reduce(function (s, c) { return s + ((row[c.key] && row[c.key].total) || 0); }, 0);
  }, 0);

  // Footer rows: per-column total (sum of every function's cell in that
  // column), a last-minute "Others" addition and a "Salaried Staff" count
  // (both manually entered, day-level, not tied to any one function), and
  // the computed "Casual Needed" = Total + Others - Salaried Staff.
  var columnTotals = {};
  MANPOWER_COUNTERS.forEach(function (c) {
    columnTotals[c.key] = Object.keys(rowsByEvent).reduce(function (sum, id) {
      return sum + ((rowsByEvent[id][c.key] && rowsByEvent[id][c.key].total) || 0);
    }, 0);
  });
  var paxTotal = (dateEvs || []).reduce(function (sum, ev) { return sum + (+ev.pax || 0); }, 0);
  function casualNeeded(counterKey) {
    var adj = dayAdjustments[counterKey] || { additions: 0, salaried: 0 };
    var need = columnTotals[counterKey] + (+adj.additions || 0) - (+adj.salaried || 0);
    return need > 0 ? need : 0;
  }
  var totalCasualNeeded = MANPOWER_COUNTERS.reduce(function (sum, c) { return sum + casualNeeded(c.key); }, 0);

  var dateLabel = isRange ? (prettyDate(date) + " – " + prettyDate(rangeEnd)) : prettyDate(date);

  // "+ Add" suggestions = every already-known manpower type for this
  // counter, not just ones someone has previously typed into "+ Add" --
  // the admin-configured dish/section add-on rules (ManpowerRulesConfig.jsx's
  // own "Dish / Section Add-ons" list, e.g. Dimsum/Sushi/Teppanyaki) are
  // just as much a "manpower type we have" as a saved custom label, and
  // were the first thing asked for when this was reported live as missing.
  // Merged here (not persisted together -- triggerRules is its own
  // admin-managed table, customLabelsByCounter its own) so a rule rename in
  // ManpowerRulesConfig.jsx is reflected immediately with no extra sync step.
  var labelSuggestionsByCounter = {};
  triggerRules.forEach(function (r) {
    if (!labelSuggestionsByCounter[r.counter_key]) labelSuggestionsByCounter[r.counter_key] = [];
    if (labelSuggestionsByCounter[r.counter_key].indexOf(r.label) === -1) labelSuggestionsByCounter[r.counter_key].push(r.label);
  });
  Object.keys(customLabelsByCounter).forEach(function (ck) {
    if (!labelSuggestionsByCounter[ck]) labelSuggestionsByCounter[ck] = [];
    customLabelsByCounter[ck].forEach(function (l) {
      if (labelSuggestionsByCounter[ck].indexOf(l) === -1) labelSuggestionsByCounter[ck].push(l);
    });
  });
  Object.keys(labelSuggestionsByCounter).forEach(function (ck) { labelSuggestionsByCounter[ck].sort(); });

  // Every known manpower type across every counter, deduped+sorted, for the
  // "+ Add" modal's suggestion list -- deliberately NOT narrowed to the one
  // counter being added to. A function can genuinely need, say, a Tandoor
  // hand helping out under Chinese on a busy day; the modal lets anyone
  // reuse any known label anywhere, never just the ones already configured
  // against that specific counter (reported live as a hard "can't do that").
  var allLabels = [];
  Object.keys(labelSuggestionsByCounter).forEach(function (ck) {
    labelSuggestionsByCounter[ck].forEach(function (l) {
      if (allLabels.indexOf(l) === -1) allLabels.push(l);
    });
  });
  allLabels.sort();

  return {
    loading: loading,
    loadError: loadError,
    rowsByEvent: rowsByEvent,
    dayTotal: dayTotal,
    columnTotals: columnTotals,
    paxTotal: paxTotal,
    casualNeeded: casualNeeded,
    totalCasualNeeded: totalCasualNeeded,
    dayAdjustments: dayAdjustments,
    customLabelsByCounter: customLabelsByCounter,
    labelSuggestionsByCounter: labelSuggestionsByCounter,
    allLabels: allLabels,
    saveOverride: saveOverride,
    saveLineOverride: saveLineOverride,
    removeLine: removeLine,
    restoreRemovedLines: restoreRemovedLines,
    addCustomLine: addCustomLine,
    updateCustomLineHeadcount: updateCustomLineHeadcount,
    removeCustomLine: removeCustomLine,
    saveAdjustment: saveAdjustment,
    dateLabel: dateLabel,
  };
}

export default useManpowerPlanData;
