// Ambria FnB — printable "Menu by Section" sheet: one of the 6 fixed
// buckets (src/lib/serviceMenuCategories.js) per page, each page showing
// that function's actual menu items in the bucket plus its standing
// reminders. Sources its data/compute from useMenuSectionCategoryData.js
// (also shared by MenuSectionCategoryConfig.jsx's admin masters editor).
// Overlay + @page CSS modeled directly on ManpowerPlanPrint.jsx.
import React from "react";
import { createPortal } from "react-dom";
import { T } from "../data/translations.js";
import { dishLabel } from "../data/recipeData.js";
import { MENU_CATEGORIES } from "../lib/serviceMenuCategories.js";
import { useMenuSectionCategoryData, buildHeaderInfo } from "../utils/useMenuSectionCategoryData.js";
import { ServiceManpowerPlanPage } from "./ServiceManpowerPrint.jsx";

// Pass Around Snacks is the one category whose own print page is a hand-
// filled paper form, not a read-only list — see PassAroundRotationTable's
// own comment for why. ROTATION_COUNT is a fixed print-form width (not an
// admin setting): 10 columns is the most that still leaves real room for
// both long dish names and a pen-sized tick box on an A4 portrait page.
var PASS_AROUND_KEY = 'pass_around_snacks';
var ROTATION_COUNT = 10;

// events.date is a plain "YYYY-MM-DD" string — formatted the same way
// DayDishSheetPrint.jsx's own prettyDate does, minus the weekday (this is a
// small header subtitle, not a full day-sheet date line).
function prettyDate(d) {
  try {
    var dp = String(d).split('-');
    var dObj = new Date(+dp[0], (+dp[1]) - 1, +dp[2]);
    return dObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) { return d || ''; }
}

// The bordered "critical info" header box — same big-bold-value-over-
// small-caps-label cell treatment FunctionPlanPrintView.jsx and
// DayDishSheetPrint.jsx already use for the facts a reader must not miss.
// Sub-Venue gets the most room: on a multi-lawn property it's the costliest
// thing for a server to get wrong. Any cell whose value is empty (no
// sub-venue on record, no session on this contract, ...) is dropped rather
// than printed as "—"/"N/A".
function HeaderInfoBox({ info, PT, date }) {
  // Sub-Venue/Venue/Session are real admin-entered names/labels, not just
  // translator-chrome strings — translations.js already carries Hindi forms
  // for every real venue, sub-venue and session value this app uses
  // (same PT(venue)/PT(session) convention DayDishSheetPrint.jsx's own
  // sessionLabelFor call site uses), so these go through PT() too, not just
  // the cell LABELS. Pax is a plain number, `date` is already a formatted
  // "21 Dec 2026"-style string (see prettyDate's own call site), and the
  // Live By/Function time is a clock string ("7:00 PM") — none of these
  // three are ever translated anywhere in this app, so all stay as-is.
  var cellsRaw = [
    { label: "Sub-Venue", value: PT(info.subVenue), wide: true },
    { label: "Venue", value: PT(info.venue) },
    { label: "Session", value: PT(info.session) },
    { label: "Date", value: date },
    { label: "Pax", value: info.pax },
    { label: info.liveByLabel, value: info.liveByValue },
  ].filter(function (c) { return c.value; });
  if (cellsRaw.length === 0) return null;
  return (
    <div style={{ border: "2px solid #000", display: "flex", marginBottom: 12 }}>
      {cellsRaw.map(function (c, i) {
        return (
          <div key={c.label} style={{ flex: c.wide ? 1.8 : 1, minWidth: 0, padding: "4px 10px 3px", borderRight: i === cellsRaw.length - 1 ? "none" : "1px solid #000" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.value}</div>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: .4, color: "#555", marginTop: 1, textTransform: "uppercase" }}>{PT(c.label)}</div>
          </div>
        );
      })}
    </div>
  );
}

// Pass Around Snacks' own print page: NOT a read-only summary like every
// other category — a blank hand-filled tally sheet a service captain
// carries on the floor and ticks (in pen) as each tray does another lap of
// the guests, so Ambria can later see how many rounds of each snack a real
// event actually used. Rows are the SAME section-grouped dishes the normal
// "On the menu" list already shows (byCategory[cat.key]'s own groups/order —
// not re-derived here); the only new content is a fixed grid of blank,
// bordered cells, one column per rotation number. Never a checkbox input or
// a ☐ glyph — there is no on-screen interaction here, only a printed box
// meant for a pen.
function PassAroundRotationTable({ groups, PT, printLang }) {
  var rots = [];
  for (var i = 1; i <= ROTATION_COUNT; i++) rots.push(i);
  var cellStyle = { border: "1px solid #000" };
  var thStyle = { border: "1px solid #000", padding: "5px 6px", background: "#F0EEE7", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3 };
  return (
    <table className="mscp-rot-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed" }}>
      <colgroup>
        <col style={{ width: "38%" }} />
        {rots.map(function (n) { return <col key={n} style={{ width: (62 / ROTATION_COUNT) + "%" }} />; })}
      </colgroup>
      <thead>
        <tr>
          <th rowSpan={2} style={Object.assign({}, thStyle, { textAlign: "left", verticalAlign: "bottom", padding: "5px 10px" })}>{PT("Item")}</th>
          <th colSpan={ROTATION_COUNT} style={Object.assign({}, thStyle, { textAlign: "left", padding: "5px 10px" })}>{PT("Rotation")} →</th>
        </tr>
        <tr>
          {rots.map(function (n) { return <th key={n} style={Object.assign({}, thStyle, { textAlign: "center", fontSize: 12 })}>{n}</th>; })}
        </tr>
      </thead>
      {groups.map(function (g) {
        return (
          <tbody key={g.sectionId}>
            <tr>
              <td colSpan={ROTATION_COUNT + 1} style={Object.assign({}, cellStyle, { borderTop: "1.5px solid #000", background: "#F0EEE7", padding: "5px 10px" })}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3 }}>
                    {PT(g.label)} <span style={{ fontWeight: 400, color: "#777", textTransform: "none", letterSpacing: 0 }}>· {g.dishes.length}</span>
                  </span>
                  {g.hasTime && <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0 }}>⏱ {g.time}</span>}
                </div>
              </td>
            </tr>
            {g.dishes.map(function (d) {
              return (
                <tr key={d}>
                  <td style={Object.assign({}, cellStyle, { height: 32, padding: "4px 10px", fontSize: 14, lineHeight: 1.3, wordBreak: "break-word" })}>{dishLabel(d, printLang)}</td>
                  {rots.map(function (n) { return <td key={n} style={cellStyle} />; })}
                </tr>
              );
            })}
          </tbody>
        );
      })}
    </table>
  );
}

export function MenuSectionChecklistPrint({ event, onClose, lang, plan, vendors, reqsForEvent }) {
  // The app chrome (Close/Print, the title bar) follows whichever language
  // the screen that opened this is already in; the PRINTED page content is a
  // separate, explicit choice — same reasoning DayDishSheetPrint.jsx's own
  // printLang gives: the service team may want to hand a Hindi copy to staff
  // regardless of which language the tablet that opened this print happens
  // to be set to. Defaults to English, picked per print.
  var T2 = function (s) { return T(s, lang || "en"); };
  var [printLang, setPrintLang] = React.useState("en");
  var PT = function (s) { return T(s, printLang); };
  var { loading, err, byCategory, reminders, functionStartTime } = useMenuSectionCategoryData(event);

  // Browsers suggest document.title as the filename for "Print → Save as
  // PDF" — same lever FunctionPlanPrintView.jsx's own pdfNameParts uses, same
  // field order the Service team asked for here (function, date, venue).
  var pdfNameParts = [event && (event.guest || event.name), event && event.date, event && event.venue, 'Service']
    .filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '-').trim();
  React.useEffect(function () {
    var prevTitle = document.title;
    document.title = pdfNameParts;
    return function () { document.title = prevTitle; };
  }, [pdfNameParts]);

  if (!event) return null;

  return createPortal(
    <div className="mscp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@page { size: A4 portrait; margin: 14mm; } @media print { body * { visibility: hidden !important; } .mscp-print-root, .mscp-print-root * { visibility: visible !important; } .mscp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .mscp-no-print { display: none !important; } .mscp-page + .mscp-page { page-break-before: always; } table.mscp-rot-table { page-break-inside: auto; } table.mscp-rot-table thead { display: table-header-group; } table.mscp-rot-table tr { page-break-inside: avoid; break-inside: avoid; } table.mscp-rot-table tbody { break-inside: avoid; } table.mscp-plain-table { page-break-inside: auto; } table.mscp-plain-table thead { display: table-header-group; } table.mscp-plain-table tr { page-break-inside: avoid; break-inside: avoid; } }"}</style>
      <div className="mscp-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: "#FAF9F4", borderBottom: "1px solid #E8E3D6", padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        <div style={{ marginRight: "auto", fontSize: 12, color: "#374867", fontWeight: 600 }}>{T2("Menu by Section")} — {event.guest || event.name}</div>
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
        <button onClick={function () { window.print(); }} disabled={loading || !!err}
          style={{ padding: "8px 16px", borderRadius: 8, background: (loading || err) ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: (loading || err) ? "not-allowed" : "pointer" }}>
          🖨 {T2("Print")}
        </button>
      </div>

      {loading && <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#555", fontStyle: "italic" }}>{T2("Loading…")}</div>}
      {!loading && err && <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#B42318" }}>{T2("Could not load: ")}{err}</div>}

      {/* Manpower Plan is page 1 of this same print — not a separate
          button/overlay — whenever the caller passes manpower data in
          (currently only DeptView's Service dept does). vendors !== undefined
          is the guard, since an empty array is still a real "no vendors yet"
          state worth printing, unlike undefined (caller didn't pass any).
          Renders regardless of the category-data fetch's own loading/err
          state below — plan/vendors/reqsForEvent all come from the caller as
          props, not from that fetch, so an unrelated category-data failure
          shouldn't hide this page too. functionStartTime is simply '' until
          that fetch resolves, which HeaderInfoBox already falls back on. */}
      {vendors !== undefined && (
        <ServiceManpowerPlanPage event={event} plan={plan} vendors={vendors} reqsForEvent={reqsForEvent} PT={PT} functionStartTime={functionStartTime} />
      )}

      {/* A category with nothing on the menu AND no standing reminders has
          nothing to print — skip its page entirely rather than hand over a
          page that's just the two "Nothing..."/"No reminders..." fallback
          lines. A category with reminders but no menu items still prints
          (it's not blank, just menu-less), same the other way round. */}
      {!loading && !err && (function () {
        var printable = MENU_CATEGORIES.filter(function (cat) {
          return (byCategory[cat.key] || []).length > 0 || (reminders[cat.key] || []).length > 0;
        });
        if (printable.length === 0) {
          return <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#777", fontStyle: "italic" }}>{T2("Nothing to print yet — no menu items or reminders for any section.")}</div>;
        }
        return printable.map(function (cat) {
          var groups = byCategory[cat.key] || [];
          var rem = reminders[cat.key] || [];
          var info = buildHeaderInfo(event, groups, functionStartTime);
          return (
          <div key={cat.key} className="mscp-page" style={{ padding: "16px 20px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif", minHeight: "70vh" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div style={{ fontSize: 30, fontWeight: 700 }}>{PT(cat.label)}</div>
              {/* Venue + date now live as their own cells in the info grid
                  below (Venue already did; Date is new) — repeating them
                  here was pure duplication. Dropping that line frees this
                  corner for just the guest name, enlarged so a service
                  captain recognizes the function at a glance. */}
              <div style={{ textAlign: "right", fontSize: 20, fontWeight: 700, color: "#000" }}>{event.guest || event.name}</div>
            </div>

            <HeaderInfoBox info={info} PT={PT} date={event.date ? prettyDate(event.date) : ''} />

            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 8 }}>{PT("On the menu")}</div>
              {groups.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic" }}>{PT("Nothing on this function's menu for this section.")}</div>
              ) : cat.key === PASS_AROUND_KEY ? (
                <PassAroundRotationTable groups={groups} PT={PT} printLang={printLang} />
              ) : (
                <div style={{ columnCount: 2, columnGap: 28, WebkitColumnCount: 2, WebkitColumnGap: 28 }}>
                  {groups.map(function (g) {
                    return (
                      <div key={g.sectionId} style={{ breakInside: "avoid", WebkitColumnBreakInside: "avoid", marginBottom: 14 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, borderBottom: "1px solid #000", paddingBottom: 3, marginBottom: 6 }}>
                          <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3 }}>
                            {PT(g.label)} <span style={{ fontWeight: 400, color: "#777", textTransform: "none", letterSpacing: 0 }}>· {g.dishes.length}</span>
                          </span>
                          {g.hasTime && <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0 }}>⏱ {g.time}</span>}
                        </div>
                        <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13, lineHeight: 1.6 }}>
                          {g.dishes.map(function (d) { return <li key={d}>{dishLabel(d, printLang)}</li>; })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* breakInside/pageBreakInside avoid: without this, a reminder
                list that doesn't fully fit in the space left on the page
                gets fragmented by the browser's print pagination — its
                border only wraps the portion on the current page and the
                remaining items render unboxed below the page-break gap
                (the exact bug a live render surfaced). Forcing the whole
                box to move to the next page as a unit when it doesn't fit
                is the fix; it only gives up and fragments anyway if the
                box alone is taller than a full page, which a short
                checklist never is. */}
            <div style={{ border: "1px solid #000", padding: "10px 14px 12px", breakInside: "avoid", pageBreakInside: "avoid" }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 8 }}>{PT("Keep in mind")}</div>
              {rem.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic" }}>{PT("No reminders set for this section yet.")}</div>
              ) : (function () {
                var singleRem = rem.filter(function (r) { return !r.multiCheck; });
                var multiRem = rem.filter(function (r) { return r.multiCheck; });
                // No multi-check items on this section's list — print exactly
                // as before (plain list, no sub-headings) rather than adding
                // visual clutter to a bucket that's never used the feature.
                if (multiRem.length === 0) {
                  return (
                    <ul style={{ margin: 0, padding: 0, listStyle: "none", columnCount: 2, columnGap: 28, WebkitColumnCount: 2, WebkitColumnGap: 28 }}>
                      {singleRem.map(function (r, i) {
                        return (
                          <li key={i} style={{ breakInside: "avoid", WebkitColumnBreakInside: "avoid", display: "flex", alignItems: "flex-start", gap: 8, fontSize: 16, lineHeight: 1.5, marginBottom: 9 }}>
                            <span style={{ fontSize: 19, lineHeight: 1, flexShrink: 0 }}>☐</span>
                            <span>{r.label}</span>
                          </li>
                        );
                      })}
                    </ul>
                  );
                }
                var thStyle = { border: "1px solid #000", padding: "5px 8px", background: "#F0EEE7", fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3, textAlign: "center" };
                var tdStyle = { border: "1px solid #000", padding: "6px 8px" };
                return (
                  <div>
                    {singleRem.length > 0 && (
                      <div style={{ marginBottom: 14 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3, color: "#777", marginBottom: 6 }}>{PT("Check Once")}</div>
                        <ul style={{ margin: 0, padding: 0, listStyle: "none", columnCount: 2, columnGap: 28, WebkitColumnCount: 2, WebkitColumnGap: 28 }}>
                          {singleRem.map(function (r, i) {
                            return (
                              <li key={i} style={{ breakInside: "avoid", WebkitColumnBreakInside: "avoid", display: "flex", alignItems: "flex-start", gap: 8, fontSize: 16, lineHeight: 1.5, marginBottom: 9 }}>
                                <span style={{ fontSize: 19, lineHeight: 1, flexShrink: 0 }}>☐</span>
                                <span>{r.label}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: .3, color: "#777", marginBottom: 6 }}>{PT("Check 3 Times — Before, During & After Service")}</div>
                      <table className="mscp-plain-table" style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed" }}>
                        <colgroup>
                          <col style={{ width: "46%" }} />
                          <col style={{ width: (54 / 3) + "%" }} />
                          <col style={{ width: (54 / 3) + "%" }} />
                          <col style={{ width: (54 / 3) + "%" }} />
                        </colgroup>
                        <thead>
                          <tr>
                            <th style={Object.assign({}, thStyle, { textAlign: "left" })}>{PT("Item")}</th>
                            <th style={thStyle}>{PT("Before Service")}</th>
                            <th style={thStyle}>{PT("During Service")}</th>
                            <th style={thStyle}>{PT("After Service")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {multiRem.map(function (r, i) {
                            return (
                              <tr key={i}>
                                <td style={Object.assign({}, tdStyle, { fontSize: 14 })}>{r.label}</td>
                                <td style={Object.assign({}, tdStyle, { textAlign: "center", fontSize: 18 })}>☐</td>
                                <td style={Object.assign({}, tdStyle, { textAlign: "center", fontSize: 18 })}>☐</td>
                                <td style={Object.assign({}, tdStyle, { textAlign: "center", fontSize: 18 })}>☐</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
          );
        });
      })()}
    </div>,
    document.body
  );
}
