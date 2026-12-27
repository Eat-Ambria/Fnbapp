// Ambria FnB — Service Manpower Plan print page: page 1 of the Service dept's
// unified function print (see MenuSectionChecklistPrint.jsx, which renders
// this first, then the 6 Menu-by-Section pages after it — one print, one
// button, not two separate overlays). Black-and-white only, no tints.
//
// Takes `plan`/`vendors`/`reqsForEvent` as props rather than re-fetching —
// both are already computed by DeptView.jsx's own render for the selected
// function (sel.plan, svcVendors, vendorReqs), same reasoning
// DayDishSheetPrint.jsx gives for taking its grouping data as props.
//
// Actual columns are always blank on paper (pen-fillable), even for a
// function that already has digital actuals recorded on-screen — this sheet
// is meant to travel to the venue, not mirror whatever's already in the app.
// Vendor Planned cells show the real per-event planned count when one has
// been entered (reqsForEvent[vendor.id]), and stay blank otherwise — a vendor
// with no row isn't necessarily "0 required", just not decided yet.
import React from "react";
import { SERVICE_MANPOWER_ROLES } from "../lib/serviceManpowerPlan.js";
import { subVenueFor, sessionLabelFor } from "../utils/useManpowerPlanData.js";
import { time12 } from "../utils/helpers.js";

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
function HeaderInfoBox({ event, PT, date, functionStartTime }) {
  // Prefer the FP's own declared "Function start" (event_function_plans.
  // function_start_time, already "07:00 PM"-formatted) over the raw
  // events.time column — the latter is just a coarse time entered at
  // booking and can go stale once the real Function Plan is filled in, so
  // showing it here could contradict the Menu-by-Section pages that follow
  // (their own timings are all computed off this same FP field).
  var functionTime = functionStartTime || (event.time ? time12(event.time) : "");
  var cellsRaw = [
    { label: "Sub-Venue", value: PT(subVenueFor(event)), wide: true },
    { label: "Venue", value: PT(event.venue || ""), wide: true },
    { label: "Session", value: PT(sessionLabelFor(event)) },
    { label: "Date", value: date },
    { label: "Pax", value: event.pax },
    { label: "Function Time", value: functionTime },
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

// `PT` (the print-language translator) is passed in from the caller's own
// English/हिंदी toggle state — this page has no language control of its own,
// since it's just the first page of MenuSectionChecklistPrint's single print.
export function ServiceManpowerPlanPage({ event, plan, vendors, reqsForEvent, PT, functionStartTime }) {
  var rows = (plan && plan.rows) || [];
  var totals = (plan && plan.totals) || { waiter: 0, captain: 0 };
  var sortedVendors = (vendors || []).slice().sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });

  return (
    <div className="mscp-page" style={{ padding: "16px 20px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif", minHeight: "70vh" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        <div style={{ fontSize: 26, fontWeight: 700 }}>{PT("Service Manpower Plan")}</div>
        <div style={{ textAlign: "right", fontSize: 18, fontWeight: 700 }}>{event.guest || event.name}</div>
      </div>

      <HeaderInfoBox event={event} PT={PT} date={event.date ? prettyDate(event.date) : ''} functionStartTime={functionStartTime} />

      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 5, display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span>{PT("Manpower — Planned vs Actual")} <span style={{ fontWeight: 400, color: "#777", textTransform: "none", letterSpacing: 0 }}>· {rows.length} {PT("particulars")}</span></span>
        <span style={{ fontStyle: "italic", fontWeight: 700 }}>{PT("Fill in Actual on-site")}</span>
      </div>
      {rows.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic", marginBottom: 14 }}>{PT("No Service Manpower Baseline is set up for this package's profile yet.")}</div>
      ) : (
        <table className="mscp-plain-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed", marginBottom: 14 }}>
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
        <table className="mscp-plain-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed" }}>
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
  );
}
