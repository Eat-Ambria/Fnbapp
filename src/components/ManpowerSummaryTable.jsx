// Ambria FnB — read-only Manpower Plan summary table, embedded inside the
// Day Sheet print (see DayDishSheetPrint.jsx) so the kitchen gets both
// documents' data from one print job instead of two separate ones.
//
// Deliberately NOT the same component as ManpowerPlanPrint.jsx's own table —
// that one is click-to-edit (overrides, per-line adjustments) and lives
// inside its own full-screen overlay with its own print/PDF chrome. This is
// a plain, read-only reproduction of its exact visual styling (same cell
// borders, header row, footer rows) for embedding as one more page inside a
// DIFFERENT document. Reuses that file's own pure helpers
// (computeColumnWidthPercents, pkgInitials) rather than re-deriving the
// column-width-balancing logic a second time — only the markup (editable
// <input>s, onClick handlers) is intentionally not duplicated here.
import React from "react";
import { MANPOWER_COUNTERS, fruitVarietyShort } from "../lib/manpowerPlan.js";
import { pkgNameFor, subVenueFor, sessionLabelFor, breakdownText, cellTitle } from "../utils/useManpowerPlanData.js";
import { computeColumnWidthPercents, pkgInitials } from "./ManpowerPlanPrint.jsx";

export function ManpowerSummaryTable({ dateEvs, dateLabel, rowsByEvent, dayTotal, columnTotals, casualNeeded, totalCasualNeeded, dayAdjustments, T2 }) {
  var PT = T2 || function (s) { return s; };
  var colPct = computeColumnWidthPercents(dateEvs, rowsByEvent, PT);
  return (
    <div style={{ padding: "16px 16px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>{PT("Kitchen Manpower Plan")} — {PT("Day Sheet Summary")}</div>
          <div style={{ fontSize: 12, color: "#555" }}>{dateLabel} · {(dateEvs || []).length} {PT("function(s)")}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 10, color: "#777", textTransform: "uppercase", letterSpacing: ".3px" }}>{PT("Total manpower (day)")}</div>
          <div style={{ fontSize: 26, fontWeight: 700 }}>{dayTotal}</div>
        </div>
      </div>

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
            var row = rowsByEvent[ev.id] || {};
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
                  return (
                    <td key={c.key} title={cellTitle(cell.breakdown)}
                      style={{ border: "1px solid #000", padding: "6px 26px 6px 10px", verticalAlign: "top", background: cell.overridden ? "#FFF6D9" : "transparent", position: "relative" }}>
                      <span style={{ position: "absolute", top: 5, right: 7, fontSize: 11, fontWeight: 700, color: cell.overridden ? "#A07A00" : "#888" }}>{cell.total}</span>
                      {cell.breakdown && cell.breakdown.length > 0 && (
                        <div style={{ fontSize: 14, color: "#222", lineHeight: 1.3 }}>
                          {cell.breakdown.map(function (b, bi) { return <span key={b.key != null ? b.key : bi}>{bi > 0 && ", "}{breakdownText(b)}</span>; })}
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
              {MANPOWER_COUNTERS.map(function (c) { return <td key={c.key} style={{ border: "1px solid #000", padding: "6px 10px", textAlign: "center" }}>{(dayAdjustments[c.key] && dayAdjustments[c.key].additions) || 0}</td>; })}
            </tr>
          )}
          {MANPOWER_COUNTERS.some(function (c) { return ((dayAdjustments[c.key] && dayAdjustments[c.key].salaried) || 0) !== 0; }) && (
            <tr>
              <td style={{ border: "1px solid #000", padding: "6px 10px" }}>{PT("Salaried Staff")}</td>
              {MANPOWER_COUNTERS.map(function (c) { return <td key={c.key} style={{ border: "1px solid #000", padding: "6px 10px", textAlign: "center" }}>{(dayAdjustments[c.key] && dayAdjustments[c.key].salaried) || 0}</td>; })}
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
    </div>
  );
}
