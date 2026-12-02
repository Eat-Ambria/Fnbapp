// Ambria FnB — Kitchen Day Sheet (printable)
// Every function booked on a given date (or date range), combined and
// grouped by SOP section (Kitchen Hub's own recipe categories — RECIPE_DB.cats
// / recipe_categories, NOT the Sales Catalogue sections the Function Plan
// print uses), with each section further broken down per function so a
// chef can see, at a glance, which function actually needs which dish from
// a station everyone shares. Built from KitchenHub.jsx's Planning tab's own
// `dishStatus`/`isDishNoSopMarked`/`resolveDishStore` resolution so a dish's
// section here always matches the one its own Planning tile already shows —
// deliberately NOT re-deriving a second, possibly-drifting classification.
// Place in: src/components/DayDishSheetPrint.jsx
import React from "react";
import { createPortal } from "react-dom";
import { T } from "../data/translations.js";
import { dishLabel } from "../data/recipeData.js";

function FCell({ value, label, last }) {
  return (
    <div style={{ flex: 1, minWidth: 0, padding: "6px 12px 5px", borderRight: last ? "none" : "1px solid #000" }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, wordBreak: "break-word" }}>{value || ' '}</div>
      <div style={{ fontSize: 7.5, fontWeight: 700, letterSpacing: ".4px", color: "#555", marginTop: 1, textTransform: "uppercase" }}>{label}</div>
    </div>
  );
}

// dateEvs: every event (function) on the selected date/range — already
// resolved by the caller independent of whichever single-function/combined
// view the rest of the Planning tab happens to be showing.
// orderedGroups: [{ cat: {id, name, icon}, items: [dishName, ...] }], same
// RECIPE_DB.cats ordering and dish→category resolution the on-screen
// Planning tiles use, just computed for the whole day rather than one view.
// contributingEvsForDish(dishName): the subset of dateEvs whose own menu
// actually includes that dish.
export function DayDishSheetPrint({ dateEvs, orderedGroups, contributingEvsForDish, date, rangeEnd, isRange, anaGp, onClose, T2 }) {
  // Printed-page language is a separate, explicit choice from the app's own
  // lang toggle (T2/the kitchen floor reads Hindi dish names regardless of
  // whichever language the office tablet that opened this print happens to
  // be set to) — defaults to English, chef picks Hindi per print.
  var [printLang, setPrintLang] = React.useState("en");
  var PT = function (s) { return T(s, printLang); };
  // Session (Lunch/Dinner/Sundowner/...) comes off the raw LMS import, same
  // fiscd_session/chcd_session fields + fallback order FunctionPlanPrintView.jsx
  // already reads for its own SESSION cell — a venue contract names it
  // fiscd_session, a catering contract chcd_session, never both on one row.
  function sessionLabelFor(ev) {
    var lmsRaw = (ev && ev.lms_raw) || null;
    return (lmsRaw && (lmsRaw.fiscd_session || lmsRaw.chcd_session)) || '';
  }
  // Same camelCase/snake_case defensive fallback KitchenHub.jsx's own
  // Analytics tab already uses for this field.
  function pkgNameFor(ev) {
    return (ev && (ev.menuPackage || ev.menu_package)) || '';
  }
  // Function start time — events.time is free-text, typed as "7:30 PM"
  // (Dashboard's own event-time field) or synced raw from LMS, NOT a 24-hour
  // "HH:MM:SS" string — slicing it to 5 chars silently dropped the AM/PM
  // half and left a dinner function looking like a morning one. Shown as-is,
  // same as every other screen in this app that displays ev.time.
  function timeLabelFor(ev) {
    return String((ev && ev.time) || '').trim();
  }
  function prettyDate(d) {
    try {
      var dp = String(d).split('-');
      var dObj = new Date(+dp[0], (+dp[1]) - 1, +dp[2]);
      return dObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', weekday: 'long' });
    } catch (e) { return d; }
  }
  var dateLabel = isRange ? (prettyDate(date) + ' – ' + prettyDate(rangeEnd)) : prettyDate(date);
  var combinedPax = (dateEvs || []).reduce(function (s, e) { return s + (Number(e.pax) || 0); }, 0);
  var totalDishes = (orderedGroups || []).reduce(function (s, g) { return s + g.items.length; }, 0);

  // Repeated at the top of EVERY printed page (each SOP section is its own
  // page via breakBefore below) — a chef who flips straight to one section's
  // page, without page 1 in hand, still sees the date/scope at a glance.
  // The function-by-function chips list is NOT part of this — each page's
  // own per-function breakdown already names every contributing function
  // (venue/guest/pax/session/menu), so repeating the day-wide chips list too
  // would just be the same info twice on every page. See renderFunctionChips.
  function renderHeader() {
    return (
      <React.Fragment>
        <div style={{ textAlign: "center", marginBottom: 18 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>Ambria Cuisines</div>
          <div style={{ fontSize: 9, color: "#555", marginTop: 2 }}>{PT("Kitchen Day Sheet")} — {PT("Combined, by section")}</div>
        </div>

        <div style={{ border: "2px solid #000", display: "flex" }}>
          <FCell value={dateLabel} label={PT("Date")} />
          <FCell value={(dateEvs || []).length + " " + PT("functions")} label={PT("Scope")} />
          <FCell value={combinedPax.toLocaleString() + " " + PT("pax") + " · " + totalDishes + " " + PT("dishes")} label={PT("Combined")} last />
        </div>
      </React.Fragment>
    );
  }

  // Shown ONCE, only on the sheet's first page, as a day-at-a-glance roster
  // — not repeated per page (see renderHeader's own comment above).
  function renderFunctionChips() {
    return (
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "16px 0" }}>
        {(dateEvs || []).map(function (ev) {
          var vc = anaGp(ev.venue);
          var session = sessionLabelFor(ev);
          var pkg = pkgNameFor(ev);
          var time = timeLabelFor(ev);
          var meta = [session ? PT(session) : null, time || null, pkg || null].filter(Boolean).join(' · ');
          return (
            <span key={ev.id} style={{ display: "inline-flex", flexDirection: "column", gap: 2, border: "1px solid #bbb", borderRadius: 7, padding: "5px 10px", fontSize: 10 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: vc.c, flexShrink: 0 }} />
                {vc.code} — {ev.guest || PT("Function")} ({ev.pax || 0})
              </span>
              {meta && <span style={{ fontSize: 8.5, color: "#777", paddingLeft: 14 }}>{meta}</span>}
            </span>
          );
        })}
      </div>
    );
  }

  // Same portal-to-body + visibility-swap print technique as
  // FunctionPlanPrintView.jsx (see that file's own header comment for the
  // full "why" — in short: a position:fixed overlay deep in the app tree
  // doesn't paginate correctly for print without this).
  return createPortal(
    <div className="dds-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@media print { body * { visibility: hidden !important; } .dds-print-root, .dds-print-root * { visibility: visible !important; } .dds-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .dds-no-print { display: none !important; } }"}</style>
      <div className="dds-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: "#FAF9F4", borderBottom: "1px solid #E8E3D6", padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        <div style={{ display: "flex", border: "1px solid #E8E3D6", borderRadius: 8, overflow: "hidden", marginRight: "auto" }}>
          <button onClick={function () { setPrintLang("en"); }}
            style={{ padding: "7px 14px", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, background: printLang === "en" ? "#8A70C8" : "#FFFFFF", color: printLang === "en" ? "#fff" : "#374867" }}>
            English
          </button>
          <button onClick={function () { setPrintLang("hi"); }}
            style={{ padding: "7px 14px", border: "none", borderLeft: "1px solid #E8E3D6", cursor: "pointer", fontSize: 11, fontWeight: 700, background: printLang === "hi" ? "#8A70C8" : "#FFFFFF", color: printLang === "hi" ? "#fff" : "#374867" }}>
            हिंदी
          </button>
        </div>
        <button onClick={onClose}
          style={{ padding: "8px 16px", borderRadius: 8, background: "#FFFFFF", border: "1px solid #E8E3D6", color: "#374867", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
          {T2("Close")}
        </button>
        <button onClick={function () { window.print(); }}
          style={{ padding: "8px 16px", borderRadius: 8, background: "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
          🖨 {T2("Print")}
        </button>
      </div>

      <div style={{ maxWidth: 880, margin: "0 auto", padding: "30px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        {(orderedGroups || []).length === 0 && (
          <React.Fragment>
            {renderHeader()}
            {renderFunctionChips()}
            <div style={{ fontSize: 11, fontStyle: "italic", color: "#777" }}>{PT("No SOP-mapped dishes on this day's menus yet.")}</div>
          </React.Fragment>
        )}

        {(orderedGroups || []).map(function (g, gi) {
          return (
            // No breakInside:"avoid" here — see the per-function column div
            // below for why it belongs there instead of on this whole-
            // section wrapper, which can legitimately be taller than one
            // page when a section has many functions.
            <div key={g.cat.id} style={{ marginBottom: 20, breakBefore: gi === 0 ? "auto" : "page" }}>
              {renderHeader()}
              {gi === 0 && renderFunctionChips()}
              <div style={{ fontSize: 13.5, fontWeight: 700, margin: "0 0 10px", paddingBottom: 4, borderBottom: "2px solid #000", textTransform: "uppercase", letterSpacing: ".3px" }}>
                {g.cat.icon} {PT(g.cat.name)}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "14px 20px" }}>
                {(dateEvs || []).map(function (ev) {
                  var fnDishes = g.items.filter(function (dish) {
                    return contributingEvsForDish(dish).some(function (e) { return e.id === ev.id; });
                  });
                  if (fnDishes.length === 0) return null;
                  var vc = anaGp(ev.venue);
                  var session = sessionLabelFor(ev);
                  var pkg = pkgNameFor(ev);
                  var time = timeLabelFor(ev);
                  var meta = [session ? PT(session) : null, time || null, pkg || null].filter(Boolean).join(' · ');
                  return (
                    // breakInside:"avoid" HERE, not on the whole section
                    // wrapper above — one function's own dish list for this
                    // section is, in practice, almost always short enough to
                    // fit a page (an unusually large function with a long,
                    // mostly-wrapping dish list in one section could still
                    // exceed it — no hard ceiling is enforced), so this hint
                    // can almost always actually be honored; the section
                    // wrapper's own content (every function's column side by
                    // side) can legitimately run taller than one page when
                    // there are many functions, and forcing "avoid" on a
                    // block that can't fit just makes the browser's grid
                    // print-pagination pick an arbitrary, often mid-list,
                    // break point instead (the reported bug — a function's
                    // dish list cut off mid-page and continued, out of
                    // alignment, on the next one).
                    <div key={ev.id} style={{ minWidth: 0, breakInside: "avoid" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, marginBottom: meta ? 1 : 5 }}>
                        <span style={{ width: 7, height: 7, borderRadius: 2, background: vc.c, flexShrink: 0 }} />
                        {vc.code} — {ev.guest || PT("Function")}
                        <span style={{ fontWeight: 400, color: "#777", marginLeft: "auto" }}>{ev.pax || 0} {PT("pax")}</span>
                      </div>
                      {meta && <div style={{ fontSize: 8.5, color: "#777", marginBottom: 5, paddingLeft: 13 }}>{meta}</div>}
                      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                        {fnDishes.map(function (dish) {
                          return (
                            <li key={dish} style={{ fontSize: 11, padding: "3px 0 3px 13px", position: "relative", borderBottom: "1px dotted #ddd" }}>
                              <span style={{ position: "absolute", left: 0, color: "#999" }}>—</span>{dishLabel(dish, printLang)}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>,
    document.body
  );
}
