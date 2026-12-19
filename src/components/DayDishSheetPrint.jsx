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
import { dishLabel, resolveDishDiet } from "../data/recipeData.js";
import { isIOSPrintBlocked } from "../utils/helpers.js";
import { exportPrintNodesToPdf } from "../utils/pdfExport.js";
import { formatSectionTiming, resolveTimingField } from "../lib/sectionTimingMap.js";
import { MANPOWER_COUNTERS, effectiveCellFor, countersBorrowingFrom } from "../lib/manpowerPlan.js";
import { useManpowerPlanData, breakdownText } from "../utils/useManpowerPlanData.js";
import { ManpowerSummaryTable } from "./ManpowerSummaryTable.jsx";

// Veg first, then egg, then unclassified, then non-veg — same convention
// FunctionPlanPrintView.jsx's own dietRank already uses. resolveDishDiet
// never guesses from the name, so an unclassified dish sits in its own
// bucket rather than being silently called veg or non-veg.
function dietRank(name) {
  var v = resolveDishDiet(name);
  return v === 'veg' ? 0 : v === 'egg' ? 1 : v === 'nonveg' ? 3 : 2;
}

// hi: this print run is in Hindi — Devanagari glyphs sit visibly smaller
// than Latin ones at the same px, so Hindi prints get their own, larger
// font sizes here (see HEADER_PX's own comment for the matching budget).
function FCell({ value, label, last, wide, hi }) {
  return (
    <div style={{ flex: wide ? 1.8 : 1, minWidth: 0, padding: "6px 12px 5px", borderRight: last ? "none" : "1px solid #000" }}>
      <div style={{ fontSize: hi ? 18 : 16, fontWeight: 700, wordBreak: "break-word" }}>{value || ' '}</div>
      <div style={{ fontSize: hi ? 12.5 : 10.5, fontWeight: 700, letterSpacing: ".4px", color: "#555", marginTop: 1, textTransform: "uppercase" }}>{label}</div>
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
// dishGroupInfoFor(eventId, dishName) -> [{key, order, subOrder, label}, ...]:
// where a dish sorts/groups within one function's own dish list — an ARRAY,
// since a dish with 2+ real event_item_placements rows for this function
// (Menu Builder's own multi-pill placement) prints under every one of them,
// not just one. Each entry resolves to PACKAGE SECTION (that function's own
// package, in its own defined order) when the placement lands on a
// package-native section, falling back to the dish's own CATALOGUE section
// otherwise; key is null when neither resolves (grouped under "Other"). key
// is a stable section IDENTITY ('pkg:'+order or 'cat:'+sectionId), not the
// display label — two sections can share a name (a package reusing a
// catalogue section's own name, or a repeated subsection name) and must
// still group separately. See KitchenHub.jsx's dayDishGroupInfoFor.
// sectionTimingMap: Map normalized section label -> a timing_field id (see
// src/lib/sectionTimingMap.js), from the admin-editable section_timing_map
// table — null until fetched, an (possibly empty) Map once loaded.
// timingByEvent: {event_id: event_function_plans row}, for looking up the
// actual time value a mapped field points at for one function.
// sectionParentByChildName: {normalized child catalogue-section name: parent
// section's own (unnormalized) name} — lets a subsection with no mapping of
// its OWN inherit its parent section's mapped timing (a direct mapping on
// the subsection itself, if any, still wins — see the lookup below).
export function DayDishSheetPrint({ dateEvs, orderedGroups, contributingEvsForDish, dishGroupInfoFor, date, rangeEnd, isRange, anaGp, onClose, T2, loading, sectionTimingMap, timingByEvent, sectionParentByChildName }) {
  // Printed-page language is a separate, explicit choice from the app's own
  // lang toggle (T2/the kitchen floor reads Hindi dish names regardless of
  // whichever language the office tablet that opened this print happens to
  // be set to) — defaults to English, chef picks Hindi per print.
  var [printLang, setPrintLang] = React.useState("en");
  var PT = function (s) { return T(s, printLang); };
  // Self-contained, like ManpowerPlanPrint.jsx itself — none of this is
  // already loaded anywhere in Kitchen Hub's own Planning-tab state, same
  // reasoning that file's own header comment gives. Drives the per-function
  // manpower badge below: a section page only ever shows one IF its own
  // recipe_categories row has been admin-mapped to a counter (see
  // ManpowerRulesConfig.jsx's "Day Sheet Section → Counter" list) — an
  // unmapped section shows nothing, never a guessed number.
  var mp = useManpowerPlanData({ dateEvs: dateEvs, date: date, rangeEnd: rangeEnd, isRange: isRange });
  var mpLoading = mp.loading;
  // A real fetch failure (not just "still loading") leaves rowsByEvent at
  // {} forever — without this, every mapped section's badge would fall back
  // to a silent, fabricated "0" (computeManpowerRow pre-fills every counter
  // at {total:0,...}) with nothing on screen or on a real printout to say
  // the number is wrong, not just zero. Caught by adversarial review: block
  // printing on this exactly like on mpLoading, not just mpLoading alone.
  var mpLoadError = mp.loadError;
  var mpRowsByEvent = mp.rowsByEvent;
  // iOS running the app as an installed Home Screen app can't use
  // window.print() at all (see isIOSPrintBlocked's own comment) — falls back
  // to generating a PDF client-side and handing it to the user instead.
  var [pdfBusy, setPdfBusy] = React.useState(false);
  function handlePrintClick() {
    if (loading || mpLoading || mpLoadError) return;
    var landscapePages = Array.prototype.slice.call(document.querySelectorAll('.dds-print-root .dds-pdf-page-landscape'));
    // Live-tested: a named @page + the `page` CSS property (switching just
    // the appended Manpower Summary page to landscape — see the
    // dds-landscape-page comment above) does NOT reliably flip orientation
    // through window.print() in this app's actual print context, even
    // outside the already-documented isLandscapePrintUnreliable() device
    // class (an installed Android PWA — see that function's own comment).
    // Rather than ship a document whose one landscape page can silently
    // print portrait-squeezed with no warning, route through the
    // fully jsPDF-controlled PDF-export path (verified to mix per-page
    // orientation correctly) on EVERY device whenever this document
    // actually has a landscape page — not only the previously-flagged
    // ones. A day with no landscape page at all (no functions that day, so
    // no summary renders) still goes through the plain window.print() path,
    // unaffected.
    if (landscapePages.length === 0 && !isIOSPrintBlocked()) { window.print(); return; }
    var portraitPages = Array.prototype.slice.call(document.querySelectorAll('.dds-print-root .dds-pdf-page'));
    if (portraitPages.length === 0 && landscapePages.length === 0) { alert(T2("Nothing to print yet.")); return; }
    var items = portraitPages.map(function (n) { return { node: n, orientation: 'portrait' }; })
      .concat(landscapePages.map(function (n) { return { node: n, orientation: 'landscape' }; }));
    setPdfBusy(true);
    exportPrintNodesToPdf(items, { filename: 'day-sheet-' + date + '.pdf', orientation: 'portrait' })
      .catch(function () { alert(T2("Couldn't generate the PDF. Please try again.")); })
      .then(function () { setPdfBusy(false); });
  }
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
  // page/chunk via breakBefore below) — a chef who flips straight to one
  // section's page still sees the date/scope at a glance, with no need for a
  // separate first page or a repeated "Ambria Cuisines" title block (both
  // removed by request — every page already carries this same info, so
  // either one was pure repetition across the whole sheet).
  function renderHeader(sectionLabel) {
    return (
      <div style={{ border: "2px solid #000", display: "flex", marginBottom: 14 }}>
        <FCell value={sectionLabel || ' '} label={PT("Section")} wide hi={printLang === "hi"} />
        <FCell value={dateLabel} label={PT("Day")} hi={printLang === "hi"} />
        <FCell value={(dateEvs || []).length + " " + PT("functions")} label={PT("Functions")} hi={printLang === "hi"} />
        <FCell value={combinedPax.toLocaleString()} label={PT("Pax")} hi={printLang === "hi"} />
        <FCell value={loading ? "…" : String(totalDishes)} label={PT("Dishes")} last hi={printLang === "hi"} />
      </div>
    );
  }

  // Same portal-to-body + visibility-swap print technique as
  // FunctionPlanPrintView.jsx (see that file's own header comment for the
  // full "why" — in short: a position:fixed overlay deep in the app tree
  // doesn't paginate correctly for print without this).
  return createPortal(
    <div className="dds-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      {/* dds-landscape-page: the one appended Manpower Summary page below.
          The @page dds-landscape / `page` property pair is a best-effort
          hint only — a named-page CSS switch works in an isolated test
          page, but live-tested against this exact view it did NOT reliably
          flip orientation through window.print() (print-to-PDF still came
          back all-portrait). Combined with isLandscapePrintUnreliable's own
          already-documented live failure (an installed Android PWA's print
          hand-off ignoring a landscape @page rule entirely — this project's
          own kitchen tablets, ManpowerPlanPrint.jsx hit it first), the
          app's own Print button below deliberately NEVER calls window.print()
          while this page exists — it always routes through the fully
          jsPDF-controlled PDF-export path instead (verified to mix per-page
          orientation correctly), on every device, not only the flagged
          ones. This CSS is left in only as an inert fallback for someone
          who prints via the browser's own Ctrl+P instead of this view's
          Print button — harmless if ignored, a bonus if some browser
          happens to honor it. */}
      <style>{"@keyframes dds-spin { to { transform: rotate(360deg); } } @page { size: A4; margin: 10mm; } @page dds-landscape { size: A4 landscape; margin: 8mm; } .dds-landscape-page { page: dds-landscape; } @media print { body * { visibility: hidden !important; } .dds-print-root, .dds-print-root * { visibility: visible !important; } .dds-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .dds-no-print { display: none !important; } }"}</style>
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
        <button onClick={handlePrintClick} disabled={!!loading || !!mpLoading || !!mpLoadError || !!pdfBusy}
          title={mpLoadError ? T2("Could not load manpower data — try closing and reopening this sheet") : (loading || mpLoading) ? T2("Still loading this day's dish list") : undefined}
          style={{ padding: "8px 16px", borderRadius: 8, background: (loading || mpLoading || mpLoadError || pdfBusy) ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: (loading || mpLoading || mpLoadError || pdfBusy) ? "not-allowed" : "pointer" }}>
          {pdfBusy ? T2("Generating PDF…") : "🖨 " + T2("Print")}
        </button>
      </div>

      <div style={{ maxWidth: 880, margin: "0 auto", padding: "30px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        {!!mpLoadError && (
          <div className="dds-no-print" style={{ fontSize: 11.5, color: "#8A1F1F", background: "#FDECEC", border: "1px solid #F3C2C2", borderRadius: 8, padding: "10px 14px", marginBottom: 14 }}>
            {PT("Could not load manpower data — any section mapped to a counter will show no number until this is retried (close and reopen this sheet). ")}{mpLoadError}
          </div>
        )}
        {/* loading and "genuinely nothing to show" render identically except
            for this one line — without it, a slow event_items/bread-section
            fetch (both real network round trips, see KitchenHub.jsx's own
            daySheetLoading comment) looked exactly like "this day truly has
            no SOP-mapped dishes," with no sign anything was still working. */}
        {loading && (
          <React.Fragment>
            {renderHeader()}
            <div className="dds-no-print" style={{ fontSize: 11, color: "#777", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 12, height: 12, border: "2px solid #ccc", borderTopColor: "#8A70C8", borderRadius: "50%", display: "inline-block", animation: "dds-spin 0.8s linear infinite" }} />
              {PT("Loading this day's dish list…")}
            </div>
          </React.Fragment>
        )}

        {!loading && (orderedGroups || []).length === 0 && (
          <React.Fragment>
            {renderHeader()}
            <div style={{ fontSize: 13, fontStyle: "italic", color: "#777" }}>{PT("No SOP-mapped dishes on this day's menus yet.")}</div>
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
          // Budgeted directly in PRINTED PIXELS (not an abstract "line
          // count") from the @page rule just above: A4 (297mm) minus 2x10mm
          // margin = ~1047px usable height, minus this view's own 30px top
          // padding on the outer wrapper, minus the repeated header block's
          // own height. The header wraps to 2 lines on every normal print
          // (each FCell is only ~100px of text width, well under a date
          // string like "Thursday, 3 Dec 2026") and to ~4 lines for a date
          // RANGE — HEADER_PX below reflects that, not a single-line guess.
          //
          // An earlier version of this budget was a single flat constant
          // (34, then 44) that (a) assumed English-only dish-line heights
          // and (b) folded the grid's own row gap into each function's
          // fixed overhead instead of accounting for it once per row — a
          // caught review found both: Hindi print (dishLabel(..., "hi"))
          // renders Devanagari via a fallback font (Georgia has no
          // Devanagari glyphs) whose lines run noticeably taller than
          // Georgia's own, so an English-calibrated budget silently
          // overflowed in Hindi mode — exactly the "function spills onto a
          // continuation page with no repeated header" bug this whole
          // chunking system exists to prevent, just reopened by an
          // optimistic budget instead of a pessimistic one. Fixed by
          // costing in real pixels, per PRINT LANGUAGE, with the grid's row
          // gap added once per row (not folded into a per-function cost).
          // Per-unit constants carry a deliberate few px of headroom ABOVE
          // their own real-JSX measurement (e.g. a dish <li> measures
          // ~19.5px, not the 20 used below) — a second review found this
          // view's own Georgia/Times New Roman serif stack isn't guaranteed
          // on every device that might print from it (this office's own
          // tablets included); a missing-font fallback (e.g. Noto Serif,
          // ~1.36 line-height vs Georgia's ~1.14) renders every line a few
          // px taller than the font this was eyeballed against, and that's
          // a cost EVERY dish line pays, not a rare edge case — worth a few
          // spare px per unit even at some packing-efficiency cost. The
          // Hindi-mode constants carry a similar margin above the Nirmala
          // UI estimate (~22.5px/dish) to also cover a Mangal-class
          // Devanagari font (~1.7 line-height, ~25.7px/dish) should the
          // viewer's own system substitute one.
          var isHindiPrint = printLang === "hi";
          // Dish-line/group-header/function-row font sizes were bumped up a
          // notch (chefs on the floor found the original sizing too small to
          // read at a glance) — these per-unit px budgets scale with them
          // (same real-pixel-per-unit reasoning as the original sizing, see
          // below), so a bigger font doesn't quietly reopen the "function
          // spills onto an unmarked continuation page" bug this chunking
          // exists to prevent.
          //
          // Bumped a second time (every content font size here +2px — dish
          // <li> 13->15, group header 10->12, timing badge 9->11, function
          // name row 12.5->14.5, meta row 10->12, FCell value 14->16, FCell
          // label 8.5->10.5), then a THIRD time for Hindi print specifically
          // (chefs found Hindi still read smaller than English at the same
          // px — Devanagari glyphs simply sit smaller within the same
          // em-box — see the JSX below: Hindi now runs its own, larger font
          // size per element, English unchanged from the second bump). Each
          // budget below is scaled by the ratio its own dominant font size
          // grew by (not a flat +Npx), then rounded UP — same
          // headroom-over-exact philosophy as the original sizing's own
          // comment above: a bigger font must cost more per line, or a long
          // function's dish list silently overflows its own already-computed
          // chunk. HEADER_PX/FUNCTIONS_PER_PAGE_BUDGET are now split by
          // language too, since FCell's own content (section/date labels)
          // renders Hindi in print-language mode same as everything else.
          var DISH_LINE_PX = isHindiPrint ? 42 : 28; // <li>: fontSize 17 (hi) / 15 (en), "3px 0 3px 13px" padding, 1px border
          var GROUP_HEADER_PX = isHindiPrint ? 38 : 25; // group title div: fontSize 14 (hi) / 12 (en) + timing badge, "4px 0 1px" margin, 1px border
          var FN_FIXED_PX = isHindiPrint ? 60 : 41; // one function's own name+pax row (16.5 hi / 14.5 en) + meta row (14 hi / 12 en)
          var ROW_GAP_PX = 14; // the grid's own row gap (gap: "14px 20px") — a layout gap, not text, so language-independent
          // The optional manpower badge above a function's own name row (see
          // its inline render below) — English-only content (the manpower
          // engine has no Hindi labels, same as ManpowerPlanPrint.jsx), so
          // this one cost applies regardless of printLang. Only paid by a
          // group whose own recipe_categories row has an admin-mapped
          // counter (see ManpowerRulesConfig.jsx) — an unmapped group costs
          // nothing extra, same as it renders nothing extra. Measured live
          // (Playwright, real browser box): the badge itself is 30.25px tall
          // + its own 5px marginBottom = 35.25px real cost — this carries a
          // few spare px above that, same headroom-over-exact philosophy as
          // every other per-unit constant in this file's own budget (a
          // missing-font fallback runs a line or two taller than Georgia).
          var MANPOWER_BADGE_PX = 39;
          // A single date's header measures ~67px (2 wrapped lines); a
          // RANGE's can run to ~124px for a long weekday-name pair (e.g.
          // "Wednesday, 30 Dec 2026 – Thursday, 31 Dec 2026") — a review
          // caught 100 still being short of that by ~24px, so this carries
          // real margin above the worst case actually checked, not just
          // the common one. Bumped along with FCell's own font size above
          // (en 14->16/8.5->10.5, hi 14->18/8.5->12.5).
          var HEADER_PX = isHindiPrint ? (isRange ? 230 : 127) : (isRange ? 193 : 106);
          // Only the very first physical page of the WHOLE printed document
          // actually pays this view's own 30px top padding ("padding: 30px
          // 24px" on the outer wrapper two renders down) — every later page,
          // whether a later chunk of this same group or the first chunk of a
          // LATER group, is just another sibling block inside that same
          // wrapper forced onto a fresh page via breakBefore:"page", and a
          // box's own padding is only ever paid once at the very start of its
          // content and once at the very end, never re-applied at an
          // internal forced break. Charging every chunk the same -30 (as an
          // earlier version of this budget did) under-counted how much room
          // every non-first page actually had, paginating more aggressively
          // than necessary. See chunkFnEntries' own isDocFirstGroup param for
          // how this is threaded through.
          var FUNCTIONS_PER_PAGE_BUDGET_FIRST = 1047 - 30 - HEADER_PX;
          var FUNCTIONS_PER_PAGE_BUDGET_LATER = 1047 - HEADER_PX;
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
          // Groups one function's dish list for this section by PACKAGE
          // SECTION (the order that function's own package defines),
          // falling back to the dish's own CATALOGUE section (via
          // dishGroupInfoFor, see KitchenHub.jsx) for any dish the package
          // doesn't list — an ad hoc/custom addition, or a no-package event.
          // A dish resolving to neither (no package match, no catalogue link
          // at all) falls into one final "Other" bucket. Computed once per
          // function here (not re-derived at render time) so the SAME
          // grouping also drives this function's own page-budget cost below
          // — each package sub-heading costs one more "line" too, same as a
          // dish row.
          //
          // dishGroupInfoFor returns an ARRAY, not a single info object — a
          // dish genuinely placed under 2+ real catalogue sections for one
          // function (e.g. both "Chaat Station" and "Assembly" — Menu
          // Builder's own multi-pill placement) prints under EVERY one of
          // them, not just the first. Reported live: such a dish only ever
          // showed under one heading because this used to collapse to a
          // single group no matter how many real placements existed.
          function groupDishesFor(evId, dishes) {
            // Keyed by info.key (a stable section/subsection IDENTITY — see
            // KitchenHub.jsx's dayDishGroupInfoFor), NOT by label — two
            // distinct sections sharing a display name (a package reusing a
            // catalogue section's own name, or a subsection name repeated
            // under two different parents) must stay two separate groups,
            // not silently merge into one with whichever dish was seen first
            // deciding the merged group's position.
            var buckets = new Map(); // key (or a literal sentinel for "no section at all") -> {label, order, items:[{name, subOrder}]}
            dishes.forEach(function (dish) {
              var infos = (dishGroupInfoFor && dishGroupInfoFor(evId, dish)) || [];
              if (!infos || infos.length === 0) infos = [{ key: null, order: Infinity, subOrder: 0, label: null }];
              infos.forEach(function (info) {
                var key = info.key != null ? info.key : '\u0000__other__';
                if (!buckets.has(key)) buckets.set(key, { key: key, label: info.label, order: info.order, items: [] });
                buckets.get(key).items.push({ name: dish, subOrder: info.subOrder != null ? info.subOrder : 0 });
              });
            });
            var groups = Array.from(buckets.values());
            // Tie-break by key when two groups land on the same numeric
            // order (possible for catalogue-fallback groups specifically —
            // a parent section and its own first-sorted child can land on
            // the same computed value, see KitchenHub.jsx's order formula)
            // so a tie's relative position is at least stable/deterministic
            // instead of silently falling back to whichever dish happened
            // to be filtered into g.items first.
            groups.sort(function (a, b) { return a.order - b.order || String(a.key).localeCompare(String(b.key)); });
            groups.forEach(function (g) {
              g.items.sort(function (a, b) {
                if (a.subOrder !== b.subOrder) return a.subOrder - b.subOrder;
                var dr = dietRank(a.name) - dietRank(b.name);
                return dr !== 0 ? dr : a.name.localeCompare(b.name);
              });
            });
            return groups;
          }
          function fnEntriesFor(g) {
            return (dateEvs || []).map(function (ev) {
              var fnDishes = g.items.filter(function (dish) {
                return contributingEvsForDish(dish).some(function (e) { return e.id === ev.id; });
              });
              if (fnDishes.length === 0) return null;
              var groups = groupDishesFor(ev.id, fnDishes);
              // Real printed <li> count — NOT fnDishes.length. A dish placed
              // under 2+ real catalogue sections now prints one <li> under
              // EACH heading (see groupDishesFor's own comment above), so the
              // total line count across groups can exceed the number of
              // distinct source dishes. Costing by fnDishes.length here would
              // under-budget exactly those functions, reopening this file's
              // own documented "function spills onto an unmarked continuation
              // page" bug (see the budget constants' own comment up top) —
              // just for a different reason than the cases already guarded
              // against there.
              var totalLines = groups.reduce(function (s, gr) { return s + gr.items.length; }, 0);
              return { ev: ev, fnDishes: fnDishes, groups: groups, totalLines: totalLines };
            }).filter(Boolean);
          }
          function rowsOf(entries, cols) {
            var rows = [];
            for (var i = 0; i < entries.length; i += cols) rows.push(entries.slice(i, i + cols));
            return rows;
          }
          function rowCost(row, extraFixedPx) {
            return row.reduce(function (max, entry) { return Math.max(max, entry.totalLines * DISH_LINE_PX + entry.groups.length * GROUP_HEADER_PX + FN_FIXED_PX + extraFixedPx); }, 0);
          }
          // isDocFirstGroup: true only for orderedGroups[0] — its own first
          // chunk is the only one that's actually the document's very first
          // physical page (see FUNCTIONS_PER_PAGE_BUDGET_FIRST's own comment
          // above); every other chunk, in this group or any later one, uses
          // the LATER budget instead. extraFixedPx: this group's own
          // manpower-badge cost (0 for an unmapped group, MANPOWER_BADGE_PX
          // otherwise) — see MANPOWER_BADGE_PX's own comment above.
          function chunkFnEntries(entries, isDocFirstGroup, extraFixedPx) {
            var rows = rowsOf(entries, GRID_COLUMNS);
            var chunks = [];
            var cur = [];
            var curCost = 0;
            rows.forEach(function (row) {
              var cost = rowCost(row, extraFixedPx);
              var budget = (isDocFirstGroup && chunks.length === 0) ? FUNCTIONS_PER_PAGE_BUDGET_FIRST : FUNCTIONS_PER_PAGE_BUDGET_LATER;
              // The grid's own row gap only applies BETWEEN rows already
              // sharing a chunk — not charged for a row that starts a
              // fresh chunk (nothing above it on that page).
              var addedCost = cur.length > 0 ? cost + ROW_GAP_PX : cost;
              // Always keep at least one row per chunk — an unusually tall
              // row alone over budget still can't be split, so starting a
              // brand new (still-empty) chunk for it wouldn't help.
              if (cur.length > 0 && curCost + addedCost > budget) {
                chunks.push(cur);
                cur = [];
                curCost = 0;
                addedCost = cost;
              }
              cur = cur.concat(row);
              curCost += addedCost;
            });
            if (cur.length > 0) chunks.push(cur);
            return chunks;
          }

          return (
            <React.Fragment>
              {(orderedGroups || []).map(function (g, gi) {
                var counterKey = g.cat.manpowerCounter;
                var counterMeta = counterKey ? MANPOWER_COUNTERS.filter(function (c) { return c.key === counterKey; })[0] : null;
                // Counters that borrow THIS one's base crew (e.g. 'conti'
                // borrows 'chinese's — see manpowerPlan.js's
                // COUNTER_BORROWS_BASE_FROM) — a reader on THIS page needs to
                // know their crew's base headcount is also responsible for
                // that other counter's work, shown on a different Day Sheet
                // page, not idle/available elsewhere.
                var lentToCounters = counterKey ? countersBorrowingFrom(counterKey).map(function (k) {
                  return (MANPOWER_COUNTERS.filter(function (c) { return c.key === k; })[0] || { label: k }).label;
                }) : [];
                var chunks = chunkFnEntries(fnEntriesFor(g), gi === 0, counterMeta ? MANPOWER_BADGE_PX : 0);
                return chunks.map(function (chunk, ci) {
                  // Always just gi===0 && ci===0 — every group is guaranteed
                  // at least one chunk (every group in orderedGroups has at
                  // least one dish, which has at least one contributing
                  // function), so the very first chunk in the whole document
                  // is always orderedGroups[0]'s own first chunk.
                  var isVeryFirstChunk = gi === 0 && ci === 0;
                  return (
                <div key={g.cat.id + '-' + ci} className="dds-pdf-page" style={{ marginBottom: 20, breakBefore: isVeryFirstChunk ? "auto" : "page" }}>
                  {renderHeader(g.cat.icon + " " + PT(g.cat.name) + (ci > 0 ? " (" + PT("Page") + " " + (ci + 1) + ")" : ""))}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(" + GRID_COLUMNS + ", 1fr)", gap: "14px 20px" }}>
                    {chunk.map(function (entry) {
                      var ev = entry.ev, groups = entry.groups;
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
                          {counterMeta && !mpLoading && !mpLoadError && (function () {
                            // Echoes the page's own FCell header language
                            // (bordered box, bold number + small uppercase
                            // label) rather than inventing a new shape — see
                            // ManpowerRulesConfig.jsx's "Day Sheet Section →
                            // Counter" mapping for where counterKey comes
                            // from, and MANPOWER_BADGE_PX's own comment for
                            // why this never shows for an unmapped section.
                            // effectiveCellFor (not a raw row lookup) folds in
                            // any base crew this counter borrows from another
                            // (conti <- chinese) — see that function's own
                            // comment for why reading the raw cell alone
                            // under-counts a borrowing counter's real
                            // headcount.
                            var cell = effectiveCellFor(mpRowsByEvent[ev.id] || {}, counterKey);
                            var bdParts = (cell.breakdown || []).map(function (b) {
                              // b.borrowed entries already carry their own
                              // label (e.g. "2 Chinese snacks crew") — that
                              // alone tells a Conti-page reader which crew
                              // this is; "(shared)" just flags it's not
                              // Conti-exclusive headcount, without repeating
                              // the lender's name the label already gives.
                              var txt = breakdownText(b);
                              return b.borrowed ? txt + " " + PT("(shared)") : txt;
                            });
                            // On the LENDING page (e.g. Chinese), nothing in
                            // its own breakdown otherwise says this same crew
                            // also covers another counter's work shown on a
                            // different Day Sheet page — one compact "+Conti"
                            // item flags that, instead of a longer sentence
                            // that risks overflowing this single-line badge.
                            // Gated on THIS function's own cell actually
                            // having a nonzero base entry (not just on
                            // lentToCounters being structurally non-empty) —
                            // a small/base-less function can have its base
                            // rule return 0 staff (or be unconfigured
                            // entirely), in which case there's no shared crew
                            // to flag for THIS function, however the page as
                            // a whole is set up.
                            var hasShareableBase = (cell.breakdown || []).some(function (b) { return b.kind === 'base' && (+b.headcount || 0) > 0; });
                            if (lentToCounters.length && hasShareableBase) bdParts.push("+" + lentToCounters.map(PT).join("/"));
                            var bd = bdParts.join(", ");
                            return (
                              <div style={{ display: "flex", border: "1px solid #000", marginBottom: 5 }}>
                                <div style={{ padding: "2px 8px", borderRight: bd ? "1px solid #000" : "none", textAlign: "center", flexShrink: 0 }}>
                                  <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.15 }}>{cell.total}</div>
                                  <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".3px", color: "#555", textTransform: "uppercase", whiteSpace: "nowrap" }}>{PT(counterMeta.label)}</div>
                                </div>
                                {bd && (
                                  // Forced to a single line (ellipsis, not wrap) —
                                  // same defensive reasoning as the group-heading
                                  // timing text below: a wrapped 2nd line here
                                  // would silently bust MANPOWER_BADGE_PX's fixed
                                  // per-function cost and reopen this file's own
                                  // documented "function spills onto an unmarked
                                  // continuation page" bug. title= keeps the full
                                  // text available on hover/inspection.
                                  <div title={bd} style={{ flex: 1, minWidth: 0, padding: "2px 8px", fontSize: 10, color: "#333", display: "flex", alignItems: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{bd}</div>
                                )}
                              </div>
                            );
                          })()}
                          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: isHindiPrint ? 16.5 : 14.5, fontWeight: 700, marginBottom: meta ? 1 : 5 }}>
                            <span style={{ width: 7, height: 7, borderRadius: 2, background: vc.c, flexShrink: 0 }} />
                            {vc.code} — {ev.guest || PT("Function")}
                            <span style={{ fontWeight: 400, color: "#777", marginLeft: "auto" }}>{ev.pax || 0} {PT("pax")}</span>
                          </div>
                          {meta && <div style={{ fontSize: isHindiPrint ? 14 : 12, color: "#777", marginBottom: 5, paddingLeft: 13 }}>{meta}</div>}
                          {groups.map(function (grp, gi2) {
                            // Which Timings-panel time this section's dishes
                            // should be ready by — admin-mapped per section
                            // LABEL (see section_timing_map), not guessable
                            // from the label itself (e.g. a "Soup Station"
                            // section can be mapped to the "Live" field, not
                            // any section-specific "soup" time). A direct
                            // mapping on this exact label wins; failing that,
                            // a subsection inherits its PARENT section's own
                            // mapping (per the user's ask: map once on the
                            // parent, every subsection picks it up — see
                            // resolveTimingField's own unit tests). Blank for
                            // any section with neither — never a guessed time.
                            var timingFieldId = resolveTimingField(grp.label, sectionTimingMap, sectionParentByChildName);
                            var timingText = timingFieldId ? formatSectionTiming(timingByEvent && timingByEvent[ev.id], timingFieldId) : '';
                            return (
                              <div key={grp.key || 'other-' + gi2} style={{ marginBottom: 4 }}>
                                {/* flex row is forced to a SINGLE line (label
                                    truncates with ellipsis, time never
                                    shrinks) rather than left free to wrap —
                                    a long section label plus a start–end
                                    range string wrapping to 2 lines here
                                    would silently bust GROUP_HEADER_PX's
                                    fixed per-heading cost and reopen this
                                    file's own documented "function spills
                                    onto an unmarked continuation page" bug
                                    (caught by adversarial review). */}
                                <div style={{ fontSize: isHindiPrint ? 14 : 12, fontWeight: 700, letterSpacing: ".3px", textTransform: "uppercase", color: "#8A70C8", margin: "4px 0 1px", paddingBottom: 1, borderBottom: "1px solid #E6DEF5", display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6 }}>
                                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{grp.label || PT("Other")}</span>
                                  {timingText && <span style={{ fontSize: isHindiPrint ? 13 : 11, fontWeight: 700, color: "#555", textTransform: "none", letterSpacing: 0, whiteSpace: "nowrap", flexShrink: 0 }}>⏱ {timingText}</span>}
                                </div>
                                <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                                  {grp.items.map(function (it) {
                                    return (
                                      <li key={it.name} style={{ fontSize: isHindiPrint ? 17 : 15, padding: "3px 0 3px 13px", position: "relative", borderBottom: "1px dotted #ddd" }}>
                                        <span style={{ position: "absolute", left: 0, color: "#999" }}>—</span>{dishLabel(it.name, printLang)}
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            );
                          })}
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

      {/* Appended Manpower Summary — the full per-counter breakdown + footer
          totals (Total/Others/Salaried/Casual Needed), as its own LANDSCAPE
          page(s) at the end of this SAME print job, so the kitchen gets
          both documents' data from one print/PDF instead of two. Kept as a
          sibling of the maxWidth:880 portrait wrapper above (not nested
          inside it) — a wide table constrained to portrait-page width would
          defeat the point of printing it landscape in the first place. Not
          gated on `loading` (the dish-grouping data) since this table needs
          none of that — only on the manpower hook's own readiness, same
          invariant as the per-function badges above: never show it assembled
          from incomplete or errored data. */}
      {!mpLoading && !mpLoadError && (dateEvs || []).length > 0 && (
        <div className="dds-pdf-page-landscape dds-landscape-page" style={{ breakBefore: "page", maxWidth: 1050, margin: "20px auto 0" }}>
          <ManpowerSummaryTable dateEvs={dateEvs} dateLabel={dateLabel} rowsByEvent={mpRowsByEvent}
            dayTotal={mp.dayTotal} columnTotals={mp.columnTotals} casualNeeded={mp.casualNeeded}
            totalCasualNeeded={mp.totalCasualNeeded} dayAdjustments={mp.dayAdjustments} T2={T2} />
        </div>
      )}
    </div>,
    document.body
  );
}
