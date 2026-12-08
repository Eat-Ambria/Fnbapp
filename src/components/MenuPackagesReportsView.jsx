// Ambria FnB — Menu Packages' "Reports and Analysis" tab.
//
// Overview: every function (past and future), total plates sold per menu
// package, filterable by sales person/venue/date range. Click a function to
// see its own per-section added/removed diff against the package it was
// sold as. Admin-only — see MenuPackagesView.jsx's TABS/render-block gate.
//
// Data-quality note: only events whose Items tab has actually been opened
// (event_items_initialized) have real placement data to diff against the
// package baseline — see src/lib/menuSectionDiff.js's classifyEventMenuData
// for the full tier list. Everything else here is read straight off the
// `events` the app already has in memory (zero extra fetches for the
// overview's own KPIs/table); the exact per-dish diff is fetched lazily,
// only for the page of functions actually on screen or the one function
// opened in detail — never for all functions at once.
import React, { useState, useMemo, useEffect } from "react";
import { T } from '../data/translations.js';
import { K } from '../utils/theme.js';
import { Icon, KPanel, KStat, KPill, KButton } from './KitchenUI.jsx';
import { safeArr } from '../utils/helpers.js';
import { resolvePkgName } from '../lib/eventItems.js';
import { fetchCatalogueSections, fetchEventMenuRows, computeEventReport, quickClassifyEvent, salesPersonBucket } from '../lib/menuReportData.js';
import { ReportDateRangeCalendar } from './ReportDateRangeCalendar.jsx';

var PAGE_SIZE = 50;

function fieldStyle() {
  return {
    display: "flex", alignItems: "center", gap: 7, padding: "8px 11px", borderRadius: 8,
    border: "1px solid " + K.lineStrong, background: K.surfaceAlt, color: K.text,
    fontSize: 13, fontWeight: 600, fontFamily: K.fontBody,
  };
}

function diffCounts(diff) {
  if (!diff) return { added: 0, removed: 0 };
  var added = 0, removed = 0;
  (diff.sections || []).concat(diff.outside || []).forEach(function (s) {
    added += (s.added || []).length;
    removed += (s.removed || []).length;
  });
  return { added: added, removed: removed };
}

function tierTone(tier) {
  if (tier === 'full') return 'ok';
  if (tier === 'partial' || tier === 'legacy') return 'warn';
  if (tier === 'empty' || tier === 'no_package') return 'idle';
  return 'info';
}

export function MenuPackagesReportsView({ lang = "en", currentUser = null, events = [] }) {
  var T2 = useMemo(function () { return function (s) { return T(s, lang); }; }, [lang]);

  var [range, setRange] = useState({ from: null, to: null });
  var [venue, setVenue] = useState('all');
  var [salesKey, setSalesKey] = useState('all');
  var [includeCancelled, setIncludeCancelled] = useState(true);
  var [pkgFilter, setPkgFilter] = useState(null);
  var [page, setPage] = useState(0);
  var [selectedEvent, setSelectedEvent] = useState(null);

  var [catalogueSections, setCatalogueSections] = useState([]);
  var [sectionsLoaded, setSectionsLoaded] = useState(false);
  var [sectionsError, setSectionsError] = useState(false);
  var [sectionsRetryKey, setSectionsRetryKey] = useState(0);
  var [menuCache, setMenuCache] = useState({}); // event id -> {items, placements}
  var [loadingIds, setLoadingIds] = useState({}); // event id -> true while its fetch is in flight
  var [failedIds, setFailedIds] = useState({}); // event id -> true if its fetch rejected, so it never shows "Loading…" forever

  useEffect(function () {
    var alive = true;
    setSectionsError(false);
    fetchCatalogueSections().then(function (rows) {
      if (!alive) return;
      setCatalogueSections(rows || []);
      setSectionsLoaded(true);
    }).catch(function (err) {
      console.error('[MenuPackagesReportsView] fetchCatalogueSections failed', err);
      if (alive) setSectionsError(true);
    });
    return function () { alive = false; };
  }, [sectionsRetryKey]);

  var allEvents = useMemo(function () {
    return safeArr(events).filter(function (e) { return e && e.id && e.date; });
  }, [events]);

  var venues = useMemo(function () {
    var set = new Set();
    allEvents.forEach(function (e) { if (e.venue) set.add(e.venue); });
    return Array.from(set).sort();
  }, [allEvents]);

  var dateFiltered = useMemo(function () {
    return allEvents.filter(function (e) {
      if (range.from && e.date < range.from) return false;
      if (range.to && e.date > range.to) return false;
      return true;
    });
  }, [allEvents, range]);

  // Built from EVERY event, not the date-filtered set — otherwise narrowing
  // the date range out from under the currently-picked sales person drops
  // their <option> from the list, and the <select> silently falls back to
  // showing "All sales people" while the (now option-less) filter is still
  // applied underneath, with an empty result and no visible reason why.
  var salesOptions = useMemo(function () {
    var map = {};
    allEvents.forEach(function (e) { var b = salesPersonBucket(e); map[b.key] = b.label; });
    return Object.keys(map).map(function (k) { return { key: k, label: map[k] }; })
      .sort(function (a, b) { return a.label.localeCompare(b.label); });
  }, [allEvents]);

  var filtered = useMemo(function () {
    return dateFiltered.filter(function (e) {
      if (venue !== 'all' && e.venue !== venue) return false;
      if (salesKey !== 'all' && salesPersonBucket(e).key !== salesKey) return false;
      if (!includeCancelled && e.lms_missing_since) return false;
      if (pkgFilter && (resolvePkgName(e.menu_package || e.menuPackage) || T2('No package')) !== pkgFilter) return false;
      return true;
    });
  }, [dateFiltered, venue, salesKey, includeCancelled, pkgFilter, T2]);

  var totalPlates = useMemo(function () {
    return filtered.reduce(function (s, e) { return s + (+e.pax || 0); }, 0);
  }, [filtered]);

  var pkgAgg = useMemo(function () {
    var byPkg = {};
    filtered.forEach(function (e) {
      var n = resolvePkgName(e.menu_package || e.menuPackage) || T2('No package');
      var row = byPkg[n] || (byPkg[n] = { name: n, plates: 0, functions: 0 });
      row.plates += (+e.pax || 0);
      row.functions += 1;
    });
    var rows = Object.values(byPkg);
    rows.sort(function (a, b) { return b.plates - a.plates; });
    var grand = rows.reduce(function (s, r) { return s + r.plates; }, 0) || 1;
    rows.forEach(function (r) { r.pct = (r.plates / grand) * 100; r.avgPax = r.functions ? Math.round(r.plates / r.functions) : 0; });
    return rows;
  }, [filtered, T2]);

  var sortedList = useMemo(function () {
    var rows = filtered.slice();
    rows.sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || ''); });
    return rows;
  }, [filtered]);

  useEffect(function () { setPage(0); }, [venue, salesKey, includeCancelled, pkgFilter, range.from, range.to]);

  var pageCount = Math.max(1, Math.ceil(sortedList.length / PAGE_SIZE));
  var safePage = Math.min(page, pageCount - 1);
  var pageRows = useMemo(function () {
    return sortedList.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  }, [sortedList, safePage]);

  // quickClassifyEvent is the EXACT SAME function computeEventReport's own
  // !event_items_initialized branch calls — so this quick, no-fetch badge
  // and the full report a "Load menu changes"/detail-overlay fetch later
  // produces for the very same event can never show two different tiers.
  function quickTier(e) {
    if (e.event_items_initialized) return null; // the loaded report's own tier takes over once available
    return quickClassifyEvent(e).classification;
  }

  function fetchMenusFor(ids) {
    var need = ids.filter(function (id) { return id && !menuCache[id] && !loadingIds[id]; });
    if (need.length === 0) return;
    setFailedIds(function (prev) {
      var next = Object.assign({}, prev);
      need.forEach(function (id) { delete next[id]; });
      return next;
    });
    setLoadingIds(function (prev) {
      var next = Object.assign({}, prev);
      need.forEach(function (id) { next[id] = true; });
      return next;
    });
    fetchEventMenuRows(need).then(function (res) {
      setMenuCache(function (prev) {
        var next = Object.assign({}, prev);
        need.forEach(function (id) {
          next[id] = { items: res.itemsByEvent[id] || [], placements: res.placementsByEvent[id] || [] };
        });
        return next;
      });
      setLoadingIds(function (prev) {
        var next = Object.assign({}, prev);
        need.forEach(function (id) { delete next[id]; });
        return next;
      });
    }).catch(function (err) {
      console.error('[MenuPackagesReportsView] fetchEventMenuRows failed', err);
      setLoadingIds(function (prev) {
        var next = Object.assign({}, prev);
        need.forEach(function (id) { delete next[id]; });
        return next;
      });
      setFailedIds(function (prev) {
        var next = Object.assign({}, prev);
        need.forEach(function (id) { next[id] = true; });
        return next;
      });
    });
  }

  function loadMenusForPage() {
    fetchMenusFor(pageRows.filter(function (e) { return e.event_items_initialized; }).map(function (e) { return e.id; }));
  }

  function openEvent(ev) {
    setSelectedEvent(ev);
    if (ev.event_items_initialized) fetchMenusFor([ev.id]);
  }

  // Computed once per page (not per-row, per-render) — each entry re-runs
  // the full diff (a getAllDishes scan + the section-grouping pass), so
  // recomputing it on every keystroke/re-render for up to 50 rows at once
  // was wasted work the UI never needed.
  var pageReports = useMemo(function () {
    var out = {};
    if (!sectionsLoaded) return out;
    pageRows.forEach(function (e) {
      if (!e.event_items_initialized) return;
      var cached = menuCache[e.id];
      if (!cached) return;
      out[e.id] = computeEventReport(e, { items: cached.items, placements: cached.placements, catalogueSections: catalogueSections });
    });
    return out;
  }, [pageRows, menuCache, catalogueSections, sectionsLoaded]);

  var selectedLoading = !!(selectedEvent && loadingIds[selectedEvent.id]);
  var selectedFailed = !!(selectedEvent && failedIds[selectedEvent.id]);

  var selectedReport = useMemo(function () {
    if (!selectedEvent || !sectionsLoaded) return null;
    if (selectedEvent.event_items_initialized) {
      // Only compute once the real fetch has actually landed — computing
      // eagerly against an empty {items:[],placements:[]} stand-in while
      // still loading (or after a failed fetch) produced a misleading
      // "No dishes selected" classification instead of the overlay's own
      // loading/error state.
      var cached = menuCache[selectedEvent.id];
      if (!cached) return null;
      return computeEventReport(selectedEvent, { items: cached.items, placements: cached.placements, catalogueSections: catalogueSections });
    }
    return computeEventReport(selectedEvent, { items: [], placements: [], catalogueSections: catalogueSections });
  }, [selectedEvent, menuCache, catalogueSections, sectionsLoaded]);

  var pageNeedsLoad = pageRows.some(function (e) { return e.event_items_initialized && !menuCache[e.id] && !loadingIds[e.id]; });
  var pageLoading = pageRows.some(function (e) { return loadingIds[e.id]; });

  return (
    <div className="kh-scope" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* ── Filters ───────────────────────────────────────────────── */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <ReportDateRangeCalendar value={range} onChange={setRange} T2={T2} />
        <select value={venue} onChange={function (e) { setVenue(e.target.value); }} style={fieldStyle()}>
          <option value="all">{T2('All venues')}</option>
          {venues.map(function (v) { return <option key={v} value={v}>{v}</option>; })}
        </select>
        <select value={salesKey} onChange={function (e) { setSalesKey(e.target.value); }} style={fieldStyle()}>
          <option value="all">{T2('All sales people')}</option>
          {salesOptions.map(function (o) { return <option key={o.key} value={o.key}>{o.label}</option>; })}
        </select>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: K.textBody, cursor: "pointer" }}>
          <input type="checkbox" checked={includeCancelled} onChange={function (e) { setIncludeCancelled(e.target.checked); }} />
          {T2('Include possibly-cancelled')}
        </label>
        {pkgFilter && (
          <button onClick={function () { setPkgFilter(null); }}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 999, border: "1px solid " + K.accentBorder, background: K.accentSoft, color: K.accent, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
            {pkgFilter}<Icon name="close" size={12} strokeWidth={2.2} />
          </button>
        )}
      </div>

      {sectionsError && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", borderRadius: 10, background: K.dangerBg, border: "1px solid " + K.dangerBorder, color: K.danger, fontSize: 12.5, fontWeight: 600 }}>
          {T2('Couldn’t load the dish catalogue — menu-change details won’t be available until this succeeds.')}
          <KButton size="sm" variant="danger" icon="refresh" onClick={function () { setSectionsRetryKey(function (k) { return k + 1; }); }}>{T2('Retry')}</KButton>
        </div>
      )}

      {/* ── KPIs ──────────────────────────────────────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <KStat icon="calendarDays" value={filtered.length} label={T2('Functions')} toneName="info" />
        <KStat icon="plate" value={totalPlates.toLocaleString('en-IN')} label={T2('Total plates sold')} toneName="accent" />
        <KStat icon="tag" value={pkgAgg.length} label={T2('Packages used')} toneName="brand" />
      </div>

      {/* ── Plates per package ───────────────────────────────────── */}
      <KPanel title={T2('Plates per package')} icon="chart">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {[T2('Package'), T2('Functions'), T2('Plates'), T2('% of plates'), T2('Avg pax')].map(function (h, i) {
                  return <th key={i} style={{ textAlign: i === 0 ? "left" : "right", padding: "10px 16px", borderBottom: "1px solid " + K.line, color: K.textMuted, fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.03em" }}>{h}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {pkgAgg.length === 0 && (
                <tr><td colSpan={5} style={{ padding: 24, textAlign: "center", color: K.textFaint, fontSize: 13 }}>{T2('No functions match these filters')}</td></tr>
              )}
              {pkgAgg.map(function (r) {
                var on = pkgFilter === r.name;
                return (
                  <tr key={r.name} onClick={function () { setPkgFilter(on ? null : r.name); }}
                    style={{ cursor: "pointer", background: on ? K.accentSoft : "transparent" }}>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, fontWeight: 600, color: K.text }}>{r.name}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, textAlign: "right", color: K.textBody, fontVariantNumeric: "tabular-nums" }}>{r.functions}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, textAlign: "right", color: K.textBody, fontVariantNumeric: "tabular-nums" }}>{r.plates.toLocaleString('en-IN')}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, textAlign: "right", color: K.textMuted, fontVariantNumeric: "tabular-nums" }}>{r.pct.toFixed(1)}%</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, textAlign: "right", color: K.textMuted, fontVariantNumeric: "tabular-nums" }}>{r.avgPax}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </KPanel>

      {/* ── Function list ────────────────────────────────────────── */}
      <KPanel title={T2('Functions')} icon="clipboard"
        right={
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {pageNeedsLoad && (
              <KButton size="sm" variant="soft" icon={pageLoading ? "refresh" : "chart"} disabled={pageLoading}
                onClick={loadMenusForPage}>{pageLoading ? T2('Loading…') : T2('Load menu changes')}</KButton>
            )}
            <div style={{ fontSize: 12, color: K.textMuted, fontWeight: 600 }}>
              {T2('Page')} {safePage + 1} / {pageCount}
            </div>
            <button disabled={safePage === 0} onClick={function () { setPage(safePage - 1); }}
              style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: safePage === 0 ? "default" : "pointer", opacity: safePage === 0 ? 0.4 : 1 }}>
              <Icon name="chevronL" size={13} />
            </button>
            <button disabled={safePage >= pageCount - 1} onClick={function () { setPage(safePage + 1); }}
              style={{ width: 26, height: 26, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: safePage >= pageCount - 1 ? "default" : "pointer", opacity: safePage >= pageCount - 1 ? 0.4 : 1 }}>
              <Icon name="chevronR" size={13} />
            </button>
          </div>
        }>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {[T2('Date'), T2('Guest'), T2('Venue'), T2('Pax'), T2('Package'), T2('Sales person'), T2('Data quality')].map(function (h, i) {
                  return <th key={i} style={{ textAlign: i === 3 ? "right" : "left", padding: "10px 16px", borderBottom: "1px solid " + K.line, color: K.textMuted, fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.03em" }}>{h}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr><td colSpan={7} style={{ padding: 24, textAlign: "center", color: K.textFaint, fontSize: 13 }}>{T2('No functions match these filters')}</td></tr>
              )}
              {pageRows.map(function (e) {
                var pkgName = resolvePkgName(e.menu_package || e.menuPackage);
                var sp = salesPersonBucket(e);
                var report = pageReports[e.id] || null;
                var qt = quickTier(e);
                var counts = report ? diffCounts(report.diff) : null;
                return (
                  <tr key={e.id} onClick={function () { openEvent(e); }} style={{ cursor: "pointer" }}
                    onMouseEnter={function (ev) { ev.currentTarget.style.background = K.surfaceAlt; }}
                    onMouseLeave={function (ev) { ev.currentTarget.style.background = "transparent"; }}>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, color: K.textBody, whiteSpace: "nowrap" }}>{e.date}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, color: K.text, fontWeight: 600 }}>
                      {e.guest || T2('Function')}
                      {e.lms_missing_since && <span style={{ marginLeft: 7 }}><KPill toneName="danger" size="sm">{T2('Possibly cancelled')}</KPill></span>}
                    </td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, color: K.textBody }}>{e.venue || ''}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, textAlign: "right", color: K.textBody, fontVariantNumeric: "tabular-nums" }}>{e.pax || 0}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, color: K.textBody }}>{pkgName || <span style={{ color: K.textFaint }}>{T2('No package')}</span>}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft, color: K.textBody }}>{sp.label}</td>
                    <td style={{ padding: "10px 16px", borderBottom: "1px solid " + K.lineSoft }}>
                      {report ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <KPill toneName={tierTone(report.classification.tier)} size="sm">{report.classification.label}</KPill>
                          {(counts.added > 0 || counts.removed > 0) && (
                            <span style={{ fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                              {counts.added > 0 && <span style={{ color: K.ok }}>+{counts.added}</span>}
                              {counts.added > 0 && counts.removed > 0 && ' / '}
                              {counts.removed > 0 && <span style={{ color: K.danger }}>-{counts.removed}</span>}
                            </span>
                          )}
                        </div>
                      ) : qt ? (
                        <KPill toneName={tierTone(qt.tier)} size="sm">{qt.label}</KPill>
                      ) : failedIds[e.id] ? (
                        <span style={{ fontSize: 11.5, color: K.danger }}>{T2('Couldn’t load — tap “Load menu changes” to retry')}</span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: K.textFaint }}>{loadingIds[e.id] ? T2('Loading…') : T2('Tap “Load menu changes”')}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </KPanel>

      {selectedEvent && (
        <EventReportOverlay event={selectedEvent} report={selectedReport} T2={T2}
          loading={selectedLoading} failed={selectedFailed}
          onClose={function () { setSelectedEvent(null); }} />
      )}
    </div>
  );
}

function EventReportOverlay({ event, report, loading, failed, T2, onClose }) {
  var sp = salesPersonBucket(event);
  var diff = report && report.diff;
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(17,28,51,0.45)", zIndex: 60, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "4vh 20px", overflowY: "auto" }}>
      <div onClick={function (e) { e.stopPropagation(); }}
        style={{ background: K.surface, borderRadius: 16, boxShadow: K.shadowLift, width: "100%", maxWidth: 720, overflow: "hidden" }}>
        <div style={{ padding: "18px 22px", borderBottom: "1px solid " + K.lineSoft, display: "flex", alignItems: "flex-start", gap: 14 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: K.text, fontFamily: K.fontDisplay }}>{event.guest || T2('Function')}</div>
            <div style={{ fontSize: 12.5, color: K.textMuted, marginTop: 4, display: "flex", gap: 10, flexWrap: "wrap" }}>
              <span>{event.date}{event.time ? ' · ' + event.time : ''}</span>
              <span>{event.venue || ''}</span>
              <span>{event.pax || 0} {T2('pax')}</span>
              <span>{sp.label}</span>
            </div>
            {event.lms_missing_since && <div style={{ marginTop: 8 }}><KPill toneName="danger" size="sm">{T2('Possibly cancelled (LMS)')}</KPill></div>}
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", cursor: "pointer", color: K.textMuted, padding: 4 }}>
            <Icon name="close" size={18} strokeWidth={2} />
          </button>
        </div>

        <div style={{ padding: "18px 22px", display: "flex", flexDirection: "column", gap: 14 }}>
          {report && (
            <div>
              <KPill toneName={tierTone(report.classification.tier)}>{report.classification.label}</KPill>
              {report.pkgName && <span style={{ marginLeft: 10, fontSize: 13, color: K.textBody, fontWeight: 600 }}>{report.pkgName}</span>}
            </div>
          )}

          {!event.event_items_initialized && (
            <div style={{ fontSize: 13, color: K.textMuted, padding: "14px 0" }}>
              {T2('This function’s Items tab was never opened in the app — the kitchen menu it shipped with is the only record, and it isn’t a dish-by-dish diff against the package.')}
            </div>
          )}

          {loading && event.event_items_initialized && (
            <div style={{ fontSize: 13, color: K.textMuted, padding: "14px 0" }}>{T2('Loading menu changes…')}</div>
          )}

          {failed && !loading && (
            <div style={{ fontSize: 13, color: K.danger, padding: "14px 0" }}>{T2('Couldn’t load this function’s menu changes. Close this and try again.')}</div>
          )}

          {!loading && !failed && diff && (
            <>
              {diff.sections.filter(function (s) { return s.added.length > 0 || s.removed.length > 0; }).map(function (s) {
                return (
                  <div key={s.key} style={{ border: "1px solid " + K.lineSoft, borderRadius: 10, padding: "12px 14px" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: K.text, marginBottom: 8 }}>{s.label}</div>
                    {s.added.length > 0 && (
                      <div style={{ fontSize: 12.5, color: K.ok, marginBottom: s.removed.length > 0 ? 6 : 0 }}>
                        <b>+{s.added.length}</b> {s.added.join(', ')}
                      </div>
                    )}
                    {s.removed.length > 0 && (
                      <div style={{ fontSize: 12.5, color: K.danger }}>
                        <b>−{s.removed.length}</b> {s.removed.join(', ')}
                      </div>
                    )}
                  </div>
                );
              })}
              {diff.sections.every(function (s) { return s.added.length === 0 && s.removed.length === 0; }) && diff.outside.length === 0 && (
                <div style={{ fontSize: 13, color: K.textMuted, padding: "10px 0" }}>{T2('No changes from the package default.')}</div>
              )}
              {diff.outside.map(function (s) {
                return (
                  <div key={s.key} style={{ border: "1px dashed " + K.lineStrong, borderRadius: 10, padding: "12px 14px" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: K.text, marginBottom: 8 }}>{s.label}</div>
                    {s.added.length > 0 && <div style={{ fontSize: 12.5, color: K.ok }}><b>+{s.added.length}</b> {s.added.join(', ')}</div>}
                    {s.removed.length > 0 && <div style={{ fontSize: 12.5, color: K.danger }}><b>−{s.removed.length}</b> {s.removed.join(', ')}</div>}
                  </div>
                );
              })}
              {diff.unsectioned.length > 0 && (
                <div style={{ fontSize: 12, color: K.textMuted }}>
                  {T2('Selected but not placed in any section')}: {diff.unsectioned.join(', ')}
                </div>
              )}
              {diff.notCompared.length > 0 && (
                <div style={{ fontSize: 11.5, color: K.textFaint }}>
                  {T2('Not compared (package section has no linked catalogue section)')}: {diff.notCompared.join(', ')}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
