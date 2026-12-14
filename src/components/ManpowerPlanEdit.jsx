// Ambria FnB — Kitchen Manpower Plan (editable screen)
// The default view the "Manpower Plan" button opens: a table-oriented,
// always-labeled-field editing screen built for actually correcting numbers
// (unlike ManpowerPlanPrint.jsx's print-table, where clicking a cell swaps
// its label out for a bare input — so mid-edit you can't tell what you're
// editing anymore). Same orientation as the print view (one row per
// function, one column per counter) so the two feel like the same report,
// just two different jobs: this one for editing, Print for a clean A4 sheet.
// Shares all data/save/realtime logic with ManpowerPlanPrint via
// useManpowerPlanData — an edit here and an edit there can never disagree.
//
// Deliberately laid out with `table-layout:fixed` + percentage column widths
// (never nowrap/min-width) so it never needs horizontal scrolling, per
// explicit instruction — see useManpowerPlanData.js for the shared logic
// this builds on.
//
// Field/CounterCell/AddLineModal/AdjCell are module-level, not nested inside
// ManpowerPlanEdit -- a component defined inside another component's render
// body gets a fresh function identity every render, so React treats it as a
// different component type at that JSX position and unmounts+remounts it
// instead of just re-rendering, which would blow away focus/cursor position
// in the input on every keystroke. Module scope + explicit props avoids that.
import React from "react";
import { createPortal } from "react-dom";
import { K } from "../utils/theme.js";
import { Icon } from "./KitchenUI.jsx";
import { MANPOWER_COUNTERS, fruitVarietyShort } from "../lib/manpowerPlan.js";
import {
  useManpowerPlanData, subVenueFor, pkgNameFor, sessionLabelFor, DAY_ADJ_ID,
} from "../utils/useManpowerPlanData.js";
import { ManpowerPlanPrint } from "./ManpowerPlanPrint.jsx";

// Outlet gets the most room (venue name, sub-venue, pax, session and
// package all stack in this one column now — see the file header on why
// Pax no longer gets a column of its own). The remaining width splits
// evenly across the 8 counters — this is the one thing that keeps the
// table from ever needing to scroll.
var OUTLET_PCT = 20;
var COUNTER_PCT = (100 - OUTLET_PCT) / MANPOWER_COUNTERS.length;

// A boxed, always-labeled field -- the label is a sibling of the value,
// never swapped out for the input, so what's being edited is never
// ambiguous mid-edit (the exact problem with the print view's cells).
// `onRemove`, when passed, renders a small "x" that deletes this line
// entirely (see CounterCell below for the auto-vs-custom-line distinction)
// -- omitted on the day-level footer fields (Others/Salaried Staff), which
// aren't removable lines at all.
function Field({ label, value, isEditing, overridden, editingValue, onChangeValue, onCommit, onCancelKey, onStart, onRemove }) {
  return (
    <div
      onClick={isEditing ? undefined : onStart}
      style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6,
        background: overridden ? K.warnBg : K.surfaceAlt,
        border: "1px solid " + (overridden ? K.warnBorder : K.lineSoft),
        borderRadius: K.rSm, padding: "4px 8px", cursor: isEditing ? "default" : "pointer",
      }}>
      <span style={{ fontFamily: K.fontBody, fontSize: 10.5, color: overridden ? K.warn : K.textMuted, fontWeight: 600, whiteSpace: "normal", lineHeight: 1.25 }}>
        {label}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
        {isEditing ? (
          <input autoFocus type="number" value={editingValue}
            onClick={function (e) { e.stopPropagation(); }}
            onChange={function (e) { onChangeValue(e.target.value); }}
            onBlur={onCommit}
            onKeyDown={function (e) {
              if (e.key === "Enter") e.target.blur();
              if (e.key === "Escape") { onCancelKey(); e.target.blur(); }
            }}
            style={{ width: 40, fontSize: 13, fontWeight: 700, padding: "2px 4px", borderRadius: 6, border: "1px solid " + K.accentBorder, textAlign: "center", fontFamily: K.fontBody }} />
        ) : (
          <span style={{ fontFamily: K.fontBody, fontSize: 13, fontWeight: 700, color: overridden ? K.warn : K.text }}>
            {value}
          </span>
        )}
        {onRemove && !isEditing && (
          <button type="button" title="Remove this line" onClick={function (e) { e.stopPropagation(); onRemove(); }}
            style={{ border: "none", background: "transparent", color: K.textFaint, cursor: "pointer", fontSize: 13, lineHeight: 1, padding: 0, width: 14, height: 14 }}>
            ×
          </button>
        )}
      </div>
    </div>
  );
}

// `editing`/editing-callbacks are threaded down as plain props (not closures
// over component state) so Field/CounterCell/AdjCell can live at module
// scope -- see the file header for why that matters.
//
// The total is a read-only reference number here, not an editable field --
// the edit screen's job is correcting individual contributors (Tandoor,
// Fulka, ...); the total is just their sum, pinned to the cell's corner
// like the print view's own total badge. A whole-cell override (still
// possible from the Print view) still shows here, just via this badge
// turning amber -- there's no separate edit affordance for it on this screen.
//
// Every line (auto-computed or custom) gets a remove "x" -- see
// useManpowerPlanData.js's removeLine/removeCustomLine for why the two
// behave differently (hide-with-restore vs. delete-outright). A counter
// with any hidden auto lines shows one bulk "Restore" link (no per-line
// restore once a line's Field is gone from the UI); "+ Add" opens
// AddLineModal (below) rather than an inline form -- an inline suggestion
// list inside this narrow ~10%-wide column either overflowed past the cell
// (wrapped chips) or forced single-line truncation on anything longer than
// a few characters, both reported live as broken. A modal gets full width
// to show the list properly, and deliberately shows every known manpower
// type across every counter, not just this one's own -- see
// useManpowerPlanData.js's `allLabels` for why (a Tandoor hand can
// genuinely be added under Chinese on a busy day; the formula's own
// per-counter trigger rules shouldn't gate what a human can manually add).
function CounterCell({ ev, c, cell, editing, isCellEditable, onStart, onChangeValue, onCommit, onCancelKey, onRemoveLine, onRestoreRemoved, onStartAdd }) {
  return (
    <td style={{ border: "1px solid " + K.line, padding: 5, verticalAlign: "top", background: K.surface, position: "relative" }}>
      <span style={{ position: "absolute", top: 4, right: 6, fontFamily: K.fontBody, fontSize: 11, fontWeight: 700, color: cell.overridden ? K.warn : K.textFaint }}>
        {cell.total}{cell.overridden ? "*" : ""}
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingRight: 24 }}>
        {(cell.breakdown || []).filter(function (b) { return b.key != null; }).map(function (b, bi) {
          var isLineEditing = editing && editing.eventId === ev.id && editing.counterKey === c.key && editing.lineKey === b.key;
          return (
            <Field key={b.key != null ? b.key : bi} label={b.label} value={b.headcount} isEditing={isLineEditing} overridden={b.overridden}
              editingValue={isLineEditing ? editing.value : null} onChangeValue={onChangeValue} onCommit={onCommit} onCancelKey={onCancelKey}
              onStart={function () { if (isCellEditable) onStart(ev.id, c.key, b.key, b.headcount, b.kind === "custom"); }}
              onRemove={isCellEditable ? function () { onRemoveLine(ev.id, c.key, b.key, b.kind === "custom"); } : null} />
          );
        })}
        {c.key === "other" && cell.variety && cell.variety.length > 0 && (
          <div style={{ fontFamily: K.fontBody, fontSize: 10, color: K.textFaint, fontStyle: "italic", padding: "0 2px" }}>{cell.variety.map(fruitVarietyShort).join(", ")}</div>
        )}
        {cell.removedCount > 0 && (
          <button type="button" onClick={function () { onRestoreRemoved(ev.id, c.key); }}
            style={{ alignSelf: "flex-start", border: "none", background: "transparent", color: K.brand, fontSize: 10, fontFamily: K.fontBody, cursor: "pointer", padding: 0, textDecoration: "underline" }}>
            Restore removed ({cell.removedCount})
          </button>
        )}
        {isCellEditable && (
          <button type="button" onClick={function () { onStartAdd(ev.id, c.key); }}
            style={{ alignSelf: "flex-start", border: "1px dashed " + K.lineSoft, background: "transparent", color: K.textFaint, fontSize: 10.5, borderRadius: 6, padding: "2px 7px", cursor: "pointer", marginTop: 2 }}>
            + Add
          </button>
        )}
      </div>
    </td>
  );
}

// The "+ Add" flow, as a centered modal rather than an inline form inside
// the narrow counter cell -- full width to list every known manpower type
// (`allLabels`, every counter's trigger-rule + custom labels, deduped)
// without truncating/overflowing, and deliberately NOT narrowed to the
// cell's own counter: reported live that adding a Tandoor-type helper under
// the Chinese column was being silently blocked by that narrowing.
function AddLineModal({ adding, eventLabel, counterLabel, labelOptions, onChangeLabel, onChangeHeadcount, onCommit, onCancel, PT }) {
  if (!adding) return null;
  var typed = (adding.label || "").trim().toLowerCase();
  var matches = (labelOptions || []).filter(function (l) { return !typed || l.toLowerCase().indexOf(typed) !== -1; });
  return createPortal(
    <div onClick={onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(20,20,20,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div onClick={function (e) { e.stopPropagation(); }}
        style={{ background: K.surface, borderRadius: K.rMd, padding: 18, width: 380, maxWidth: "100%", maxHeight: "80vh", display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 12px 40px rgba(0,0,0,.3)" }}>
        <div>
          <div style={{ fontFamily: K.fontDisplay, fontSize: 15, fontWeight: 700, color: K.text }}>{PT("Add a manpower line")}</div>
          <div style={{ fontSize: 11.5, color: K.textMuted, marginTop: 2 }}>{eventLabel} · <strong style={{ color: K.text }}>{counterLabel}</strong></div>
        </div>
        <input autoFocus type="text" placeholder={PT("Pick or type a label…")} value={adding.label}
          onChange={function (e) { onChangeLabel(e.target.value); }}
          onKeyDown={function (e) { if (e.key === "Escape") onCancel(); if (e.key === "Enter" && !matches.length) onCommit(); }}
          style={{ fontSize: 13, padding: "8px 10px", borderRadius: 8, border: "1px solid " + K.accentBorder, fontFamily: K.fontBody }} />
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 3, border: "1px solid " + K.lineSoft, borderRadius: 8, padding: 6, background: K.surfaceAlt }}>
          {matches.length === 0 ? (
            <div style={{ fontSize: 11.5, color: K.textFaint, fontStyle: "italic", padding: "6px 4px" }}>{PT("No matching type — this will be added as a new custom label.")}</div>
          ) : matches.map(function (l) {
            var picked = adding.label === l;
            return (
              <button key={l} type="button" onClick={function () { onChangeLabel(l); }}
                style={{ textAlign: "left", fontSize: 12, padding: "6px 8px", borderRadius: 6, border: "1px solid " + (picked ? K.brand : "transparent"), background: picked ? K.accentSoft : "transparent", color: K.text, cursor: "pointer" }}>
                {l}
              </button>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label style={{ fontSize: 11.5, color: K.textMuted }}>{PT("Headcount")}</label>
          <input type="number" value={adding.headcount}
            onChange={function (e) { onChangeHeadcount(e.target.value); }}
            onKeyDown={function (e) { if (e.key === "Enter") onCommit(); if (e.key === "Escape") onCancel(); }}
            style={{ width: 56, fontSize: 13, padding: "6px 8px", borderRadius: 8, border: "1px solid " + K.accentBorder, textAlign: "center", fontFamily: K.fontBody }} />
        </div>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" onClick={onCancel}
            style={{ border: "1px solid " + K.lineSoft, background: "transparent", color: K.textMuted, borderRadius: K.rPill, padding: "7px 16px", fontSize: 12.5, cursor: "pointer" }}>
            {PT("Cancel")}
          </button>
          <button type="button" onClick={onCommit}
            style={{ border: "none", background: K.brand, color: "#fff", borderRadius: K.rPill, padding: "7px 16px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
            {PT("Add")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function AdjCell({ counterKey, field, label, val, editing, isCellEditable, onStart, onChangeValue, onCommit, onCancelKey }) {
  var isEditingThis = editing && editing.eventId === DAY_ADJ_ID && editing.counterKey === counterKey && editing.lineKey === field;
  return (
    <td style={{ border: "1px solid " + K.line, padding: 5, background: K.surfaceAlt }}>
      <Field label={label} value={val} isEditing={isEditingThis}
        editingValue={isEditingThis ? editing.value : null} onChangeValue={onChangeValue} onCommit={onCommit} onCancelKey={onCancelKey}
        onStart={function () { if (isCellEditable) onStart(DAY_ADJ_ID, counterKey, field, val); }} />
    </td>
  );
}

export function ManpowerPlanEdit({ dateEvs, date, rangeEnd, isRange, onClose, T2 }) {
  var PT = T2 || function (s) { return s; };
  var {
    loading, loadError, rowsByEvent, dayTotal, columnTotals,
    casualNeeded, totalCasualNeeded, dayAdjustments, allLabels,
    saveOverride, saveLineOverride, removeLine, restoreRemovedLines,
    addCustomLine, updateCustomLineHeadcount, removeCustomLine,
    saveAdjustment, dateLabel,
  } = useManpowerPlanData({ dateEvs: dateEvs, date: date, rangeEnd: rangeEnd, isRange: isRange });
  var [editing, setEditing] = React.useState(null); // { eventId, counterKey, lineKey, value, startValue, isCustom }
  var [adding, setAdding] = React.useState(null); // { eventId, counterKey, label, headcount } -- the "+ Add" inline form's state, at most one cell at a time
  var [showPrint, setShowPrint] = React.useState(false);
  var cancelEditRef = React.useRef(false);
  var isCellEditable = !editing && !adding;

  function startEdit(eventId, counterKey, lineKey, headcount, isCustom) {
    cancelEditRef.current = false;
    setEditing({ eventId: eventId, counterKey: counterKey, lineKey: lineKey, value: String(headcount), startValue: String(headcount), isCustom: !!isCustom });
  }
  function changeEditValue(value) {
    setEditing(function (e) { return e ? Object.assign({}, e, { value: value }) : e; });
  }
  function markCancel() { cancelEditRef.current = true; }
  function commitEdit() {
    setEditing(function (e) {
      if (!e) return null;
      if (!cancelEditRef.current && e.value !== e.startValue) {
        if (e.eventId === DAY_ADJ_ID) saveAdjustment(e.counterKey, e.lineKey, e.value);
        else if (e.isCustom) updateCustomLineHeadcount(e.eventId, e.counterKey, e.lineKey, e.value);
        else if (e.lineKey == null) saveOverride(e.eventId, e.counterKey, e.value);
        else saveLineOverride(e.eventId, e.counterKey, e.lineKey, e.value);
      }
      return null;
    });
  }
  function handleRemoveLine(eventId, counterKey, lineKey, isCustom) {
    if (isCustom) removeCustomLine(eventId, counterKey, lineKey);
    else removeLine(eventId, counterKey, lineKey);
  }
  function startAdd(eventId, counterKey) {
    setAdding({ eventId: eventId, counterKey: counterKey, label: "", headcount: "1" });
  }
  function changeAddLabel(label) {
    setAdding(function (a) { return a ? Object.assign({}, a, { label: label }) : a; });
  }
  function changeAddHeadcount(headcount) {
    setAdding(function (a) { return a ? Object.assign({}, a, { headcount: headcount }) : a; });
  }
  function cancelAdd() { setAdding(null); }
  function commitAdd() {
    setAdding(function (a) {
      if (!a) return null;
      var label = (a.label || "").trim();
      var hc = +a.headcount;
      if (label && hc) addCustomLine(a.eventId, a.counterKey, label, hc);
      return null;
    });
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 200, background: K.canvas, overflowY: "auto", fontFamily: K.fontBody }}>
      <div style={{ position: "sticky", top: 0, zIndex: 2, background: K.surface, borderBottom: "1px solid " + K.line, padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ marginRight: "auto" }}>
          <div style={{ fontFamily: K.fontDisplay, fontSize: 20, fontWeight: 600, color: K.text }}>{PT("Manpower Plan")}</div>
          <div style={{ fontSize: 12, color: K.textMuted }}>{dateLabel} · {(dateEvs || []).length} {PT("function(s)")}{!loading && !loadError && <> · {PT("Total manpower")}: <strong style={{ color: K.text }}>{dayTotal}</strong></>}</div>
        </div>
        <button onClick={function () { setShowPrint(true); }} className="kh-rip"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: K.rPill, background: K.surface, color: K.brand, border: "1px solid " + K.brandBorder, cursor: "pointer", fontSize: 12.5, fontWeight: 700 }}>
          <Icon name="fileText" size={14} strokeWidth={2} />{PT("Print")}
        </button>
        <button onClick={onClose}
          style={{ padding: "8px 16px", borderRadius: K.rPill, background: K.brand, color: "#fff", border: "none", cursor: "pointer", fontSize: 12.5, fontWeight: 700 }}>
          {PT("Close")}
        </button>
      </div>

      <div style={{ padding: "16px 20px 40px" }}>
        {loading && <div style={{ fontSize: 12, color: K.textMuted, fontStyle: "italic" }}>{PT("Loading…")}</div>}

        {!loading && loadError && (
          <div style={{ fontSize: 12.5, color: K.danger, background: K.dangerBg, border: "1px solid " + K.dangerBorder, borderRadius: K.rMd, padding: "10px 14px" }}>
            {PT("Could not load the manpower plan data: ")}{loadError}
          </div>
        )}

        {!loading && !loadError && (dateEvs || []).length === 0 && (
          <div style={{ fontSize: 12.5, fontStyle: "italic", color: K.textMuted }}>{PT("No functions on this day.")}</div>
        )}

        {!loading && !loadError && (dateEvs || []).length > 0 && (
          <table style={{ borderCollapse: "collapse", width: "100%", tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: OUTLET_PCT + "%" }} />
              {MANPOWER_COUNTERS.map(function (c) { return <col key={c.key} style={{ width: COUNTER_PCT + "%" }} />; })}
            </colgroup>
            <thead>
              <tr>
                <th style={{ border: "1px solid " + K.line, padding: "8px 10px", background: K.surfaceAlt, textAlign: "left", fontSize: 11, textTransform: "uppercase", letterSpacing: ".3px", color: K.textMuted }}>{PT("Outlet")}</th>
                {MANPOWER_COUNTERS.map(function (c) {
                  return (
                    <th key={c.key} style={{ border: "1px solid " + K.brand, padding: "8px 6px", background: K.brand, color: "#fff", textAlign: "center", fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".3px", lineHeight: 1.25 }}>
                      {PT(c.label)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {(dateEvs || []).map(function (ev) {
                var subVenue = subVenueFor(ev);
                var pkgName = pkgNameFor(ev);
                var meta = [ev.pax ? (ev.pax + " " + PT("pax")) : null, sessionLabelFor(ev) || null].filter(Boolean).join(" · ");
                var row = rowsByEvent[ev.id] || {};
                return (
                  <tr key={ev.id}>
                    <td style={{ border: "1px solid " + K.line, padding: "8px 10px", verticalAlign: "top", background: K.surface }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: K.text }}>{ev.venue || ""}</div>
                      {subVenue && <div style={{ fontSize: 10.5, color: K.textMuted, marginTop: 2 }}>{subVenue}</div>}
                      {meta && <div style={{ fontSize: 10.5, color: K.textMuted, marginTop: 2 }}>{meta}</div>}
                      {pkgName && <div style={{ fontSize: 10.5, color: K.textFaint, marginTop: 2, fontStyle: "italic" }}>{pkgName}</div>}
                    </td>
                    {MANPOWER_COUNTERS.map(function (c) {
                      var cell = row[c.key] || { total: 0, breakdown: [] };
                      return (
                        <CounterCell key={c.key} ev={ev} c={c} cell={cell} editing={editing} isCellEditable={isCellEditable}
                          onStart={startEdit} onChangeValue={changeEditValue} onCommit={commitEdit} onCancelKey={markCancel}
                          onRemoveLine={handleRemoveLine} onRestoreRemoved={restoreRemovedLines} onStartAdd={startAdd} />
                      );
                    })}
                  </tr>
                );
              })}
              <tr>
                <td style={{ border: "1px solid " + K.line, padding: "8px 10px", fontWeight: 700, color: K.text, background: K.surfaceAlt }}>{PT("Total")}</td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid " + K.line, padding: "8px 6px", fontWeight: 700, textAlign: "center", color: K.text, background: K.surfaceAlt }}>{columnTotals[c.key]}</td>;
                })}
              </tr>
              <tr>
                <td style={{ border: "1px solid " + K.line, padding: "8px 10px", fontStyle: "italic", color: K.textMuted, background: K.surfaceAlt }}>{PT("Others (last-minute)")}</td>
                {MANPOWER_COUNTERS.map(function (c) {
                  var val = (dayAdjustments[c.key] && dayAdjustments[c.key].additions) || 0;
                  return (
                    <AdjCell key={c.key} counterKey={c.key} field="additions" label={PT("Others")} val={val} editing={editing} isCellEditable={isCellEditable}
                      onStart={startEdit} onChangeValue={changeEditValue} onCommit={commitEdit} onCancelKey={markCancel} />
                  );
                })}
              </tr>
              <tr>
                <td style={{ border: "1px solid " + K.line, padding: "8px 10px", color: K.text, background: K.surfaceAlt }}>{PT("Salaried Staff")}</td>
                {MANPOWER_COUNTERS.map(function (c) {
                  var val = (dayAdjustments[c.key] && dayAdjustments[c.key].salaried) || 0;
                  return (
                    <AdjCell key={c.key} counterKey={c.key} field="salaried" label={PT("Salaried")} val={val} editing={editing} isCellEditable={isCellEditable}
                      onStart={startEdit} onChangeValue={changeEditValue} onCommit={commitEdit} onCancelKey={markCancel} />
                  );
                })}
              </tr>
              <tr>
                <td style={{ border: "1px solid " + K.line, padding: "8px 10px", fontWeight: 700, color: K.warn, background: K.warnBg }}>
                  {PT("Casual Needed")} <span>({totalCasualNeeded})</span>
                </td>
                {MANPOWER_COUNTERS.map(function (c) {
                  return <td key={c.key} style={{ border: "1px solid " + K.line, padding: "8px 6px", fontWeight: 700, textAlign: "center", color: K.warn, background: K.warnBg }}>{casualNeeded(c.key)}</td>;
                })}
              </tr>
            </tbody>
          </table>
        )}

        <div style={{ fontSize: 11, color: K.textFaint, marginTop: 10, fontStyle: "italic" }}>
          {PT("Click any field to edit it — the label stays put while you type. Click × to remove a line, + Add to add one of your own. Casual Needed = Total + Others − Salaried Staff.")}
        </div>
      </div>

      {showPrint && (
        <ManpowerPlanPrint dateEvs={dateEvs} date={date} rangeEnd={rangeEnd} isRange={isRange}
          onClose={function () { setShowPrint(false); }} T2={T2} autoPrint />
      )}

      {adding && (function () {
        var addingEv = (dateEvs || []).find(function (e) { return e.id === adding.eventId; });
        var addingCounter = MANPOWER_COUNTERS.find(function (c) { return c.key === adding.counterKey; });
        var eventLabel = addingEv ? (addingEv.venue || "") + (subVenueFor(addingEv) ? " — " + subVenueFor(addingEv) : "") : "";
        var counterLabel = addingCounter ? PT(addingCounter.label) : "";
        return (
          <AddLineModal adding={adding} eventLabel={eventLabel} counterLabel={counterLabel} labelOptions={allLabels}
            onChangeLabel={changeAddLabel} onChangeHeadcount={changeAddHeadcount} onCommit={commitAdd} onCancel={cancelAdd} PT={PT} />
        );
      })()}
    </div>,
    document.body
  );
}

export default ManpowerPlanEdit;
