// Ambria FnB — a styled single-choice dropdown for Reports & Analysis filters.
//
// Replaces the browser's native <select> (whose open list cannot be styled
// and rendered as a plain OS menu) with a trigger button that matches
// ReportDateRangeCalendar's, plus a portalled list: optional search, a tick
// on the current choice, hover / keyboard highlight. Behaviour is the same
// as the select it replaces: one value, onChange(value), "all" = no filter.
//
// Portalled to document.body and positioned from the trigger's
// getBoundingClientRect() for the same reason as the date popover: KPanel's
// root sets overflow:hidden, which would clip an absolutely positioned list.

import React, { useState, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { K } from '../utils/theme.js';
import { Icon } from './KitchenUI.jsx';

var LIST_MAX_H = 300;
// Search box shows once the list is long enough that scanning by eye is slow.
var SEARCH_MIN = 8;

// Touch screens: taller rows for a finger, and no auto-focus on the search box
// (focusing it would pop the on-screen keyboard the moment the list opens).
function isCoarse() {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
}

// options: [{ value, label }]. value === 'all' means "no filter".
export function ReportSelect({ value, onChange, options, allLabel, icon, T2, ariaLabel }) {
  var t = T2 || function (s) { return s; };
  var [open, setOpen] = useState(false);
  var [pos, setPos] = useState(null);
  var [query, setQuery] = useState('');
  var [hi, setHi] = useState(0);
  var btnRef = useRef(null);
  var popRef = useRef(null);
  var listRef = useRef(null);
  var searchRef = useRef(null);

  var all = useMemo(function () {
    return [{ value: 'all', label: allLabel }].concat(options || []);
  }, [options, allLabel]);
  var showSearch = (options || []).length >= SEARCH_MIN;
  var shown = useMemo(function () {
    var q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(function (o) { return o.value !== 'all' && String(o.label).toLowerCase().indexOf(q) !== -1; });
  }, [all, query]);

  var rowH = isCoarse() ? 42 : 34;
  var current = all.find(function (o) { return o.value === value; });
  var isActive = value !== 'all' && !!current;
  var label = current ? current.label : allLabel;

  function openList() {
    var idx = all.findIndex(function (o) { return o.value === value; });
    setQuery('');
    setHi(idx < 0 ? 0 : idx);
    setOpen(true);
  }
  function close(refocus) {
    setOpen(false);
    if (refocus && btnRef.current) btnRef.current.focus();
  }
  function choose(o) {
    if (!o) return;
    onChange(o.value);
    close(true);
  }

  useEffect(function () {
    if (!open) return undefined;
    function place() {
      if (!btnRef.current) return;
      var r = btnRef.current.getBoundingClientRect();
      var w = Math.min(Math.max(r.width, 240), 320, window.innerWidth - 16);
      var estH = LIST_MAX_H + (showSearch ? 52 : 0) + 12;
      var below = window.innerHeight - r.bottom > estH + 12 || r.top < estH + 12;
      var next = below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 };
      next.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      next.width = w;
      setPos(next);
    }
    place();
    function onDocDown(e) {
      if (btnRef.current && btnRef.current.contains(e.target)) return;
      if (popRef.current && popRef.current.contains(e.target)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return function () {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, showSearch]);

  // focus the search (or the list) once the popover is on screen
  useEffect(function () {
    if (!open || !pos) return;
    if (showSearch && searchRef.current && !isCoarse()) searchRef.current.focus();
    else if (listRef.current) listRef.current.focus();
  }, [open, pos, showSearch]);

  // keep the highlighted row in view while arrowing through a long list
  useEffect(function () {
    if (!open || !listRef.current) return;
    var el = listRef.current.querySelector('[data-i="' + hi + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(function (h) { return Math.min(h + 1, shown.length - 1); }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(function (h) { return Math.max(h - 1, 0); }); }
    else if (e.key === 'Home') { e.preventDefault(); setHi(0); }
    else if (e.key === 'End') { e.preventDefault(); setHi(shown.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[hi]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') { setOpen(false); }
  }

  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <button ref={btnRef} type="button" className="rs-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        onClick={function () { if (open) close(false); else openList(); }}
        onKeyDown={function (e) { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); openList(); } }}
        style={{ display: "flex", alignItems: "center", gap: 7, maxWidth: 260, padding: "8px 10px 8px 11px", borderRadius: 8,
          border: "1px solid " + (isActive ? K.accentBorder : (open ? K.accent : K.lineStrong)),
          background: isActive ? K.accentSoft : K.surfaceAlt, color: isActive ? K.accent : K.text,
          boxShadow: open ? "0 0 0 3px " + K.accentSoft : "none",
          fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: K.fontBody, whiteSpace: "nowrap", transition: "border-color .12s, box-shadow .12s" }}>
        {icon && <span style={{ display: "flex", color: isActive ? K.accent : K.textMuted, flexShrink: 0 }}><Icon name={icon} size={14} strokeWidth={1.9} /></span>}
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{label}</span>
        <span style={{ display: "flex", marginLeft: 2, color: isActive ? K.accent : K.textMuted, flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>
          <Icon name="chevronD" size={13} strokeWidth={2} />
        </span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} onKeyDown={onKey} style={Object.assign({ position: "fixed", zIndex: 9500,
          background: K.surface, border: "1px solid " + K.line, borderRadius: 12, boxShadow: K.shadowLift,
          padding: 6, boxSizing: "border-box", fontFamily: K.fontBody }, pos)}>
          {showSearch && (
            <div style={{ position: "relative", display: "flex", alignItems: "center", padding: "2px 2px 6px" }}>
              <span style={{ position: "absolute", left: 11, display: "flex", color: K.textFaint, pointerEvents: "none" }}>
                <Icon name="search" size={13} strokeWidth={1.9} />
              </span>
              <input ref={searchRef} value={query} placeholder={t('Search…')}
                onChange={function (e) { setQuery(e.target.value); setHi(0); }}
                style={{ width: "100%", boxSizing: "border-box", padding: "8px 10px 8px 31px", borderRadius: 8,
                  border: "1px solid " + K.lineStrong, background: K.surfaceAlt, color: K.text,
                  fontSize: 13, fontWeight: 600, fontFamily: K.fontBody, outline: "none" }} />
            </div>
          )}
          <div ref={listRef} role="listbox" tabIndex={-1} aria-label={ariaLabel}
            style={{ maxHeight: LIST_MAX_H, overflowY: "auto", outline: "none", overscrollBehavior: "contain" }}>
            {shown.length === 0 && (
              <div style={{ padding: "14px 10px", textAlign: "center", fontSize: 12.5, color: K.textFaint }}>{t('No match')}</div>
            )}
            {shown.map(function (o, i) {
              var sel = o.value === value;
              var isHi = i === hi;
              return (
                <React.Fragment key={o.value}>
                  <div role="option" aria-selected={sel} data-i={i}
                    onMouseEnter={function () { setHi(i); }}
                    onMouseDown={function (e) { e.preventDefault(); }}
                    onClick={function () { choose(o); }}
                    style={{ display: "flex", alignItems: "center", gap: 8, minHeight: rowH, boxSizing: "border-box", padding: "6px 10px", borderRadius: 8,
                      cursor: "pointer", fontSize: 13, fontWeight: sel ? 700 : 500,
                      color: sel ? K.accent : (o.value === 'all' ? K.textMuted : K.textBody),
                      background: isHi ? (sel ? K.accentSoft : K.surfaceAlt) : (sel ? K.accentSoft : "transparent") }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.label}</span>
                    {sel && <span style={{ display: "flex", flexShrink: 0 }}><Icon name="tick" size={15} strokeWidth={2.4} /></span>}
                  </div>
                  {o.value === 'all' && shown.length > 1 && (
                    <div aria-hidden="true" style={{ height: 1, background: K.lineSoft, margin: "4px 6px" }} />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
