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
export function DayDishSheetPrint({ dateEvs, orderedGroups, contributingEvsForDish, date, rangeEnd, isRange, anaGp, onClose, T2, loading }) {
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
  function renderHeader(sectionLabel) {
    return (
      <React.Fragment>
        <div style={{ textAlign: "center", marginBottom: 18 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>Ambria Cuisines</div>
          <div style={{ fontSize: 9, color: "#555", marginTop: 2 }}>{PT("Kitchen Day Sheet")} — {PT("Combined, by section")}</div>
          {sectionLabel && (
            <div style={{ fontSize: 13.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".3px", marginTop: 10 }}>
              {sectionLabel}
            </div>
          )}
        </div>

        <div style={{ border: "2px solid #000", display: "flex" }}>
          <FCell value={dateLabel} label={PT("Date")} />
          <FCell value={(dateEvs || []).length + " " + PT("functions")} label={PT("Scope")} />
          <FCell value={combinedPax.toLocaleString() + " " + PT("pax") + " · " + (loading ? "…" : (totalDishes + " " + PT("dishes")))} label={PT("Combined")} last />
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
      <style>{"@keyframes dds-spin { to { transform: rotate(360deg); } } @media print { body * { visibility: hidden !important; } .dds-print-root, .dds-print-root * { visibility: visible !important; } .dds-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .dds-no-print { display: none !important; } }"}</style>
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
        <button onClick={function () { if (!loading) window.print(); }} disabled={!!loading}
          title={loading ? T2("Still loading this day's dish list") : undefined}
          style={{ padding: "8px 16px", borderRadius: 8, background: loading ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer" }}>
          🖨 {T2("Print")}
        </button>
      </div>

      <div style={{ maxWidth: 880, margin: "0 auto", padding: "30px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        {/* loading and "genuinely nothing to show" render identically except
            for this one line — without it, a slow event_items/bread-section
            fetch (both real network round trips, see KitchenHub.jsx's own
            daySheetLoading comment) looked exactly like "this day truly has
            no SOP-mapped dishes," with no sign anything was still working. */}
        {loading && (
          <React.Fragment>
            {renderHeader()}
            {renderFunctionChips()}
            <div className="dds-no-print" style={{ fontSize: 11, color: "#777", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 12, height: 12, border: "2px solid #ccc", borderTopColor: "#8A70C8", borderRadius: "50%", display: "inline-block", animation: "dds-spin 0.8s linear infinite" }} />
              {PT("Loading this day's dish list…")}
            </div>
          </React.Fragment>
        )}

        {!loading && (orderedGroups || []).length === 0 && (
          <React.Fragment>
            {renderHeader()}
            {renderFunctionChips()}
            <div style={{ fontSize: 11, fontStyle: "italic", color: "#777" }}>{PT("No SOP-mapped dishes on this day's menus yet.")}</div>
          </React.Fragment>
        )}

        {!loading && (function () {
          // Each section is split into one or more PRINTED-PAGE "chunks" of
          // functions, computed here in JS rather than left to the browser's
          // own CSS print fragmentation — the earlier fix (breakInside on
          // each function's own column) stopped a function's dish list from
          // being CUT mid-page, but a section whose functions spilled onto a
          // second physical page that way had no way to know it had done so:
          // nothing on that continuation page said which section it belonged
          // to, since the section heading/renderHeader() only ever rendered
          // once, at the top of the section's one (possibly multi-page) DOM
          // block. Deciding the page breaks ourselves means every physical
          // page — including a continuation one — is its own chunk that
          // repeats the full header AND the section heading, and a
          // function's own dish list still never splits (it's wholly inside
          // exactly one chunk, by construction, not by hoping the browser's
          // CSS Grid fragmentation honors a breakInside hint).
          var FUNCTIONS_PER_PAGE_BUDGET = 34; // approx. dish-lines that comfortably fit below the repeated header + section heading, one function's own name/meta lines counted as 2
          // The grid lays functions out SIDE BY SIDE (gridTemplateColumns
          // below), so a ROW's real height is its TALLEST function, not the
          // sum of every function in it — packing by a running sum of every
          // individual function's cost (an earlier version of this fix did
          // exactly that) paginated far more aggressively than necessary:
          // 3 functions of 20 dishes each, side by side, fit one page fine,
          // but summed as 22+22+22 they looked 2x over a 34-line budget.
          // Grouping into rows of this many columns first, then costing each
          // ROW by its tallest function, matches how the page actually fills.
          //
          // GRID_COLUMNS must be the REAL, EXACT column count, not an
          // estimate — an earlier version of this used CSS auto-fit (letting
          // the browser pick however many 150px+ columns fit the print
          // width) with a guessed column count for the cost math alone. A
          // caught review found that guessing wrong doesn't just mis-size
          // the estimate a little: since a row's cost is its TALLEST entry,
          // not a sum, which entries end up sharing a row with which others
          // changes non-monotonically with the assumed column count, so a
          // wrong guess can just as easily UNDER-count a chunk's real height
          // as over-count it — reopening the exact "function spills onto a
          // page with no heading" bug this chunking exists to prevent. Fixed
          // by pinning the grid to this exact number of columns below
          // (not auto-fit), so the layout can never actually use a different
          // column count than this cost math assumes.
          var GRID_COLUMNS = 3;
          // The function-chips roster (renderFunctionChips()) only ever
          // prints once, on the sheet's very first page — but how much room
          // it actually eats on that page depends on how many functions
          // there are, which a flat constant can't track (6 lines of
          // headroom covers a handful of functions comfortably, but badly
          // underestimates a big combined date range's much taller,
          // many-line chips block, re-risking the exact "spills onto a page
          // with no heading" bug this whole chunking scheme exists to
          // prevent). Rather than trying to model the chips block's own
          // wrapped height precisely (chip width varies with guest name
          // length, so this would just be a different guess), the chips get
          // their OWN page once there are more than a handful of functions,
          // so the first content chunk never has to share its budget with
          // them at all. Below that threshold they comfortably share page 1
          // (the original, pre-chunking design, and still simplest/best for
          // the common single-day case this was originally built for).
          var CHIPS_SHARE_FIRST_PAGE_MAX = 8;
          var chipsShareFirstPage = (dateEvs || []).length <= CHIPS_SHARE_FIRST_PAGE_MAX;
          var FIRST_CHUNK_CHIP_OVERHEAD = chipsShareFirstPage ? 6 : 0;
          function fnEntriesFor(g) {
            return (dateEvs || []).map(function (ev) {
              var fnDishes = g.items.filter(function (dish) {
                return contributingEvsForDish(dish).some(function (e) { return e.id === ev.id; });
              });
              if (fnDishes.length === 0) return null;
              return { ev: ev, fnDishes: fnDishes };
            }).filter(Boolean);
          }
          function rowsOf(entries, cols) {
            var rows = [];
            for (var i = 0; i < entries.length; i += cols) rows.push(entries.slice(i, i + cols));
            return rows;
          }
          function rowCost(row) {
            return row.reduce(function (max, entry) { return Math.max(max, entry.fnDishes.length + 2); }, 0);
          }
          function chunkFnEntries(entries, budgetForFirstChunk) {
            var rows = rowsOf(entries, GRID_COLUMNS);
            var chunks = [];
            var cur = [];
            var curCost = 0;
            rows.forEach(function (row) {
              var cost = rowCost(row);
              var budget = (chunks.length === 0 && budgetForFirstChunk != null) ? budgetForFirstChunk : FUNCTIONS_PER_PAGE_BUDGET;
              // Always keep at least one row per chunk — an unusually tall
              // row alone over budget still can't be split, so starting a
              // brand new (still-empty) chunk for it wouldn't help.
              if (cur.length > 0 && curCost + cost > budget) {
                chunks.push(cur);
                cur = [];
                curCost = 0;
              }
              cur = cur.concat(row);
              curCost += cost;
            });
            if (cur.length > 0) chunks.push(cur);
            return chunks;
          }

          // The chips roster is now its own standalone block, not inlined
          // into the first chunk — its breakAfter alone decides whether the
          // first content chunk shares its page (chipsShareFirstPage) or
          // starts fresh right after it (CSS fragmentation combines a
          // breakAfter on one element with a breakBefore on the next by
          // honoring whichever one actually forces a break, so this doesn't
          // need the content chunk's own breakBefore to also know about it).
          var chipsBlock = (dateEvs || []).length > 0 ? (
            <div key="chips-page" style={{ marginBottom: 20, breakAfter: chipsShareFirstPage ? "auto" : "page" }}>
              {renderHeader()}
              {renderFunctionChips()}
            </div>
          ) : null;

          return (
            <React.Fragment>
              {chipsBlock}
              {(orderedGroups || []).map(function (g, gi) {
                var budgetForFirstChunk = gi === 0 ? (FUNCTIONS_PER_PAGE_BUDGET - FIRST_CHUNK_CHIP_OVERHEAD) : null;
                var chunks = chunkFnEntries(fnEntriesFor(g), budgetForFirstChunk);
                return chunks.map(function (chunk, ci) {
                  // Always just gi===0 && ci===0 — every group is guaranteed
                  // at least one chunk (every group in orderedGroups has at
                  // least one dish, which has at least one contributing
                  // function), so the very first chunk in the whole document
                  // is always orderedGroups[0]'s own first chunk.
                  var isVeryFirstChunk = gi === 0 && ci === 0;
                  return (
                <div key={g.cat.id + '-' + ci} style={{ marginBottom: 20, breakBefore: isVeryFirstChunk ? "auto" : "page" }}>
                  {renderHeader(g.cat.icon + " " + PT(g.cat.name) + (ci > 0 ? " (" + PT("contd.") + ")" : ""))}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(" + GRID_COLUMNS + ", 1fr)", gap: "14px 20px", marginTop: 14 }}>
                    {chunk.map(function (entry) {
                      var ev = entry.ev, fnDishes = entry.fnDishes;
                      var vc = anaGp(ev.venue);
                      var session = sessionLabelFor(ev);
                      var pkg = pkgNameFor(ev);
                      var time = timeLabelFor(ev);
                      var meta = [session ? PT(session) : null, time || null, pkg || null].filter(Boolean).join(' · ');
                      return (
                        // Kept as a backstop even though chunking already
                        // guarantees each function's dish list is whole
                        // within its own chunk — the budget above is an
                        // estimate (dish COUNT, not actual wrapped height),
                        // so this still protects an unusually long-named
                        // function's list from a browser-chosen break if the
                        // estimate ever runs a little over.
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
                });
              })}
            </React.Fragment>
          );
        })()}
      </div>
    </div>,
    document.body
  );
}
