// Ambria FnB — a compact date-range popover for Reports & Analysis.
//
// Same two-click start/end range interaction as Kitchen Hub's own Planning
// calendar (click a start day, click an end day to complete the range; a
// completed range's next click starts a brand-new single day) — written as
// its own small component rather than extracted from KitchenHub.jsx, which
// is an 8.4k-line IIFE with that interaction entangled in Planning-tab-only
// state (planEvId/isCombinedId). A future refactor could pull a shared
// primitive out of both; not attempted here to avoid touching a screen this
// feature has no other reason to change.

import React, { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { K } from '../utils/theme.js';
import { Icon } from './KitchenUI.jsx';
import { localDateStr } from '../utils/helpers.js';

var WD_SHORT = ["S", "M", "T", "W", "T", "F", "S"];
var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

var POPOVER_WIDTH = 290;
// A rough worst-case height (presets row + month nav + a 6-row grid + the
// footer) used only to decide whether the popover fits below the button —
// an overestimate is harmless here, it just flips to "open above" a little
// more eagerly than strictly necessary.
var POPOVER_EST_HEIGHT = 420;

function fmtShort(iso) {
  if (!iso) return "";
  var p = iso.split("-");
  var d = new Date(+p[0], (+p[1]) - 1, +p[2]);
  return d.getDate() + " " + MONTHS[d.getMonth()].slice(0, 3) + " " + d.getFullYear();
}

function addDays(iso, n) {
  var p = iso.split("-");
  var d = new Date(+p[0], (+p[1]) - 1, +p[2]);
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

function monthGrid(viewYear, viewMonth) {
  var first = new Date(viewYear, viewMonth, 1);
  var startOffset = first.getDay();
  var daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  var cells = [];
  for (var i = 0; i < startOffset; i++) cells.push(null);
  for (var d = 1; d <= daysInMonth; d++) cells.push(localDateStr(new Date(viewYear, viewMonth, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

// value: { from, to } (both YYYY-MM-DD). onChange({from,to}).
// align: 'left' (default) anchors the popover's left edge under the button,
// opening rightward; 'right' anchors its right edge instead, opening
// leftward — for a button placed at the right edge of a panel header
// (Plates per package / FY section-churn panels), where opening rightward
// would run the fixed-290px popover off-screen.
export function ReportDateRangeCalendar({ value, onChange, T2, align = 'left' }) {
  var t = T2 || function (s) { return s; };
  var [open, setOpen] = useState(false);
  var [pos, setPos] = useState(null);
  var btnRef = useRef(null);
  var popRef = useRef(null);
  var today = localDateStr(new Date());
  var initial = (value && value.from) ? value.from : today;
  var ip = initial.split("-");
  var [viewYear, setViewYear] = useState(+ip[0]);
  var [viewMonth, setViewMonth] = useState((+ip[1]) - 1);
  // Local in-progress pick, committed to `value` only once the range is
  // complete (two clicks) — lets the popover show a highlighted start day
  // before the end day is chosen.
  var [pickStart, setPickStart] = useState(null);

  // Portalled to document.body and positioned from the button's own
  // getBoundingClientRect(), not a plain position:absolute child of the
  // button — KPanel's root wrapper sets overflow:hidden (to clip its own
  // corner watermark art), which silently clipped this popover's lower rows
  // the moment a panel got short enough for the popover's height to exceed
  // the panel's remaining space. Same fix already used for the date picker
  // in StoreModule.jsx and the floating menu in DishSectionsEditor.jsx.
  useEffect(function () {
    if (!open) return undefined;
    function place() {
      if (!btnRef.current) return;
      var r = btnRef.current.getBoundingClientRect();
      var below = window.innerHeight - r.bottom > POPOVER_EST_HEIGHT + 12;
      var next = below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 };
      // Clamp inside the viewport: on a phone a right-anchored popover under a
      // mid-screen button would otherwise start off the left edge.
      // width is the content box; padding 14 + border 1 each side add 30px.
      var w = Math.min(POPOVER_WIDTH, window.innerWidth - 16 - 30);
      var outer = w + 30;
      var left = align === 'right' ? r.right - outer : r.left;
      next.left = Math.max(8, Math.min(left, window.innerWidth - outer - 8));
      next.width = w;
      setPos(next);
    }
    place();
    function onDocMouseDown(e) {
      if (btnRef.current && btnRef.current.contains(e.target)) return;
      if (popRef.current && popRef.current.contains(e.target)) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return function () {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, align]);

  var cells = useMemo(function () { return monthGrid(viewYear, viewMonth); }, [viewYear, viewMonth]);

  function prevMonth() { var m = viewMonth - 1; if (m < 0) { setViewMonth(11); setViewYear(viewYear - 1); } else setViewMonth(m); }
  function nextMonth() { var m = viewMonth + 1; if (m > 11) { setViewMonth(0); setViewYear(viewYear + 1); } else setViewMonth(m); }

  function pick(dt) {
    if (!dt) return;
    if (pickStart && !((value && value.from === pickStart && value.to && value.to !== pickStart))) {
      var from = dt < pickStart ? dt : pickStart;
      var to = dt < pickStart ? pickStart : dt;
      onChange({ from: from, to: to });
      setPickStart(null);
      setOpen(false);
      return;
    }
    setPickStart(dt);
    onChange({ from: dt, to: dt });
  }

  function applyPreset(key) {
    var now = new Date();
    if (key === 'thisMonth') {
      var fy = now.getFullYear(), fm = now.getMonth();
      onChange({ from: localDateStr(new Date(fy, fm, 1)), to: localDateStr(new Date(fy, fm + 1, 0)) });
    } else if (key === 'last30') {
      onChange({ from: addDays(today, -30), to: today });
    } else if (key === 'next30') {
      onChange({ from: today, to: addDays(today, 30) });
    } else if (key === 'thisFY') {
      var y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      onChange({ from: localDateStr(new Date(y, 3, 1)), to: localDateStr(new Date(y + 1, 2, 31)) });
    }
    setPickStart(null);
    setOpen(false);
  }

  var label = (value && value.from && value.to)
    ? (value.from === value.to ? fmtShort(value.from) : fmtShort(value.from) + ' – ' + fmtShort(value.to))
    : t('All dates');

  return (
    <div style={{ position: "relative" }}>
      <button ref={btnRef} onClick={function () { setOpen(!open); }}
        style={{ display: "flex", alignItems: "center", gap: 7, padding: "8px 11px", borderRadius: 8,
          border: "1px solid " + K.lineStrong, background: K.surfaceAlt, color: K.text,
          fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: K.fontBody, whiteSpace: "nowrap" }}>
        <Icon name="calendar" size={14} strokeWidth={1.9} />{label}
        <Icon name="chevronD" size={13} strokeWidth={2} />
      </button>
      {open && pos && createPortal(
        <div ref={popRef} style={Object.assign({ position: "fixed", zIndex: 9500,
          background: K.surface, border: "1px solid " + K.line, borderRadius: 14, boxShadow: K.shadowLift,
          padding: 14, width: POPOVER_WIDTH }, pos)}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            {[['thisMonth', 'This month'], ['last30', 'Last 30 days'], ['next30', 'Next 30 days'], ['thisFY', 'This FY']].map(function (p) {
              return <button key={p[0]} onClick={function () { applyPreset(p[0]); }}
                style={{ padding: "5px 10px", borderRadius: 999, border: "1px solid " + K.line, background: K.surfaceAlt,
                  color: K.textBody, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>{t(p[1])}</button>;
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <button className="kh-calnav" onClick={prevMonth}
              style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronL" size={14} />
            </button>
            <div style={{ fontSize: 13, fontWeight: 700, color: K.text }}>{MONTHS[viewMonth]} {viewYear}</div>
            <button className="kh-calnav" onClick={nextMonth}
              style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronR" size={14} />
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, marginBottom: 4 }}>
            {WD_SHORT.map(function (w, i) { return <div key={i} style={{ textAlign: "center", fontSize: 10, fontWeight: 700, color: K.textFaint }}>{w}</div>; })}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 }}>
            {cells.map(function (dt, i) {
              var isToday = dt === today;
              var isStart = value && dt === value.from;
              var isEnd = value && dt === value.to && value.to !== value.from;
              var isInRange = !!(value && value.from && value.to && dt && dt > value.from && dt < value.to);
              var isSel = isStart || isEnd;
              return (
                <div key={i} className={dt ? "kh-calcell" : undefined} onClick={function () { pick(dt); }}
                  style={{ aspectRatio: "1", display: "flex", alignItems: "center", justifyContent: "center",
                    borderRadius: 8, cursor: dt ? "pointer" : "default", fontSize: 12.5, fontVariantNumeric: "tabular-nums",
                    fontWeight: isSel || isToday ? 700 : 500,
                    background: isSel ? K.sageSel : isInRange ? K.sageBg : "transparent",
                    border: isToday ? "1px solid " + K.goldSoft : "1px solid transparent",
                    color: isSel ? K.sageText : dt ? K.textBody : "transparent" }}>
                  {dt ? +dt.split("-")[2] : ""}
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTop: "1px solid " + K.lineSoft }}>
            <button onClick={function () { onChange({ from: null, to: null }); setPickStart(null); }}
              style={{ fontSize: 11.5, fontWeight: 600, color: K.textMuted, background: "transparent", border: "none", cursor: "pointer" }}>{t('All dates')}</button>
            <button onClick={function () { setOpen(false); }}
              style={{ fontSize: 11.5, fontWeight: 700, color: K.brand, background: "transparent", border: "none", cursor: "pointer" }}>{t('Done')}</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
