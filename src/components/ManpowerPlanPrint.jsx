// Ambria FnB — Kitchen Manpower Plan (printable)
// Digitizes the ops team's hand-written daily counter-staffing sheet: for
// every function booked on a given date (or date range) across every
// outlet, computes how many kitchen staff each live counter (Tandoor,
// Snacks, Indian Curry, Chinese, Conti, Indian Sweet, Chaat, Other/Fruit)
// needs, from that function's REAL selected menu + two admin-editable rule
// tables (see src/lib/manpowerPlan.js for the pure engine, and the
// session's plan file for the full worked-out rule derivation). A computed
// cell is a default, not a lock — any cell can be manually overridden
// per-function (the paper sheet gets hand-corrected too), persisted to
// event_manpower_plan and synced live across devices.
//
// Deliberately self-contained (unlike DayDishSheetPrint.jsx, which receives
// already-computed grouping data from KitchenHub.jsx's own Planning-tab
// state): none of the data this needs (per-event selected dishes, the rule
// tables, manual overrides) is already loaded anywhere else in Kitchen Hub,
// so there is no existing computation to reuse/thread through as props.
import React from "react";
import { createPortal } from "react-dom";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { buildDishSectionsMap, sectionIdsFor } from "../lib/dishSections.js";
import { computeManpowerRow, setLabelFor, MANPOWER_COUNTERS } from "../lib/manpowerPlan.js";
import { resolvePkgName } from "../lib/eventItems.js";
import { isIOSPrintBlocked } from "../utils/helpers.js";
import { exportPrintNodesToPdf } from "../utils/pdfExport.js";

function pkgNameFor(ev) {
  var raw = ev.menu_package || ev.menuPackage || "";
  return resolvePkgName(raw) || raw;
}

// The specific lawn/hall within the venue property (e.g. "EMERALD LAWN +
// GLASS HOUSE" at "Manaktala Farm") -- only carried on events.lms_raw.address1,
// with events.odc_location as the ODC-contract equivalent (see
// FunctionPlanPrintView.jsx's own subVenue/addressValue split).
function subVenueFor(ev) {
  var raw = ev.lms_raw || {};
  function clean(v) { return (v && String(v).trim()) || ""; }
  return clean(raw.address1) || clean(ev.odc_location);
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
// shares the same `editing` single-input-at-a-time state as every per-
// function cell/line edit above, just keyed by this instead of a real event id.
var DAY_ADJ_ID = "__day_adjustments__";

export function ManpowerPlanPrint({ dateEvs, date, rangeEnd, isRange, onClose, T2 }) {
  var PT = T2 || function (s) { return s; };
  var [loading, setLoading] = React.useState(true);
  var [dishNamesByEvent, setDishNamesByEvent] = React.useState({});
  var [sectionNameById, setSectionNameById] = React.useState({});
  var [dishSectionsMap, setDishSectionsMap] = React.useState({});
  var [baseRules, setBaseRules] = React.useState({});
  var [triggerRules, setTriggerRules] = React.useState([]);
  var [planByEvent, setPlanByEvent] = React.useState({}); // { [event_id]: { overrides, notes } }
  var [dayAdjustments, setDayAdjustments] = React.useState({}); // { [counterKey]: { additions, salaried } } -- day-level footer rows, keyed by planKey, not by event
  var [editing, setEditing] = React.useState(null); // { eventId, counterKey, lineKey, value, startValue } -- lineKey null means "editing the cell's whole total", not a specific breakdown entry. Always a plain headcount, no unit conversion. eventId === DAY_ADJ_ID means a footer-row edit (lineKey is "additions" or "salaried").
  var [loadError, setLoadError] = React.useState(null);
  var cancelEditRef = React.useRef(false);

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
      // The day-adjustments footer rows are a secondary add-on to the main
      // report (Total/Others/Salaried/Casual Needed) -- a missing migration
      // or a transient failure here degrades to "no adjustments yet" instead
      // of blocking the whole per-function report with a loadError banner.
      if (res[6] && res[6].error) console.warn("[ManpowerPlanPrint] failed to load day adjustments (migration not applied yet?)", res[6].error);
      var adjRows = (res[6] && res[6].data) || [];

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
      setLoading(false);
    }).catch(function (e) {
      console.error("[ManpowerPlanPrint] failed to load", e);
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
  // recently wins and clears the other for that counter.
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
    Object.keys(base).forEach(function (counterKey) {
      var cell = base[counterKey];
      var wholeOverride = overrides[counterKey];
      var counterLines = lineOverrides[counterKey];
      if (wholeOverride != null) {
        // Keep the auto-computed breakdown visible even once the total is
        // manually overridden -- a manual edit means "the formula's answer
        // is wrong," not "forget how it was computed."
        base[counterKey] = Object.assign({}, cell, { total: +wholeOverride, overridden: true });
      } else if (counterLines && Object.keys(counterLines).length > 0) {
        var anyOverridden = false;
        var newBreakdown = cell.breakdown.map(function (b) {
          if (b.key == null || !Object.prototype.hasOwnProperty.call(counterLines, b.key)) return b;
          anyOverridden = true;
          var headcount = +counterLines[b.key];
          return Object.assign({}, b, {
            headcount: headcount,
            display: b.kind === "base" ? setLabelFor(b.key, headcount) : b.display,
            overridden: true,
          });
        });
        var newTotal = newBreakdown.reduce(function (sum, b) { return sum + (+b.headcount || 0); }, 0);
        base[counterKey] = Object.assign({}, cell, { breakdown: newBreakdown, total: newTotal, overridden: anyOverridden });
      }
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
      console.error("[ManpowerPlanPrint] failed to save override", e);
      alert(PT("Could not save that change: ") + e.message);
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
      console.error("[ManpowerPlanPrint] failed to save day adjustment", e);
      alert(PT("Could not save that change: ") + e.message);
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

  function prettyDate(d) {
    try {
      var dp = String(d).split("-");
      var dObj = new Date(+dp[0], (+dp[1]) - 1, +dp[2]);
      return dObj.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", weekday: "long" });
    } catch (e) { return d; }
  }
  var dateLabel = isRange ? (prettyDate(date) + " – " + prettyDate(rangeEnd)) : prettyDate(date);

  function breakdownText(b) {
    if (b.display) return b.display;
    if (b.kind === "base" || b.kind === "override" || b.kind === "count") return b.label;
    return b.label + " +" + b.headcount;
  }
  function cellTitle(breakdown) {
    return (breakdown || []).map(breakdownText).join("\n");
  }

  // A footer-row editable cell (Others/Salaried Staff) -- same click-to-edit
  // pattern as a per-function cell's whole total, just keyed by DAY_ADJ_ID
  // instead of a real event id.
  function adjCell(counterKey, field) {
    var val = (dayAdjustments[counterKey] && dayAdjustments[counterKey][field]) || 0;
    var isEditingThis = editing && editing.eventId === DAY_ADJ_ID && editing.counterKey === counterKey && editing.lineKey === field;
    return (
      <td key={counterKey}
        onClick={function () { if (!editing) { cancelEditRef.current = false; setEditing({ eventId: DAY_ADJ_ID, counterKey: counterKey, lineKey: field, value: String(val), startValue: String(val) }); } }}
        style={{ border: "1px solid #000", padding: "6px 8px", textAlign: "center", cursor: "pointer" }}>
        {isEditingThis ? (
          <input autoFocus type="number" value={editing.value}
            onChange={function (e) { setEditing(Object.assign({}, editing, { value: e.target.value })); }}
            onBlur={function () {
              if (!cancelEditRef.current && editing.value !== editing.startValue) saveAdjustment(counterKey, field, editing.value);
              setEditing(null);
            }}
            onKeyDown={function (e) {
              if (e.key === "Enter") e.target.blur();
              if (e.key === "Escape") { cancelEditRef.current = true; e.target.blur(); }
            }}
            className="mpp-no-print"
            style={{ width: 40, fontSize: 11, padding: "1px 3px", textAlign: "center" }} />
        ) : (
          <span>{val}</span>
        )}
      </td>
    );
  }

  // iOS running the app as an installed Home Screen app can't use
  // window.print() at all — falls back to generating a PDF client-side and
  // handing it to the user instead (see isIOSPrintBlocked's own comment).
  var [pdfBusy, setPdfBusy] = React.useState(false);
  function handlePrintClick() {
    if (loading || loadError) return;
    if (!isIOSPrintBlocked()) { window.print(); return; }
    var node = document.querySelector('.mpp-print-root .mpp-pdf-content');
    if (!node) return;
    setPdfBusy(true);
    exportPrintNodesToPdf([node], { filename: 'manpower-plan-' + date + '.pdf', orientation: 'landscape' })
      .catch(function () { alert(PT("Couldn't generate the PDF. Please try again.")); })
      .then(function () { setPdfBusy(false); });
  }

  // Computed once per render and reused by both the header's day-total and
  // the table body, so the two never disagree.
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

  return createPortal(
    <div className="mpp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@page { size: A4 landscape; margin: 10mm; } @media print { body * { visibility: hidden !important; } .mpp-print-root, .mpp-print-root * { visibility: visible !important; } .mpp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .mpp-no-print { display: none !important; } table.mpp-table { page-break-inside: auto; } table.mpp-table thead { display: table-header-group; } table.mpp-table tr { page-break-inside: avoid; } }"}</style>
      <div className="mpp-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: "#FAF9F4", borderBottom: "1px solid #E8E3D6", padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        <div style={{ marginRight: "auto", fontSize: 12, color: "#374867", fontWeight: 600 }}>{PT("Manpower Plan")} — {dateLabel}</div>
        <button onClick={onClose}
          style={{ padding: "8px 16px", borderRadius: 8, background: "#FFFFFF", border: "1px solid #E8E3D6", color: "#374867", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
          {PT("Close")}
        </button>
        <button onClick={handlePrintClick} disabled={!!loading || !!loadError || !!pdfBusy}
          style={{ padding: "8px 16px", borderRadius: 8, background: (loading || loadError || pdfBusy) ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: (loading || loadError || pdfBusy) ? "not-allowed" : "pointer" }}>
          {pdfBusy ? PT("Generating PDF…") : "🖨 " + PT("Print")}
        </button>
      </div>

      <div className="mpp-pdf-content" style={{ padding: "22px 20px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>{PT("Kitchen Manpower Plan")}</div>
            <div style={{ fontSize: 11, color: "#555" }}>{dateLabel} · {(dateEvs || []).length} {PT("function(s)")}</div>
          </div>
          {!loading && !loadError && (dateEvs || []).length > 0 && (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 9.5, color: "#777", textTransform: "uppercase", letterSpacing: ".3px" }}>{PT("Total manpower (day)")}</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{dayTotal}</div>
            </div>
          )}
        </div>

        {loading && <div style={{ fontSize: 11, color: "#777", fontStyle: "italic" }}>{PT("Loading…")}</div>}

        {!loading && loadError && (
          <div className="mpp-no-print" style={{ fontSize: 11.5, color: "#8A1F1F", background: "#FDECEC", border: "1px solid #F3C2C2", borderRadius: 8, padding: "10px 14px" }}>
            {PT("Could not load the manpower plan data: ")}{loadError}
          </div>
        )}

        {!loading && !loadError && (dateEvs || []).length === 0 && (
          <div style={{ fontSize: 11, fontStyle: "italic", color: "#777" }}>{PT("No functions on this day.")}</div>
        )}

        {!loading && !loadError && (dateEvs || []).length > 0 && (
          <table className="mpp-table" style={{ borderCollapse: "collapse", width: "100%", fontSize: 10.5 }}>
            <thead>
              <tr>
                {["Outlet"].concat(MANPOWER_COUNTERS.map(function (c) { return c.label; })).concat(["Pax", "Menu Package"]).map(function (h, i) {
                  return <th key={i} style={{ border: "1px solid #000", padding: "6px 8px", background: "#F0EEE7", textAlign: "left", fontSize: 9.5, textTransform: "uppercase", letterSpacing: ".3px" }}>{PT(h)}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {(dateEvs || []).map(function (ev) {
                var row = rowsByEvent[ev.id] || { };
                var subVenue = subVenueFor(ev);
                return (
                  <tr key={ev.id}>
                    <td style={{ border: "1px solid #000", padding: "6px 8px", fontWeight: 700, verticalAlign: "top" }}>
                      {ev.venue || ""}
                      {subVenue && <div style={{ fontSize: 8.5, fontWeight: 400, color: "#555", marginTop: 2 }}>{subVenue}</div>}
                    </td>
                    {MANPOWER_COUNTERS.map(function (c) {
                      var cell = row[c.key] || { total: 0, breakdown: [] };
                      var isEditing = editing && editing.eventId === ev.id && editing.counterKey === c.key && editing.lineKey == null;
                      return (
                        <td key={c.key} title={cellTitle(cell.breakdown)}
                          onClick={function () { if (!editing) { cancelEditRef.current = false; setEditing({ eventId: ev.id, counterKey: c.key, lineKey: null, value: String(cell.total), startValue: String(cell.total) }); } }}
                          style={{ border: "1px solid #000", padding: "6px 26px 6px 8px", verticalAlign: "top", cursor: "pointer", background: cell.overridden ? "#FFF6D9" : "transparent", position: "relative" }}>
                          {/* The total is a reference number once the breakdown is the primary,
                              bigger-font content of the cell -- pinned to the corner instead of
                              leading the cell. Still clickable/editable, still printed. */}
                          <span style={{ position: "absolute", top: 4, right: 6, fontSize: 9.5, fontWeight: 700, color: cell.overridden ? "#A07A00" : "#888" }}>
                            {isEditing ? (
                              <input autoFocus type="number" value={editing.value}
                                onChange={function (e) { setEditing(Object.assign({}, editing, { value: e.target.value })); }}
                                onBlur={function () {
                                  if (!cancelEditRef.current && editing.value !== editing.startValue) saveOverride(ev.id, c.key, editing.value);
                                  setEditing(null);
                                }}
                                onKeyDown={function (e) {
                                  if (e.key === "Enter") e.target.blur();
                                  if (e.key === "Escape") { cancelEditRef.current = true; e.target.blur(); }
                                }}
                                className="mpp-no-print"
                                style={{ width: 34, fontSize: 10, padding: "1px 3px" }} />
                            ) : (
                              <span>{cell.total}{cell.overridden && <span className="mpp-no-print">*</span>}</span>
                            )}
                          </span>
                          {cell.breakdown && cell.breakdown.length > 0 && (
                            <div style={{ fontSize: 11.5, color: "#222", lineHeight: 1.5 }}>
                              {cell.breakdown.map(function (b, bi) {
                                var isLineEditing = editing && editing.eventId === ev.id && editing.counterKey === c.key && editing.lineKey === b.key;
                                return (
                                  <span key={b.key != null ? b.key : bi}>
                                    {bi > 0 && ", "}
                                    {isLineEditing ? (
                                      <input autoFocus type="number" value={editing.value}
                                        onClick={function (e) { e.stopPropagation(); }}
                                        onChange={function (e) { setEditing(Object.assign({}, editing, { value: e.target.value })); }}
                                        onBlur={function () {
                                          if (!cancelEditRef.current && editing.value !== editing.startValue) saveLineOverride(ev.id, c.key, b.key, editing.value);
                                          setEditing(null);
                                        }}
                                        onKeyDown={function (e) {
                                          if (e.key === "Enter") e.target.blur();
                                          if (e.key === "Escape") { cancelEditRef.current = true; e.target.blur(); }
                                        }}
                                        className="mpp-no-print"
                                        style={{ width: 36, fontSize: 11, padding: "1px 3px" }} />
                                    ) : (
                                      <span
                                        onClick={b.key == null ? undefined : function (e) {
                                          e.stopPropagation();
                                          cancelEditRef.current = false;
                                          setEditing({ eventId: ev.id, counterKey: c.key, lineKey: b.key, value: String(b.headcount), startValue: String(b.headcount) });
                                        }}
                                        style={b.key == null ? undefined : {
                                          cursor: "pointer",
                                          textDecoration: b.overridden ? "underline" : "none",
                                          fontWeight: b.overridden ? 700 : 400,
                                          color: b.overridden ? "#A07A00" : "inherit",
                                        }}>
                                        {breakdownText(b)}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          {c.key === "other" && cell.variety && cell.variety.length > 0 && (
                            <div style={{ fontSize: 10, color: "#555", marginTop: 4, fontStyle: "italic" }}>{cell.variety.join(", ")}</div>
                          )}
                        </td>
                      );
                    })}
                    <td style={{ border: "1px solid #000", padding: "6px 8px", verticalAlign: "top" }}>{ev.pax || ""}</td>
                    <td style={{ border: "1px solid #000", padding: "6px 8px", verticalAlign: "top" }}>{pkgNameFor(ev)}</td>
                  </tr>
                );
              })}
              <tr style={{ background: "#F0EEE7" }}>
                <td style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 8px", fontWeight: 700 }}>{PT("Total")}</td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 8px", fontWeight: 700, textAlign: "center" }}>{columnTotals[c.key]}</td>;
                })}
                <td style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 8px", fontWeight: 700, textAlign: "center" }}>{paxTotal}</td>
                <td style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 8px" }}></td>
              </tr>
              <tr>
                <td style={{ border: "1px solid #000", padding: "6px 8px", fontStyle: "italic", color: "#555" }}>{PT("Others (last-minute)")}</td>
                {MANPOWER_COUNTERS.map(function (c) { return adjCell(c.key, "additions"); })}
                <td colSpan={2} style={{ border: "1px solid #000" }}></td>
              </tr>
              <tr>
                <td style={{ border: "1px solid #000", padding: "6px 8px" }}>{PT("Salaried Staff")}</td>
                {MANPOWER_COUNTERS.map(function (c) { return adjCell(c.key, "salaried"); })}
                <td colSpan={2} style={{ border: "1px solid #000" }}></td>
              </tr>
              <tr style={{ background: "#FFF6D9" }}>
                <td style={{ border: "1px solid #000", padding: "6px 8px", fontWeight: 700 }}>
                  {PT("Casual Needed")} <span style={{ fontWeight: 700 }}>({totalCasualNeeded})</span>
                </td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid #000", padding: "6px 8px", fontWeight: 700, textAlign: "center" }}>{casualNeeded(c.key)}</td>;
                })}
                <td colSpan={2} style={{ border: "1px solid #000" }}></td>
              </tr>
            </tbody>
          </table>
        )}
        <div className="mpp-no-print" style={{ fontSize: 10, color: "#999", marginTop: 10, fontStyle: "italic" }}>
          {PT("Click a total to override the whole cell, or click a line underneath it to override just that contributor. Hover a number to see how it was computed. Click Others or Salaried Staff in the footer to edit — Casual Needed = Total + Others − Salaried Staff.")}
        </div>
      </div>
    </div>,
    document.body
  );
}
