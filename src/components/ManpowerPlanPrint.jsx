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
import { MANPOWER_COUNTERS, fruitVarietyShort } from "../lib/manpowerPlan.js";
import { isLandscapePrintUnreliable } from "../utils/helpers.js";
import { exportPrintNodesToPdf } from "../utils/pdfExport.js";
import {
  useManpowerPlanData, pkgNameFor, subVenueFor, sessionLabelFor, breakdownText, cellTitle, DAY_ADJ_ID,
} from "../utils/useManpowerPlanData.js";

// "Multi Cuisine Non Veg" -> "MCNV" -- first letter of each word, so the
// package name rides on the pax/session line instead of its own line, per
// explicit instruction to save vertical space in the Outlet column.
export function pkgInitials(pkgName) {
  return (pkgName || "").split(/\s+/).filter(Boolean).map(function (w) { return w[0].toUpperCase(); }).join("");
}

// Column widths are computed from this report's actual data, not split
// evenly or left to the browser's own auto-layout guess -- a day where
// Chinese's entries run long (Dimsum +3, Sushi +2, Momos +2, Assembly Menu
// +1) should get a wider column than a mostly-empty Indian Curry, and that
// balance has to shift with whatever the report is showing today, not stay
// pinned to whatever the first render happened to look like. Weighted by
// each column's longest single rendered line (every breakdown renders as
// one wrapping paragraph, so what drives how many lines it wraps to is the
// widest line any one function needs -- not the column's total text volume
// across every function). ManpowerPlanEdit.jsx deliberately keeps its own
// equal split instead -- its fields are boxed one-per-line, not a wrapping
// paragraph, so an even split was the right call there; this report's
// comma-joined cells are a different shape and need this instead.
export function computeColumnWidthPercents(dateEvs, rowsByEvent, PT) {
  function outletLineLens(ev) {
    var subVenue = subVenueFor(ev);
    var pkgName = pkgNameFor(ev);
    var meta = [ev.pax ? (ev.pax + " pax") : null, sessionLabelFor(ev) || null, pkgName ? pkgInitials(pkgName) : null].filter(Boolean).join(" · ");
    return [(ev.venue || "").length, (subVenue || "").length, (meta || "").length];
  }
  var outletLen = (dateEvs || []).reduce(function (m, ev) {
    return Math.max(m, Math.max.apply(null, outletLineLens(ev)));
  }, 12);

  var counterLens = {};
  MANPOWER_COUNTERS.forEach(function (c) {
    var headerLen = (PT(c.label) || "").length;
    var maxLen = (dateEvs || []).reduce(function (m, ev) {
      var cell = (rowsByEvent[ev.id] && rowsByEvent[ev.id][c.key]) || { breakdown: [] };
      var lineLen = (cell.breakdown || []).map(breakdownText).join(", ").length;
      if (c.key === "other" && cell.variety && cell.variety.length) lineLen = Math.max(lineLen, cell.variety.map(fruitVarietyShort).join(", ").length);
      return Math.max(m, lineLen);
    }, 0);
    counterLens[c.key] = Math.max(headerLen, maxLen, 6);
  });

  var total = outletLen + MANPOWER_COUNTERS.reduce(function (s, c) { return s + counterLens[c.key]; }, 0);
  var pct = {};
  pct.outlet = Math.max(10, (outletLen / total) * 100);
  MANPOWER_COUNTERS.forEach(function (c) { pct[c.key] = Math.max(6, (counterLens[c.key] / total) * 100); });
  return pct;
}

export function ManpowerPlanPrint({ dateEvs, date, rangeEnd, isRange, onClose, T2, autoPrint }) {
  var PT = T2 || function (s) { return s; };
  var {
    loading, loadError, rowsByEvent, dayTotal, columnTotals,
    casualNeeded, totalCasualNeeded, dayAdjustments,
    saveOverride, saveLineOverride, updateCustomLineHeadcount, saveAdjustment, dateLabel,
  } = useManpowerPlanData({ dateEvs: dateEvs, date: date, rangeEnd: rangeEnd, isRange: isRange });
  var [editing, setEditing] = React.useState(null); // { eventId, counterKey, lineKey, value, startValue } -- lineKey null means "editing the cell's whole total", not a specific breakdown entry. Always a plain headcount, no unit conversion. eventId === DAY_ADJ_ID means a footer-row edit (lineKey is "additions" or "salaried").
  var cancelEditRef = React.useRef(false);

  // A footer-row editable cell (Others/Salaried Staff) -- same click-to-edit
  // pattern as a per-function cell's whole total, just keyed by DAY_ADJ_ID
  // instead of a real event id.
  function adjCell(counterKey, field) {
    var val = (dayAdjustments[counterKey] && dayAdjustments[counterKey][field]) || 0;
    var isEditingThis = editing && editing.eventId === DAY_ADJ_ID && editing.counterKey === counterKey && editing.lineKey === field;
    return (
      <td key={counterKey}
        onClick={function () { if (!editing) { cancelEditRef.current = false; setEditing({ eventId: DAY_ADJ_ID, counterKey: counterKey, lineKey: field, value: String(val), startValue: String(val) }); } }}
        style={{ border: "1px solid #000", padding: "6px 10px", textAlign: "center", cursor: "pointer" }}>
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
            style={{ width: 40, fontSize: 13, padding: "1px 3px", textAlign: "center" }} />
        ) : (
          <span>{val}</span>
        )}
      </td>
    );
  }

  // iOS running the app as an installed Home Screen app can't use
  // window.print() at all, and an installed Android PWA's print handoff has
  // been observed to drop this screen's forced landscape orientation back
  // to portrait -- both fall back to generating the PDF client-side
  // ourselves (which bakes the orientation in) instead of window.print()
  // (see isLandscapePrintUnreliable's own comment).
  var [pdfBusy, setPdfBusy] = React.useState(false);
  function handlePrintClick() {
    if (loading || loadError) return;
    if (!isLandscapePrintUnreliable()) { window.print(); return; }
    var node = document.querySelector('.mpp-print-root .mpp-pdf-content');
    if (!node) return;
    setPdfBusy(true);
    exportPrintNodesToPdf([node], { filename: 'manpower-plan-' + date + '.pdf', orientation: 'landscape', fitToOnePage: true, marginMm: 8 })
      .catch(function () { alert(PT("Couldn't generate the PDF. Please try again.")); })
      .then(function () { setPdfBusy(false); });
  }

  // Opened from ManpowerPlanEdit's own "Print" button: the user already
  // asked to print on that first click, so this overlay fires the print
  // action itself as soon as the data is ready instead of making them find
  // and click a second "Print" button here too.
  var autoPrintedRef = React.useRef(false);
  React.useEffect(function () {
    if (!autoPrint || loading || loadError || autoPrintedRef.current) return;
    autoPrintedRef.current = true;
    handlePrintClick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint, loading, loadError]);

  return createPortal(
    <div className="mpp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@page { size: A4 landscape; margin: 8mm; } @media print { body * { visibility: hidden !important; } .mpp-print-root, .mpp-print-root * { visibility: visible !important; } .mpp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .mpp-no-print { display: none !important; } table.mpp-table { page-break-inside: auto; } table.mpp-table thead { display: table-header-group; } table.mpp-table tr { page-break-inside: avoid; } }"}</style>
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

      <div className="mpp-pdf-content" style={{ padding: "16px 16px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{PT("Kitchen Manpower Plan")}</div>
            <div style={{ fontSize: 12, color: "#555" }}>{dateLabel} · {(dateEvs || []).length} {PT("function(s)")}</div>
          </div>
          {!loading && !loadError && (dateEvs || []).length > 0 && (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 10, color: "#777", textTransform: "uppercase", letterSpacing: ".3px" }}>{PT("Total manpower (day)")}</div>
              <div style={{ fontSize: 26, fontWeight: 700 }}>{dayTotal}</div>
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

        {!loading && !loadError && (dateEvs || []).length > 0 && (function () {
          var colPct = computeColumnWidthPercents(dateEvs, rowsByEvent, PT);
          return (
          <table className="mpp-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed", fontSize: 13 }}>
            <colgroup>
              <col style={{ width: colPct.outlet + "%" }} />
              {MANPOWER_COUNTERS.map(function (c) { return <col key={c.key} style={{ width: colPct[c.key] + "%" }} />; })}
            </colgroup>
            <thead>
              <tr>
                {["Outlet"].concat(MANPOWER_COUNTERS.map(function (c) { return c.label; })).map(function (h, i) {
                  return <th key={i} style={{ border: "1px solid #000", padding: "6px 10px", background: "#F0EEE7", textAlign: "left", fontSize: 11, textTransform: "uppercase", letterSpacing: ".3px" }}>{PT(h)}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {(dateEvs || []).map(function (ev) {
                var row = rowsByEvent[ev.id] || { };
                var subVenue = subVenueFor(ev);
                var pkgName = pkgNameFor(ev);
                var meta = [ev.pax ? (ev.pax + " " + PT("pax")) : null, sessionLabelFor(ev) || null, pkgName ? pkgInitials(pkgName) : null].filter(Boolean).join(" · ");
                return (
                  <tr key={ev.id}>
                    <td style={{ border: "1px solid #000", padding: "6px 10px", fontWeight: 700, verticalAlign: "top" }}>
                      {ev.venue || ""}
                      {subVenue && <div style={{ fontSize: 9.5, fontWeight: 400, color: "#555", marginTop: 2 }}>{subVenue}</div>}
                      {meta && <div style={{ fontSize: 9.5, fontWeight: 400, color: "#555", marginTop: 2 }} title={pkgName || undefined}>{meta}</div>}
                    </td>
                    {MANPOWER_COUNTERS.map(function (c) {
                      var cell = row[c.key] || { total: 0, breakdown: [] };
                      var isEditing = editing && editing.eventId === ev.id && editing.counterKey === c.key && editing.lineKey == null;
                      return (
                        <td key={c.key} title={cellTitle(cell.breakdown)}
                          onClick={function () { if (!editing) { cancelEditRef.current = false; setEditing({ eventId: ev.id, counterKey: c.key, lineKey: null, value: String(cell.total), startValue: String(cell.total) }); } }}
                          style={{ border: "1px solid #000", padding: "6px 26px 6px 10px", verticalAlign: "top", cursor: "pointer", background: cell.overridden ? "#FFF6D9" : "transparent", position: "relative" }}>
                          {/* The total is a reference number once the breakdown is the primary,
                              bigger-font content of the cell -- pinned to the corner instead of
                              leading the cell. Still clickable/editable, still printed. */}
                          <span style={{ position: "absolute", top: 5, right: 7, fontSize: 11, fontWeight: 700, color: cell.overridden ? "#A07A00" : "#888" }}>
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
                                style={{ width: 34, fontSize: 11, padding: "1px 3px" }} />
                            ) : (
                              <span>{cell.total}{cell.overridden && <span className="mpp-no-print">*</span>}</span>
                            )}
                          </span>
                          {cell.breakdown && cell.breakdown.length > 0 && (
                            <div style={{ fontSize: 14, color: "#222", lineHeight: 1.3 }}>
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
                                          if (!cancelEditRef.current && editing.value !== editing.startValue) {
                                            if (editing.isCustom) updateCustomLineHeadcount(ev.id, c.key, b.key, editing.value);
                                            else saveLineOverride(ev.id, c.key, b.key, editing.value);
                                          }
                                          setEditing(null);
                                        }}
                                        onKeyDown={function (e) {
                                          if (e.key === "Enter") e.target.blur();
                                          if (e.key === "Escape") { cancelEditRef.current = true; e.target.blur(); }
                                        }}
                                        className="mpp-no-print"
                                        style={{ width: 38, fontSize: 13, padding: "1px 3px" }} />
                                    ) : (
                                      <span
                                        onClick={b.key == null ? undefined : function (e) {
                                          e.stopPropagation();
                                          cancelEditRef.current = false;
                                          setEditing({ eventId: ev.id, counterKey: c.key, lineKey: b.key, value: String(b.headcount), startValue: String(b.headcount), isCustom: b.kind === "custom" });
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
                            <div style={{ fontSize: 11, color: "#555", marginTop: 4, fontStyle: "italic" }}>{cell.variety.map(fruitVarietyShort).join(", ")}</div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr style={{ background: "#F0EEE7" }}>
                <td style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 10px", fontWeight: 700 }}>{PT("Total")}</td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid #000", borderTop: "2px solid #000", padding: "6px 10px", fontWeight: 700, textAlign: "center" }}>{columnTotals[c.key]}</td>;
                })}
              </tr>
              {MANPOWER_COUNTERS.some(function (c) { return ((dayAdjustments[c.key] && dayAdjustments[c.key].additions) || 0) !== 0; }) && (
                <tr>
                  <td style={{ border: "1px solid #000", padding: "6px 10px", fontStyle: "italic", color: "#555" }}>{PT("Others (last-minute)")}</td>
                  {MANPOWER_COUNTERS.map(function (c) { return adjCell(c.key, "additions"); })}
                </tr>
              )}
              {MANPOWER_COUNTERS.some(function (c) { return ((dayAdjustments[c.key] && dayAdjustments[c.key].salaried) || 0) !== 0; }) && (
                <tr>
                  <td style={{ border: "1px solid #000", padding: "6px 10px" }}>{PT("Salaried Staff")}</td>
                  {MANPOWER_COUNTERS.map(function (c) { return adjCell(c.key, "salaried"); })}
                </tr>
              )}
              <tr style={{ background: "#FFF6D9" }}>
                <td style={{ border: "1px solid #000", padding: "6px 10px", fontWeight: 700 }}>
                  {PT("Casual Needed")} <span style={{ fontWeight: 700 }}>({totalCasualNeeded})</span>
                </td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid #000", padding: "6px 10px", fontWeight: 700, textAlign: "center" }}>{casualNeeded(c.key)}</td>;
                })}
              </tr>
            </tbody>
          </table>
          );
        })()}
        <div className="mpp-no-print" style={{ fontSize: 10, color: "#999", marginTop: 10, fontStyle: "italic" }}>
          {PT("Click a total to override the whole cell, or click a line underneath it to override just that contributor. Hover a number to see how it was computed. Click Others or Salaried Staff in the footer to edit — Casual Needed = Total + Others − Salaried Staff.")}
        </div>
      </div>
    </div>,
    document.body
  );
}
