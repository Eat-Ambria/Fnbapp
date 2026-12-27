// Ambria FnB — Service Manpower Plan print: a single-page, black-and-white
// paper form for one function. Page 1 (the only page today, named "first
// page" since more may be added later) is the Planned-vs-Actual particular
// table already shown live on the Service → Manpower tab, plus the standing
// Vendor Requirement list below it — both already computed by DeptView.jsx's
// own render for the selected function (sel.plan, svcVendors, vendorReqs), so
// this component takes them as props instead of re-fetching, same reasoning
// DayDishSheetPrint.jsx gives for taking its grouping data as props.
//
// Actual columns are always blank on paper (pen-fillable), even for a
// function that already has digital actuals recorded on-screen — this sheet
// is meant to travel to the venue, not mirror whatever's already in the app.
// Vendor Planned cells show the real per-event planned count when one has
// been entered (reqsForEvent[vendor.id]), and stay blank otherwise — a vendor
// with no row isn't necessarily "0 required", just not decided yet.
import React from "react";
import { createPortal } from "react-dom";
import { T } from "../data/translations.js";
import { SERVICE_MANPOWER_ROLES } from "../lib/serviceManpowerPlan.js";
import { subVenueFor, sessionLabelFor } from "../utils/useManpowerPlanData.js";

function prettyDate(d) {
  try {
    var dp = String(d).split('-');
    var dObj = new Date(+dp[0], (+dp[1]) - 1, +dp[2]);
    return dObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) { return d || ''; }
}

// Same bordered-box pattern MenuSectionChecklistPrint.jsx's own HeaderInfoBox
// uses, kept local here rather than shared since that one isn't exported and
// this sheet's "Live By"/"Function" label choice is simpler (a Service
// function always has a plain start time, no per-section earliest-time logic
// to pick between).
function HeaderInfoBox({ event, PT, date }) {
  var cellsRaw = [
    { label: "Sub-Venue", value: PT(subVenueFor(event)), wide: true },
    { label: "Venue", value: PT(event.venue || ""), wide: true },
    { label: "Session", value: PT(sessionLabelFor(event)) },
    { label: "Date", value: date },
    { label: "Pax", value: event.pax },
    { label: "Function Time", value: event.time },
  ].filter(function (c) { return c.value; });
  if (cellsRaw.length === 0) return null;
  return (
    <div style={{ border: "2px solid #000", display: "flex", flexWrap: "wrap", marginBottom: 14 }}>
      {cellsRaw.map(function (c, i) {
        return (
          <div key={c.label} style={{ flex: c.wide ? 1.4 : 1, minWidth: 0, padding: "6px 10px 5px", borderRight: i === cellsRaw.length - 1 ? "none" : "1px solid #000" }}>
            <div style={{ fontSize: 14, fontWeight: 700, overflowWrap: "break-word" }}>{c.value}</div>
            <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: .4, color: "#555", marginTop: 1, textTransform: "uppercase" }}>{PT(c.label)}</div>
          </div>
        );
      })}
    </div>
  );
}

var thStyle = { border: "1px solid #000", padding: "4px 7px", background: "#F2F2F2", fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3 };
var tdStyle = { border: "1px solid #000", padding: "4px 7px", fontSize: 12 };

export function ServiceManpowerPrint({ event, plan, vendors, reqsForEvent, onClose, lang }) {
  var T2 = function (s) { return T(s, lang || "en"); };
  var [printLang, setPrintLang] = React.useState("en");
  var PT = function (s) { return T(s, printLang); };

  if (!event) return null;

  var rows = (plan && plan.rows) || [];
  var totals = (plan && plan.totals) || { waiter: 0, captain: 0 };
  var sortedVendors = (vendors || []).slice().sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });

  return createPortal(
    <div className="svcmp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@page { size: A4 portrait; margin: 14mm; } @media print { body * { visibility: hidden !important; } .svcmp-print-root, .svcmp-print-root * { visibility: visible !important; } .svcmp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .svcmp-no-print { display: none !important; } table.svcmp-table { page-break-inside: auto; } table.svcmp-table thead { display: table-header-group; } table.svcmp-table tr { page-break-inside: avoid; } }"}</style>

      <div className="svcmp-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: "#FAF9F4", borderBottom: "1px solid #E8E3D6", padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        <div style={{ marginRight: "auto", fontSize: 12, color: "#374867", fontWeight: 600 }}>{T2("Service Manpower Plan")} — {event.guest || event.name}</div>
        <div style={{ display: "flex", border: "1px solid #E8E3D6", borderRadius: 8, overflow: "hidden" }}>
          <button onClick={function () { setPrintLang("en"); }}
            style={{ padding: "7px 14px", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, background: printLang === "en" ? "#8A70C8" : "#FFFFFF", color: printLang === "en" ? "#fff" : "#374867" }}>
            English
          </button>
          <button onClick={function () { setPrintLang("hi"); }}
            style={{ padding: "7px 14px", border: "none", borderLeft: "1px solid #E8E3D6", cursor: "pointer", fontSize: 11, fontWeight: 700, background: printLang === "hi" ? "#8A70C8" : "#FFFFFF", color: printLang === "hi" ? "#fff" : "#374867" }}>
            हिंदी
          </button>
        </div>
        <button onClick={onClose} style={{ padding: "8px 16px", borderRadius: 8, background: "#FFFFFF", border: "1px solid #E8E3D6", color: "#374867", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{T2("Close")}</button>
        <button onClick={function () { window.print(); }}
          style={{ padding: "8px 16px", borderRadius: 8, background: "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
          🖨 {T2("Print")}
        </button>
      </div>

      <div style={{ padding: "16px 20px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          <div style={{ fontSize: 26, fontWeight: 700 }}>{PT("Service Manpower Plan")}</div>
          <div style={{ textAlign: "right", fontSize: 18, fontWeight: 700 }}>{event.guest || event.name}</div>
        </div>

        <HeaderInfoBox event={event} PT={PT} date={event.date ? prettyDate(event.date) : ''} />

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 5, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span>{PT("Manpower — Planned vs Actual")} <span style={{ fontWeight: 400, color: "#777", textTransform: "none", letterSpacing: 0 }}>· {rows.length} {PT("particulars")}</span></span>
          <span style={{ fontStyle: "italic", fontWeight: 700 }}>{PT("Fill in Actual on-site")}</span>
        </div>
        {rows.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic", marginBottom: 14 }}>{PT("No Service Manpower Baseline is set up for this package's profile yet.")}</div>
        ) : (
          <table className="svcmp-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed", marginBottom: 14 }}>
            <colgroup>
              <col style={{ width: "40%" }} />
              <col style={{ width: "15%" }} /><col style={{ width: "15%" }} />
              <col style={{ width: "15%" }} /><col style={{ width: "15%" }} />
            </colgroup>
            <thead>
              <tr>
                <th rowSpan={2} style={Object.assign({}, thStyle, { textAlign: "left", verticalAlign: "bottom" })}>{PT("Particular")}</th>
                <th colSpan={2} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Planned")}</th>
                <th colSpan={2} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Actual")}</th>
              </tr>
              <tr>
                {SERVICE_MANPOWER_ROLES.map(function (r) {
                  return <th key={"p" + r.key} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT(r.label)}</th>;
                })}
                {SERVICE_MANPOWER_ROLES.map(function (r) {
                  return <th key={"a" + r.key} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT(r.label)}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map(function (row, ri) {
                return (
                  <tr key={row.key} style={{ background: ri % 2 === 1 ? "rgba(0,0,0,.02)" : "transparent" }}>
                    <td style={tdStyle}>{PT(row.label)}</td>
                    <td style={Object.assign({}, tdStyle, { textAlign: "center", fontWeight: 700 })}>{row.waiter}</td>
                    <td style={Object.assign({}, tdStyle, { textAlign: "center", fontWeight: 700 })}>{row.captain}</td>
                    <td style={Object.assign({}, tdStyle, { height: 20 })} />
                    <td style={Object.assign({}, tdStyle, { height: 20 })} />
                  </tr>
                );
              })}
              <tr style={{ background: "#F2F2F2" }}>
                <td style={Object.assign({}, tdStyle, { borderTop: "2px solid #000", fontWeight: 700 })}>{PT("Total")}</td>
                <td style={Object.assign({}, tdStyle, { borderTop: "2px solid #000", textAlign: "center", fontWeight: 700 })}>{totals.waiter}</td>
                <td style={Object.assign({}, tdStyle, { borderTop: "2px solid #000", textAlign: "center", fontWeight: 700 })}>{totals.captain}</td>
                <td style={Object.assign({}, tdStyle, { borderTop: "2px solid #000" })} />
                <td style={Object.assign({}, tdStyle, { borderTop: "2px solid #000" })} />
              </tr>
            </tbody>
          </table>
        )}

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 5 }}>
          {PT("Vendor Requirement")} <span style={{ fontWeight: 400, color: "#777", textTransform: "none", letterSpacing: 0 }}>· {sortedVendors.length} {PT("vendors")}</span>
        </div>
        {sortedVendors.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic" }}>{PT("No vendors set up yet.")}</div>
        ) : (
          <table className="svcmp-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: "40%" }} />
              <col style={{ width: "15%" }} /><col style={{ width: "15%" }} />
              <col style={{ width: "15%" }} /><col style={{ width: "15%" }} />
            </colgroup>
            <thead>
              <tr>
                <th rowSpan={2} style={Object.assign({}, thStyle, { textAlign: "left", verticalAlign: "bottom" })}>{PT("Vendor")}</th>
                <th colSpan={2} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Planned")}</th>
                <th colSpan={2} style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Actual")}</th>
              </tr>
              <tr>
                <th style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Waiter")}</th>
                <th style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Captain")}</th>
                <th style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Waiter")}</th>
                <th style={Object.assign({}, thStyle, { textAlign: "center" })}>{PT("Captain")}</th>
              </tr>
            </thead>
            <tbody>
              {sortedVendors.map(function (v, vi) {
                var req = (reqsForEvent || {})[v.id];
                var plannedW = req && req.planned_waiter != null ? req.planned_waiter : null;
                var plannedC = req && req.planned_captain != null ? req.planned_captain : null;
                return (
                  <tr key={v.id} style={{ background: vi % 2 === 1 ? "rgba(0,0,0,.02)" : "transparent" }}>
                    <td style={tdStyle}>{v.name}</td>
                    <td style={Object.assign({}, tdStyle, { textAlign: "center", fontWeight: 700 })}>{plannedW != null ? plannedW : ""}</td>
                    <td style={Object.assign({}, tdStyle, { textAlign: "center", fontWeight: 700 })}>{plannedC != null ? plannedC : ""}</td>
                    <td style={Object.assign({}, tdStyle, { height: 20 })} />
                    <td style={Object.assign({}, tdStyle, { height: 20 })} />
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>,
    document.body
  );
}
