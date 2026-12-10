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
// for the page of functions actually on screen, the one function opened in
// detail, or — below FY_AUTO_FETCH_LIMIT diffable functions, else behind an
// explicit "Compute" click — every diffable function in the FY section-
// churn panel's selected financial year.
import React, { useState, useMemo, useEffect } from "react";
import { T } from '../data/translations.js';
import { K } from '../utils/theme.js';
import { Icon, KPanel, KStat, KPill, KButton } from './KitchenUI.jsx';
import { safeArr, localDateStr } from '../utils/helpers.js';
import { resolvePkgName } from '../lib/eventItems.js';
import { fetchCatalogueSections, fetchEventMenuRows, computeEventReport, quickClassifyEvent, salesPersonBucket, fyBoundsForOffset } from '../lib/menuReportData.js';
import { ReportDateRangeCalendar } from './ReportDateRangeCalendar.jsx';

var PAGE_SIZE = 50;
// Above this many diffable functions in a financial year, the per-section
// breakdown waits for an explicit "Compute" click instead of auto-fetching —
// the deferred "Phase 5" threshold from this feature's original scope cut.
var FY_AUTO_FETCH_LIMIT = 300;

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

// Fixed categorical order for the "Plates per package" hero bar's top-5
// slices — never cycled, per the dataviz convention that identity colors
// stay stable regardless of which packages a filter leaves in the running.
// Status tones (ok/warn/danger/info) are reserved and deliberately excluded;
// a 6th+ package always lumps into "Other" in K.idle grey.
var PKG_HERO_COLORS = [K.accent, K.teal, K.gold, K.sage, K.brand];

// "Weekday, D Mon YYYY" group header for the Functions list — the date
// string is already a plain YYYY-MM-DD (localDateStr), so Date.parse's
// UTC-midnight interpretation of a date-only string formatted back out
// through an explicit Asia/Kolkata timeZone never shifts the calendar day,
// unlike relying on the browser's own local timezone would.
function dateGroupLabel(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '';
  return new Date(dateStr).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

// Short "D Mon YYYY" label for a custom from/to range picked in the FY
// section-churn panel — same UTC-midnight-via-Asia/Kolkata parsing as
// dateGroupLabel above, just without the weekday.
function shortDateLabel(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr || '';
  return new Date(dateStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export function MenuPackagesReportsView({ lang = "en", currentUser = null, events = [] }) {
  var T2 = useMemo(function () { return function (s) { return T(s, lang); }; }, [lang]);

  var [range, setRange] = useState({ from: null, to: null });
  var [venue, setVenue] = useState('all');
  var [salesKey, setSalesKey] = useState('all');
  var [includeCancelled, setIncludeCancelled] = useState(true);
  var [pkgFilter, setPkgFilter] = useState(null);
  var [fyOffset, setFyOffset] = useState(0); // 0 = the FY containing today
  // Which FY+filter combination the user explicitly clicked "Compute" for —
  // not a plain boolean: a boolean reset by an effect still reads as `true`
  // in the SAME commit that changed the FY/filters (the effect's reset only
  // takes hold next render), so a big year's consent would silently carry
  // over and auto-fetch an even bigger one. Comparing against the current
  // key instead means consent is already void before anything can act on it.
  var [fyConsentKey, setFyConsentKey] = useState(null);
  var [page, setPage] = useState(0);
  var [searchQuery, setSearchQuery] = useState('');
  var [selectedEvent, setSelectedEvent] = useState(null);
  var [pkgListExpanded, setPkgListExpanded] = useState(false);
  var [sectionQuery, setSectionQuery] = useState('');
  // A custom from/to range for the FY section-churn panel, independent of the
  // page's own `range` filter (Plates per package/Functions) — null/null
  // means "use the FY stepper below" (fyOffset); once both are set, the
  // custom range takes over and the FY arrows disable, until "All dates" is
  // picked in the calendar to hand control back to the stepper.
  var [sectionRange, setSectionRange] = useState({ from: null, to: null });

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

  // Shared with the FY section-churn panel below, which applies the same
  // venue/sales-person/cancelled/package filters but over its OWN financial-
  // year date range instead of the page's From/To `range` filter.
  function matchesCommonFilters(e) {
    if (venue !== 'all' && e.venue !== venue) return false;
    if (salesKey !== 'all' && salesPersonBucket(e).key !== salesKey) return false;
    if (!includeCancelled && e.lms_missing_since) return false;
    if (pkgFilter && (resolvePkgName(e.menu_package || e.menuPackage) || T2('No package')) !== pkgFilter) return false;
    return true;
  }

  var filtered = useMemo(function () {
    return dateFiltered.filter(matchesCommonFilters);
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

  // Top 5 packages get their own identity color in the hero bar; everything
  // past that lumps into one "Other" slice so a long tail of packages never
  // forces a 6th+ hue into the fixed categorical order.
  var pkgHero = useMemo(function () {
    var top = pkgAgg.slice(0, 5);
    var rest = pkgAgg.slice(5);
    var restPlates = rest.reduce(function (s, r) { return s + r.plates; }, 0);
    var restPct = rest.reduce(function (s, r) { return s + r.pct; }, 0);
    var slices = top.map(function (r, i) {
      return { name: r.name, plates: r.plates, pct: r.pct, color: PKG_HERO_COLORS[i] };
    });
    if (rest.length > 0) {
      slices.push({ name: T2('Other') + ' (' + rest.length + ')', plates: restPlates, pct: restPct, color: K.idle });
    }
    return slices;
  }, [pkgAgg, T2]);

  // ── Dishes added/removed per menu (package) section, for a financial year ──
  // Indian FY: Apr 1–Mar 31. fyOffset 0 is the FY containing today; the panel
  // steps ± one FY at a time. Independent of the page's own From/To `range`
  // filter — venue/sales person/cancelled/package still apply (matchesCommonFilters).
  var sectionRangeActive = !!(sectionRange.from && sectionRange.to);
  var fyBounds = useMemo(function () {
    if (sectionRangeActive) {
      return { from: sectionRange.from, to: sectionRange.to, label: shortDateLabel(sectionRange.from) + ' – ' + shortDateLabel(sectionRange.to) };
    }
    return fyBoundsForOffset(localDateStr(new Date()), fyOffset);
  }, [fyOffset, sectionRangeActive, sectionRange.from, sectionRange.to]);

  var fySectionAllEvents = useMemo(function () {
    return allEvents.filter(function (e) {
      if (e.date < fyBounds.from || e.date > fyBounds.to) return false;
      return matchesCommonFilters(e);
    });
  }, [allEvents, fyBounds, venue, salesKey, includeCancelled, pkgFilter, T2]);

  // Only an event whose Items tab was opened has real placement data to diff
  // against its package baseline — same rule as the function list's own
  // tiers (see classifyEventMenuData). Everything else counts toward "not
  // diffable" below without ever being fetched.
  var fySectionDiffableEvents = useMemo(function () {
    return fySectionAllEvents.filter(function (e) { return e.event_items_initialized; });
  }, [fySectionAllEvents]);

  var fyKey = [fyBounds.from, fyBounds.to, venue, salesKey, includeCancelled, pkgFilter].join('|');
  var fyConsented = fyConsentKey === fyKey;
  var fyUnderThreshold = fySectionDiffableEvents.length <= FY_AUTO_FETCH_LIMIT;
  var fyShouldFetch = fyUnderThreshold || fyConsented;

  useEffect(function () {
    if (!fyShouldFetch) return;
    // fetchEventMenuRows already chunks internally, but it resolves (or
    // rejects) as ONE promise for however many ids it's given — a failure
    // on the last chunk of a 300-id request would otherwise mark every id
    // in the request as failed and discard chunks that had already
    // succeeded. Chunking the fetchMenusFor CALLS themselves means each
    // 100-id slice succeeds/fails independently, and the pending count
    // below moves as each one lands instead of jumping 0 -> N all at once.
    var ids = fySectionDiffableEvents.map(function (e) { return e.id; });
    var CHUNK = 100;
    for (var i = 0; i < ids.length; i += CHUNK) fetchMenusFor(ids.slice(i, i + CHUNK));
    // fetchMenusFor skips anything already cached or in flight, but DOES
    // retry anything in failedIds — so a transient failure gets picked up
    // again whenever this effect reruns (events updating, or the FY/filters
    // changing), on top of the explicit Retry button below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fyShouldFetch, fySectionDiffableEvents]);

  var fySectionPendingCount = fySectionDiffableEvents.filter(function (e) { return !menuCache[e.id] && !failedIds[e.id]; }).length;
  var fySectionFailedCount = fySectionDiffableEvents.filter(function (e) { return failedIds[e.id]; }).length;

  var fySectionAgg = useMemo(function () {
    var byLabel = {};
    var diffableCount = 0;
    if (sectionsLoaded) {
      fySectionDiffableEvents.forEach(function (e) {
        var cached = menuCache[e.id];
        if (!cached) return;
        var report = computeEventReport(e, { items: cached.items, placements: cached.placements, catalogueSections: catalogueSections });
        if (!report.diff) return;
        diffableCount += 1;
        (report.diff.sections || []).concat(report.diff.outside || []).forEach(function (s) {
          if (s.added.length === 0 && s.removed.length === 0) return;
          var row = byLabel[s.label] || (byLabel[s.label] = { label: s.label, added: 0, removed: 0 });
          row.added += s.added.length;
          row.removed += s.removed.length;
        });
      });
    }
    var rows = Object.values(byLabel);
    rows.sort(function (a, b) { return (b.added + b.removed) - (a.added + a.removed); });
    var maxVal = rows.reduce(function (m, r) { return Math.max(m, r.added, r.removed); }, 0) || 1;
    var totalAdded = rows.reduce(function (s, r) { return s + r.added; }, 0);
    var totalRemoved = rows.reduce(function (s, r) { return s + r.removed; }, 0);
    return { rows: rows, maxVal: maxVal, totalAdded: totalAdded, totalRemoved: totalRemoved, diffableCount: diffableCount };
  }, [fySectionDiffableEvents, menuCache, catalogueSections, sectionsLoaded]);

  // Free-text filter over the FY section-churn list only — scoped the same
  // way the Functions search box is scoped to that list alone (see
  // searchedList above): narrowing this never touches the KPIs or the
  // "Biggest movers" hero, which always reflect every section in the FY.
  var sectionRowsFiltered = useMemo(function () {
    var q = sectionQuery.trim().toLowerCase();
    if (!q) return fySectionAgg.rows;
    return fySectionAgg.rows.filter(function (r) { return r.label.toLowerCase().indexOf(q) !== -1; });
  }, [fySectionAgg.rows, sectionQuery]);

  // "Not diffable" has two real causes, not one: an Items tab that was never
  // opened (never fetched at all), AND a function that WAS fetched but still
  // produced no diff (computeEventReport returns diff:null for "no package"
  // or "package has no baseline dishes" too) — counting only the first case
  // let the KPI and the table quietly disagree once a fetch actually landed.
  // A function still mid-fetch is neither "loaded" nor "not diffable" yet,
  // so it's excluded from both sides of this until it resolves one way.
  var fyItemsNeverOpened = fySectionAllEvents.length - fySectionDiffableEvents.length;
  var fyLoadedDiffableCount = fySectionDiffableEvents.length - fySectionPendingCount - fySectionFailedCount;
  var fyNoDiffAfterLoad = Math.max(0, fyLoadedDiffableCount - fySectionAgg.diffableCount);
  var fyNotDiffableCount = fyItemsNeverOpened + fyNoDiffAfterLoad;

  // Nearest-to-today first, whichever direction — not a plain chronological
  // sort — so the function closest to happening (or, once nothing's left
  // upcoming, most recently finished) always leads the list, per the user's
  // explicit choice over "upcoming first, then past" / plain ascending.
  var sortedList = useMemo(function () {
    var rows = filtered.slice();
    var todayStr = localDateStr(new Date());
    // Pure integer math (Date.UTC on the parsed Y/M/D), not `new Date(str +
    // 'T00:00:00')` — no local-time parsing involved, and a malformed date
    // falls back to today's own day number (distance 0) instead of NaN,
    // which would otherwise make the comparator inconsistent.
    function dayNum(d) {
      if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) d = todayStr;
      return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    }
    var todayNum = dayNum(todayStr);
    rows.sort(function (a, b) {
      var da = Math.abs(dayNum(a.date) - todayNum);
      var db = Math.abs(dayNum(b.date) - todayNum);
      if (da !== db) return da - db;
      return (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '');
    });
    return rows;
  }, [filtered]);

  // Free-text search, scoped to the Functions list only — the panels above
  // (Plates per package, the FY section-churn panel) stay driven by the
  // structured filters alone, since "search" here means "find a function",
  // not "narrow the aggregates".
  var searchedList = useMemo(function () {
    var q = searchQuery.trim().toLowerCase();
    if (!q) return sortedList;
    return sortedList.filter(function (e) {
      var pkgName = resolvePkgName(e.menu_package || e.menuPackage) || '';
      var hay = [e.guest, e.venue, pkgName, salesPersonBucket(e).label, e.date].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }, [sortedList, searchQuery]);

  useEffect(function () { setPage(0); }, [venue, salesKey, includeCancelled, pkgFilter, range.from, range.to, searchQuery]);

  var pageCount = Math.max(1, Math.ceil(searchedList.length / PAGE_SIZE));
  var safePage = Math.min(page, pageCount - 1);
  var pageRows = useMemo(function () {
    return searchedList.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  }, [searchedList, safePage]);

  // Group the current page's rows by date for the grouped-by-date table
  // below. sortedList orders by distance-from-today with date as the tie
  // breaker, so every row sharing a date is already contiguous — this just
  // clusters them, it never re-sorts pageRows.
  var pageGroups = useMemo(function () {
    var groups = [];
    var cur = null;
    pageRows.forEach(function (e) {
      if (!cur || cur.date !== e.date) {
        cur = { date: e.date, rows: [] };
        groups.push(cur);
      }
      cur.rows.push(e);
    });
    return groups;
  }, [pageRows]);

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
      {/* art disabled: this panel's row count tracks live filters (date range,
          package click) and can collapse to just a couple of short rows, at
          which point KPanel's corner watermark (anchored to the panel's own
          bottom-left/top-right, not the content) overlaps the text instead of
          sitting in empty margin — see KitchenUI.jsx's kh-cardart. */}
      <KPanel title={T2('Plates per package')} icon="chart" collapsible art={false}
        right={<ReportDateRangeCalendar value={range} onChange={setRange} T2={T2} align="right" />}>
        {pkgAgg.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", color: K.textFaint, fontSize: 13 }}>{T2('No functions match these filters')}</div>
        ) : (
          <>
            {/* hero: top 5 + Other, the mix at a glance */}
            <div style={{ padding: "16px 20px 4px" }}>
              <div style={{ display: "flex", height: 28, borderRadius: 7, overflow: "hidden", gap: 2 }}>
                {pkgHero.map(function (s, i) {
                  return (
                    <div key={i} title={s.name + ' — ' + s.plates.toLocaleString('en-IN') + ' (' + s.pct.toFixed(1) + '%)'}
                      style={{
                        width: Math.max(s.pct, 0.6) + '%', background: s.color, display: "flex", alignItems: "center",
                        justifyContent: s.pct >= 10 ? "flex-start" : "center", paddingLeft: s.pct >= 10 ? 10 : 0,
                        color: "#fff", fontSize: s.pct >= 10 ? 12 : 10.5, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden",
                      }}>
                      {s.pct >= 6 ? s.pct.toFixed(1) + '%' : ''}
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 16, padding: "10px 2px 16px", fontSize: 12, color: K.textMuted }}>
                {pkgHero.map(function (s, i) {
                  return (
                    <span key={i}>
                      <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: s.color, marginRight: 5 }} />
                      {s.name} — {s.plates.toLocaleString('en-IN')}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* ranked list: every package, one hue, click to filter — same
                row-click behavior the old table had */}
            <div style={{ borderTop: "1px solid " + K.lineSoft, padding: "6px 8px 14px" }}>
              {(pkgListExpanded ? pkgAgg : pkgAgg.slice(0, 8)).map(function (r) {
                var on = pkgFilter === r.name;
                var widthPct = pkgAgg[0].plates ? (r.plates / pkgAgg[0].plates) * 100 : 0;
                return (
                  <div key={r.name} onClick={function () { setPkgFilter(on ? null : r.name); }}
                    style={{ display: "grid", gridTemplateColumns: "200px 1fr 220px", alignItems: "center", gap: 14, padding: "7px 12px", borderRadius: 8, cursor: "pointer", background: on ? K.accentSoft : "transparent" }}>
                    <div title={r.name} style={{ fontSize: 13, fontWeight: 600, color: K.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</div>
                    <div style={{ height: 14, background: K.lineSoft, borderRadius: 999, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: widthPct + '%', background: K.accent, borderRadius: 999 }} />
                    </div>
                    <div style={{ textAlign: "right", fontSize: 12.5, color: K.textMuted, fontVariantNumeric: "tabular-nums" }}>
                      <b style={{ color: K.text }}>{r.plates.toLocaleString('en-IN')}</b> · {r.pct.toFixed(1)}% · {r.functions} {T2('functions')} · {T2('avg pax')} {r.avgPax}
                    </div>
                  </div>
                );
              })}
              {pkgAgg.length > 8 && (
                <div style={{ textAlign: "center", paddingTop: 6 }}>
                  <button onClick={function () { setPkgListExpanded(!pkgListExpanded); }}
                    style={{ border: "none", background: "none", color: K.accent, fontSize: 12.5, fontWeight: 700, cursor: "pointer", padding: 6 }}>
                    {pkgListExpanded ? T2('Show less') : T2('Show') + ' ' + (pkgAgg.length - 8) + ' ' + T2('more packages')} {pkgListExpanded ? '▴' : '▾'}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </KPanel>

      {/* ── Dishes added/removed per menu section, for a financial year ── */}
      <KPanel title={T2('Dishes added/removed per menu section')} icon="chart" collapsible art={false}
        right={
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ReportDateRangeCalendar value={sectionRange} onChange={setSectionRange} T2={T2} align="right" />
            <button disabled={sectionRangeActive} onClick={function () { setFyOffset(fyOffset - 1); }}
              style={{ width: 24, height: 24, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: sectionRangeActive ? "default" : "pointer", opacity: sectionRangeActive ? 0.4 : 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronL" size={12} />
            </button>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: K.text, whiteSpace: "nowrap" }}>{fyBounds.label}</div>
            <button disabled={sectionRangeActive} onClick={function () { setFyOffset(fyOffset + 1); }}
              style={{ width: 24, height: 24, borderRadius: 7, border: "1px solid " + K.line, background: "transparent", cursor: sectionRangeActive ? "default" : "pointer", opacity: sectionRangeActive ? 0.4 : 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronR" size={12} />
            </button>
          </div>
        }>
        <div style={{ padding: "2px 20px 14px", fontSize: 11.5, color: K.textMuted }}>
          {T2('Package/menu section, not SOP — summed across every diffable function in this financial year, sorted by total change')}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, padding: "0 20px 16px" }}>
          <KStat icon="calendarDays" value={fySectionAllEvents.length} label={T2('Functions in FY')} toneName="info" />
          <KStat icon="plus" value={'+' + fySectionAgg.totalAdded} label={T2('Dishes added')} toneName="ok" />
          <KStat icon="trash" value={'−' + fySectionAgg.totalRemoved} label={T2('Dishes removed')} toneName="danger" />
          <KStat icon="alert" value={fyNotDiffableCount} label={T2('Not diffable')} toneName="idle" />
        </div>

        {!fyShouldFetch ? (
          <div style={{ padding: "0 20px 20px" }}>
            <KButton variant="soft" icon="chart" onClick={function () { setFyConsentKey(fyKey); }}>
              {T2('Compute')} ({fySectionDiffableEvents.length} {T2('functions')})
            </KButton>
          </div>
        ) : (
          <>
            {fySectionPendingCount > 0 && (
              <div style={{ padding: "0 20px 16px", fontSize: 12, color: K.textMuted }}>
                {T2('Loading…')} ({fySectionDiffableEvents.length - fySectionPendingCount} / {fySectionDiffableEvents.length})
              </div>
            )}
            {fySectionFailedCount > 0 && (
              <div style={{ margin: "0 20px 16px", padding: "10px 14px", borderRadius: 10, background: K.dangerBg, border: "1px solid " + K.dangerBorder, color: K.danger, fontSize: 12, fontWeight: 600, display: "flex", alignItems: "center", gap: 10 }}>
                {fySectionFailedCount} {T2('functions failed to load')}
                <KButton size="sm" variant="danger" icon="refresh" onClick={function () { fetchMenusFor(fySectionDiffableEvents.map(function (e) { return e.id; })); }}>{T2('Retry')}</KButton>
              </div>
            )}
            {fySectionAgg.rows.length === 0 ? (
              <div style={{ padding: 24, textAlign: "center", color: K.textFaint, fontSize: 13 }}>
                {!sectionsLoaded
                  ? (sectionsError ? T2('Dish catalogue unavailable — see the notice above.') : T2('Loading…'))
                  : (fySectionPendingCount > 0 ? T2('Loading…') : T2('No menu changes in this financial year'))}
              </div>
            ) : (
              <>
                {/* biggest movers: hero small-multiples, so a long section list
                    always leads with the handful that actually matter */}
                {fySectionAgg.rows.length > 6 && (
                  <>
                    <div style={{ padding: "2px 20px 4px", fontSize: 11, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase", color: K.textFaint }}>
                      {T2('Biggest movers')} — 6 {T2('of')} {fySectionAgg.rows.length}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, padding: "6px 20px 16px" }}>
                      {fySectionAgg.rows.slice(0, 6).map(function (r) {
                        var net = r.added - r.removed;
                        return (
                          <div key={r.label} style={{ border: "1px solid " + K.line, borderRadius: 10, padding: "10px 12px", background: K.surface }}>
                            <div title={r.label} style={{ fontSize: 11.5, fontWeight: 700, color: K.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.label}</div>
                            <div style={{ display: "flex", height: 8, borderRadius: 999, overflow: "hidden", margin: "8px 0 6px", background: K.lineSoft }}>
                              <div style={{ width: (r.removed / fySectionAgg.maxVal * 50) + '%', background: K.danger }} />
                              <div style={{ width: (r.added / fySectionAgg.maxVal * 50) + '%', background: K.ok, marginLeft: "auto" }} />
                            </div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: net === 0 ? K.idle : (net > 0 ? K.ok : K.danger) }}>{net > 0 ? '+' : ''}{net}</div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* search, scoped to this panel only — same pattern as the
                    Functions list's own search box below */}
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 20px", borderTop: fySectionAgg.rows.length > 6 ? "1px solid " + K.lineSoft : "none", background: K.surfaceAlt }}>
                  <span style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
                    <span style={{ position: "absolute", left: 10, display: "flex", color: K.textFaint, pointerEvents: "none" }}>
                      <Icon name="search" size={12} strokeWidth={1.9} />
                    </span>
                    <input value={sectionQuery} onChange={function (e) { setSectionQuery(e.target.value); }}
                      placeholder={T2('Search section…')}
                      style={{ width: 200, padding: "6px 10px 6px 28px", borderRadius: 8, border: "1px solid " + K.lineStrong, background: K.surface, color: K.text, fontSize: 12.5, fontWeight: 600, fontFamily: K.fontBody }} />
                  </span>
                  <div style={{ marginLeft: "auto", fontSize: 11.5, color: K.textFaint, fontWeight: 600 }}>
                    {sectionRowsFiltered.length} / {fySectionAgg.rows.length} {T2('sections')}
                  </div>
                </div>

                {/* every section, one shared scale — bounded + scrollable once
                    the list gets long enough that an unbounded page would */}
                <div style={{ maxHeight: fySectionAgg.rows.length > 10 ? 460 : "none", overflowY: fySectionAgg.rows.length > 10 ? "auto" : "visible", padding: "4px 20px 8px" }}>
                  {sectionRowsFiltered.length === 0 && (
                    <div style={{ padding: 20, textAlign: "center", color: K.textFaint, fontSize: 13 }}>{T2('No section matches that search')}</div>
                  )}
                  {sectionRowsFiltered.map(function (r) {
                    var net = r.added - r.removed;
                    return (
                      <div key={r.label}
                        onMouseEnter={function (ev) { ev.currentTarget.style.background = K.surfaceAlt; }}
                        onMouseLeave={function (ev) { ev.currentTarget.style.background = "transparent"; }}
                        style={{ display: "grid", gridTemplateColumns: "190px 1fr 1fr 60px", alignItems: "center", gap: 0, padding: "6px 8px", borderRadius: 6, borderBottom: "1px solid " + K.lineSoft }}>
                        <div title={r.label} style={{ fontSize: 12.5, fontWeight: 700, color: K.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", paddingRight: 8 }}>{r.label}</div>
                        <div style={{ display: "flex", justifyContent: "flex-end" }}>
                          <div style={{ height: 8, width: (r.removed / fySectionAgg.maxVal * 100) + '%', background: K.danger, borderRadius: "3px 0 0 3px" }} />
                        </div>
                        <div>
                          <div style={{ height: 8, width: (r.added / fySectionAgg.maxVal * 100) + '%', background: K.ok, borderRadius: "0 3px 3px 0" }} />
                        </div>
                        <div style={{ textAlign: "right", fontSize: 12, fontWeight: 700, color: net === 0 ? K.idle : (net > 0 ? K.ok : K.danger), fontVariantNumeric: "tabular-nums" }}>
                          {net > 0 ? '+' : ''}{net}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: "flex", justifyContent: "center", gap: 18, padding: "10px 20px 4px", fontSize: 11.5, color: K.textMuted }}>
                  <span><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: K.danger, marginRight: 5 }} />{T2('Removed')}</span>
                  <span><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: K.ok, marginRight: 5 }} />{T2('Added')}</span>
                </div>
              </>
            )}
          </>
        )}

        <div style={{ padding: "12px 20px", fontSize: 11.5, color: K.textMuted, background: K.surfaceAlt, borderTop: "1px solid " + K.lineSoft, lineHeight: 1.5 }}>
          {T2('Rows sorted by total change (added + removed), highest first. Bars share one scale across both columns. "Not diffable" covers both functions whose Items tab was never opened and ones with nothing sensible to diff against (no package, or a package with no baseline dishes) — same data-quality rule as the rest of this report.')}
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
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "14px 20px", borderBottom: "1px solid " + K.lineSoft }}>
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
          <span style={{ position: "relative", display: "inline-flex", alignItems: "center", marginLeft: "auto" }}>
            <span style={{ position: "absolute", left: 11, display: "flex", color: K.textFaint, pointerEvents: "none" }}>
              <Icon name="search" size={13} strokeWidth={1.9} />
            </span>
            <input value={searchQuery} onChange={function (e) { setSearchQuery(e.target.value); }}
              placeholder={T2('Search guest, venue, package or sales person…')}
              style={{ width: 240, padding: "8px 11px 8px 30px", borderRadius: 8, border: "1px solid " + K.lineStrong, background: K.surfaceAlt, color: K.text, fontSize: 13, fontWeight: 600, fontFamily: K.fontBody }} />
          </span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {[T2('Guest'), T2('Venue'), T2('Pax'), T2('Package'), T2('Sales person'), T2('Data quality')].map(function (h, i) {
                  return <th key={i} style={{ textAlign: i === 2 ? "right" : "left", padding: "10px 16px", borderBottom: "1px solid " + K.line, color: K.textMuted, fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.03em" }}>{h}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr><td colSpan={6} style={{ padding: 24, textAlign: "center", color: K.textFaint, fontSize: 13 }}>{T2('No functions match these filters')}</td></tr>
              )}
              {pageGroups.map(function (g) {
                return (
                  <React.Fragment key={g.date}>
                    <tr>
                      <td colSpan={6} style={{ padding: "10px 16px 5px", fontSize: 11, fontWeight: 700, letterSpacing: "0.03em", textTransform: "uppercase", color: K.textFaint, background: K.surfaceAlt, borderBottom: "1px solid " + K.lineSoft }}>
                        {dateGroupLabel(g.date)} — {g.rows.length} {g.rows.length === 1 ? T2('function') : T2('functions')}
                      </td>
                    </tr>
                    {g.rows.map(function (e) {
                      var pkgName = resolvePkgName(e.menu_package || e.menuPackage);
                      var sp = salesPersonBucket(e);
                      var report = pageReports[e.id] || null;
                      var qt = quickTier(e);
                      var counts = report ? diffCounts(report.diff) : null;
                      return (
                        <tr key={e.id} onClick={function () { openEvent(e); }} style={{ cursor: "pointer" }}
                          onMouseEnter={function (ev) { ev.currentTarget.style.background = K.surfaceAlt; }}
                          onMouseLeave={function (ev) { ev.currentTarget.style.background = "transparent"; }}>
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
                  </React.Fragment>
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
