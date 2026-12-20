// Ambria FnB — Booked Functions View (Sales)
// V78: list of already-booked events, so sales can open the Event Menu Builder to
// correct/update menu + service items post-booking (separate from Proposals, which
// are pre-booking drafts). Place in: src/components/BookedFunctionsView.jsx

import React, { useState, useEffect, useMemo, useRef } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows, dbSubscribe } from '../lib/db.js';
import { TODAY } from '../utils/helpers.js';
import { useIsMobile } from '../utils/useIsMobile.js';
import EventMenuBuilderView from './EventMenuBuilderView.jsx';
import { MENU_PACKAGE_NAMES } from '../data/menuPackages.js';
import { resolveEffectiveFunctionType } from '../lib/eventItems.js';
import { LmsReviewPanel } from './LmsReviewPanel.jsx';

// events.date isn't always stored as ISO "YYYY-MM-DD" (LMS sync / manual entry
// sometimes leaves "17-Oct-2025"-style strings), so a plain string sort/ORDER BY
// mis-sorts. Parse both shapes into a real timestamp for sorting purposes.
var MONTH_MAP = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
function parseEventDate(s) {
  if (!s) return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  m = /^(\d{1,2})-([A-Za-z]{3,})-(\d{4})$/.exec(s);
  if (m) {
    var mi = MONTH_MAP[m[2].slice(0, 3).toLowerCase()];
    if (mi != null) return new Date(+m[3], mi, +m[1]).getTime();
  }
  var t = Date.parse(s);
  return isNaN(t) ? null : t;
}

export function BookedFunctionsView({ lang = "en", currentUser = null, kitchenTracking = null, setKitchenTracking = null }) {
  var T2 = function(s) { return T(s, lang); };
  var isMobile = useIsMobile();

  var [events, setEvents]       = useState([]);
  var [loading, setLoading]     = useState(true);
  var [loadError, setLoadError] = useState(null);
  var [searchQ, setSearchQ]     = useState('');
  var [fFrom, setFFrom]         = useState(''); // date filter — inclusive, "" = no bound
  var [fTo, setFTo]             = useState('');
  var [fVenue, setFVenue]       = useState('');
  var [fMadeBy, setFMadeBy]     = useState('');
  var [fFpStatus, setFFpStatus] = useState(''); // '' | 'none' | 'made' | 'locked' | 'sent'
  var [fPackage, setFPackage]   = useState('');
  // null = the default upcoming-first date order; clicking a header switches
  // to sorting by that column, clicking it again flips asc/desc.
  var [sortKey, setSortKey]     = useState(null);
  var [sortDir, setSortDir]     = useState(1);
  function toggleSort(key) {
    if (sortKey === key) setSortDir(function(d){ return -d; });
    else { setSortKey(key); setSortDir(1); }
  }
  var FP_RANK = { none: 0, made: 1, locked: 2, sent: 3 };
  var [menuBuilderEvent, setMenuBuilderEvent] = useState(null);
  var [menuBuilderTab, setMenuBuilderTab]     = useState('items');
  var [menuBuilderAutoPrint, setMenuBuilderAutoPrint] = useState(false);
  var [fpMap, setFpMap]         = useState({}); // event_id -> {locked, locked_by, sent_to_kitchen}
  // MENU_PACKAGE_NAMES (this app's own `menu_packages` table) hydrates
  // asynchronously after boot and is a plain mutable module binding, not
  // React state — pkgVer forces the Package filter's options to recompute
  // once that hydration (or a later Packages-tab save) actually lands,
  // same pattern MenuBuilderView/MenuEditor/MenuPackagesView already use.
  var [pkgVer, setPkgVer] = useState(0);
  useEffect(function(){
    var h = function(){ setPkgVer(function(v){ return v + 1; }); };
    window.addEventListener('ambria:menu-packages-refreshed', h);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', h); };
  }, []);

  // Only admins may open the Menu Builder from here — Head Chef (and
  // everyone else) can still view this list and jump into the Function
  // Plan, just not re-edit the menu post-booking.
  var isAdmin = !!(currentUser && currentUser.role === 'admin');

  // `background` is true for a realtime-triggered refresh — it must NOT flip
  // `loading` back to true (the "60+ row UPDATE burst every ~15min from the
  // LMS sync's own events upsert" case below): doing so re-showed the full
  // ⏳ spinner over an already-loaded list on every single one of those rows,
  // which is what read as "glitching and refreshing continuously" — the
  // table itself was fine each time, but the loading flash made it look like
  // the page was stuck in a reload loop. Only the real first load (and an
  // explicit Retry click) should show that spinner.
  async function loadEvents(background) {
    if (!background) setLoading(true);
    try {
      var rows = await fetchAllRows(function(){
        return supabase.from('events').select('*')
          .or('is_deleted.is.null,is_deleted.eq.false')
          .order('date', { ascending: true });
      });
      setEvents(rows || []);
      setLoadError(null);
    } catch (e) {
      console.error('[BookedFunctions] loadEvents failed:', e);
      if (!background) setEvents([]);
      setLoadError('Could not load booked functions: ' + (e.message || e));
    } finally {
      if (!background) setLoading(false);
    }
  }

  async function loadFpStatuses() {
    try {
      var rows = await fetchAllRows(function(){
        return supabase.from('event_function_plans').select('event_id, locked, locked_by, sent_to_kitchen, created_by, chef_ack_by, chef_ack_at');
      });
      var map = {};
      (rows || []).forEach(function(r){ map[r.event_id] = { locked: !!r.locked, locked_by: r.locked_by || '', sent_to_kitchen: !!r.sent_to_kitchen, created_by: r.created_by || '', chef_ack_by: r.chef_ack_by || '', chef_ack_at: r.chef_ack_at || '' }; });
      setFpMap(map);
    } catch (e) {
      console.error('[BookedFunctions] loadFpStatuses failed:', e);
      setLoadError('Could not load Function Plan statuses: ' + (e.message || e));
    }
  }

  useEffect(function(){ loadEvents(); loadFpStatuses(); }, []);

  // Admin-only "needs review" count — lms-sync's own flags (see
  // supabase/migrations/20261220000000_lms_sync_review.sql) plus the
  // pre-existing lms_missing_since signal, surfaced here instead of only in
  // Supabase Edge Function logs. This is exactly the gap that let the
  // 2026-11-15 incident (26 real functions hidden) sit unnoticed for over a
  // month — see LmsReviewPanel.jsx for the full story.
  var [lmsReviewCount, setLmsReviewCount] = useState(0);
  var [showLmsReview, setShowLmsReview] = useState(false);
  var loadLmsReviewCount = function(){
    if (!isAdmin) return;
    Promise.all([
      supabase.from('lms_sync_review').select('id', { count: 'exact', head: true }).eq('status', 'open'),
      supabase.from('events').select('id', { count: 'exact', head: true }).or('is_deleted.is.null,is_deleted.eq.false').not('lms_missing_since', 'is', null),
    ]).then(function(results){
      var a = results[0].count || 0, b = results[1].count || 0;
      setLmsReviewCount(a + b);
    }).catch(function(e){ console.error('[BookedFunctions] lms review count failed:', e); });
  };
  useEffect(function(){ loadLmsReviewCount(); }, [isAdmin]);
  useEffect(function(){
    if (!isAdmin) return undefined;
    var u1 = dbSubscribe('lms_sync_review', loadLmsReviewCount);
    var u2 = dbSubscribe('events', loadLmsReviewCount);
    return function(){ u1(); u2(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  // This screen used to fetch `events`/`event_function_plans` once on mount
  // with no realtime at all — unlike App.jsx's own `events` state, which does
  // subscribe. Any menu/package change, "Mark menu built", or FP lock made
  // elsewhere (Dashboard, Kitchen Hub, this screen's own Menu Builder modal on
  // a different tab) went unnoticed here until the user navigated away and
  // back. Full re-fetch on any change — same "small table, cheap to re-pull"
  // approach App.jsx already uses for menu_packages/role_definitions.
  //
  // Debounced, and always a BACKGROUND reload (see loadEvents' own comment):
  // the LMS sync Edge Function (see MEMORY.md) upserts the whole `events`
  // table on a timer across every open device, which fires this subscription
  // dozens of times in a single burst — one postgres_changes event per row it
  // touches, not one per sync run. Reacting to each of those individually
  // meant ~80 consecutive full-table re-fetches (each flashing the spinner,
  // before this fix) every time a sync burst landed. Collapsing a burst into
  // one trailing re-fetch, ~1.2s after the LAST change in it, cuts that to
  // the one refresh that actually matters.
  var reloadTimerRef = useRef(null);
  useEffect(function(){
    function debouncedReload(){
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = setTimeout(function(){ loadEvents(true); }, 1200);
    }
    var u1 = dbSubscribe('events', debouncedReload);
    var u2 = dbSubscribe('event_function_plans', function(){ loadFpStatuses(); });
    return function(){ u1(); u2(); if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // not created (no row yet) → made, editable → locked (frozen, not yet sent)
  // → sent to kitchen (Mark Final). "Lock" alone freezes editing without
  // notifying Kitchen; only "Mark Final" sets sent_to_kitchen — so a locked
  // FP is NOT necessarily one Kitchen has actually seen. These used to share
  // one "Locked" bucket, which made it impossible to tell "drafted and
  // frozen for review" apart from "actually released to Kitchen" from this
  // list alone.
  function fpStatusFor(ev) {
    var row = fpMap[ev.id];
    if (!row) return { key: 'none', label: T2('Not made'), color: C.muted, bg: C.bg, border: C.border };
    if (row.sent_to_kitchen) return { key: 'sent', label: T2('Sent to Kitchen'), color: C.blue, bg: C.blueBg, border: C.blueBorder };
    if (row.locked) return { key: 'locked', label: T2('Locked'), color: C.green, bg: C.greenBg, border: C.greenBorder };
    return { key: 'made', label: T2('Made'), color: C.amber, bg: C.amberBg, border: C.amberBorder };
  }

  function madeByFor(ev) {
    var row = fpMap[ev.id];
    if (!row) return '';
    return row.locked_by || row.created_by || '';
  }

  // Head Chef's one-way "I've seen this FP" stamp (pressed from the print
  // view, head_chef role only) — null until acknowledged.
  function chefAckFor(ev) {
    var row = fpMap[ev.id];
    if (!row || !row.chef_ack_by) return null;
    return { by: row.chef_ack_by, at: row.chef_ack_at };
  }

  function openMenuBuilder(ev, tab) {
    if (tab !== 'fp' && !isAdmin) return; // menu edits are admin-only from this list
    setMenuBuilderTab(tab || 'items');
    setMenuBuilderAutoPrint(false); // only openMenuPrint below should ever set this true
    setMenuBuilderEvent(ev);
  }
  // Jumps straight to the plain dish-list Print Menu (see MenuPrintView),
  // same shortcut pattern as the FP button jumping into the Function Plan —
  // viewing it is not an admin-only action (the FP tab itself isn't gated).
  function openMenuPrint(ev) {
    setMenuBuilderTab('fp');
    setMenuBuilderAutoPrint(true);
    setMenuBuilderEvent(ev);
  }
  function closeMenuBuilder() {
    loadEvents();
    loadFpStatuses();
    setMenuBuilderEvent(null);
    setMenuBuilderTab('items');
    setMenuBuilderAutoPrint(false);
  }

  // Dropdown option lists, derived from whatever's actually in the data —
  // never a hardcoded list that can quietly drift from it (see the Edit
  // Function venue dropdown bug from earlier: a hand-typed list missing a
  // venue someone had already added elsewhere).
  var venueOptions = useMemo(function(){
    var set = new Set();
    events.forEach(function(e){ if (e.venue) set.add(e.venue); });
    return Array.from(set).sort();
  }, [events]);
  var packageOptions = useMemo(function(){
    // events.menu_package can also hold a raw LMS/contract package name
    // (lms-sync stamps whatever string the LMS contract carried, which
    // doesn't always match this app's own menu_packages naming — different
    // spacing/hyphenation, or a package never created here at all) — only
    // offer names that are genuinely one of this app's own packages, so the
    // dropdown doesn't mix the two lists.
    var set = new Set();
    var appNames = new Set(MENU_PACKAGE_NAMES);
    events.forEach(function(e){ var p = e.menu_package || e.menuPackage; if (p && appNames.has(p)) set.add(p); });
    return Array.from(set).sort();
  }, [events, pkgVer]);
  var madeByOptions = useMemo(function(){
    var set = new Set();
    events.forEach(function(e){ var mb = madeByFor(e); if (mb) set.add(mb); });
    return Array.from(set).sort();
  }, [events, fpMap]);
  var hasActiveFilters = !!(fFrom || fTo || fVenue || fMadeBy || fFpStatus || fPackage);
  function clearFilters() { setFFrom(''); setFTo(''); setFVenue(''); setFMadeBy(''); setFFpStatus(''); setFPackage(''); }

  var filteredList = useMemo(function(){
    var q = searchQ.trim().toLowerCase();
    var qDigits = searchQ.replace(/\D/g, '');
    var fromTs = fFrom ? parseEventDate(fFrom) : null;
    var toTs = fTo ? parseEventDate(fTo) : null;
    var base = events.filter(function(e){
      // Possibly-cancelled (flagged missing from the LMS sync) functions are
      // dropped from this list entirely rather than shown with a badge. The
      // underlying events row is untouched -- auto-delete on this signal is
      // still permanently disabled (see lms-sync/index.ts) -- this just
      // keeps it off what staff act on day-to-day.
      if (e.lms_missing_since) return false;
      if (q) {
        var matches = (e.guest || '').toLowerCase().includes(q) || (e.venue || '').toLowerCase().includes(q);
        if (!matches && qDigits.length >= 3) {
          var phone = ((e.lms_raw && e.lms_raw.fisc_client_mobile) || '').replace(/\D/g, '');
          matches = !!(phone && phone.includes(qDigits));
        }
        if (!matches) return false;
      }
      if (fVenue && e.venue !== fVenue) return false;
      if (fPackage && (e.menu_package || e.menuPackage) !== fPackage) return false;
      if (fMadeBy && madeByFor(e) !== fMadeBy) return false;
      if (fFpStatus && fpStatusFor(e).key !== fFpStatus) return false;
      if (fromTs != null || toTs != null) {
        var ts = parseEventDate(e.date);
        if (ts == null) return false; // undated row can't satisfy an explicit date range
        if (fromTs != null && ts < fromTs) return false;
        if (toTs != null && ts > toTs) return false;
      }
      return true;
    });
    if (sortKey) {
      var dir = sortDir;
      var valueFor = function(e) {
        if (sortKey === 'guest') return (e.guest || '').toLowerCase();
        if (sortKey === 'venue') return (e.venue || '').toLowerCase();
        if (sortKey === 'date') return parseEventDate(e.date);
        if (sortKey === 'pax') return Number(e.pax) || 0;
        if (sortKey === 'menu_package') return (e.menu_package || e.menuPackage || '').toLowerCase();
        if (sortKey === 'fp') return FP_RANK[fpStatusFor(e).key] != null ? FP_RANK[fpStatusFor(e).key] : 0;
        if (sortKey === 'made_by') return madeByFor(e) ? madeByFor(e).toLowerCase() : null;
        return 0;
      };
      return base.slice().sort(function(a, b){
        var va = valueFor(a), vb = valueFor(b);
        // Nulls (no date / no package) always sort last, in either direction —
        // "no menu package yet" isn't meaningfully before or after any named one.
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        if (va < vb) return -1 * dir;
        if (va > vb) return 1 * dir;
        return 0;
      });
    }
    var todayTs = parseEventDate(TODAY);
    return base.slice().sort(function(a, b){
      var ta = parseEventDate(a.date), tb = parseEventDate(b.date);
      var aUp = ta != null && (todayTs == null || ta >= todayTs);
      var bUp = tb != null && (todayTs == null || tb >= todayTs);
      if (aUp !== bUp) return aUp ? -1 : 1; // upcoming functions first
      if (ta == null && tb == null) return 0;
      if (ta == null) return 1;
      if (tb == null) return -1;
      return aUp ? (ta - tb) : (tb - ta); // upcoming: soonest first · past: most recent first
    });
  }, [events, searchQ, sortKey, sortDir, fFrom, fTo, fVenue, fMadeBy, fFpStatus, fPackage, fpMap]);

  // This list can run past 900 cards/rows — render only the first page's
  // worth and let "Load more" grow it, instead of mounting every one at once.
  var BF_PAGE_SIZE = 60;
  var [bfVisibleCount, setBfVisibleCount] = useState(BF_PAGE_SIZE);
  useEffect(function(){ setBfVisibleCount(BF_PAGE_SIZE); }, [searchQ, fFrom, fTo, fVenue, fMadeBy, fFpStatus, fPackage]);
  var visibleList = filteredList.slice(0, bfVisibleCount);

  if (menuBuilderEvent) {
    return (
      <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 100, background: C.bg }}>
        <EventMenuBuilderView event={menuBuilderEvent} onClose={closeMenuBuilder} lang={lang} currentUser={currentUser} initialTab={menuBuilderTab} autoOpenMenuPrint={menuBuilderAutoPrint} kitchenTracking={kitchenTracking} setKitchenTracking={setKitchenTracking} />
      </div>
    );
  }

  return (
    <div style={{ padding: isMobile ? "16px 12px" : "24px 20px", maxWidth: 1280, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: isMobile ? 19 : 22, fontWeight: 700, color: C.text, fontFamily: "var(--font-display)", letterSpacing: 0.3 }}>
          📅 {T2("Booked Functions")}
        </div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>
          {T2("Already-booked events — open one to correct or update its menu and service items.")}
        </div>
      </div>

      {loadError && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12.5, color: C.red }}>
          <span style={{ flex: 1 }}>⚠ {T2(loadError)}</span>
          <button onClick={function(){ loadEvents(); loadFpStatuses(); }}
            style={{ padding: "5px 12px", borderRadius: 6, background: C.red, border: "none", color: "#fff", fontSize: 11.5, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>
            {T2("Retry")}
          </button>
        </div>
      )}

      {isAdmin && lmsReviewCount > 0 && (
        <div onClick={function(){ setShowLmsReview(true); }}
          style={{ display: "flex", alignItems: "center", gap: 10, background: C.amberBg, border: "1px solid " + C.amberBorder, borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12.5, color: C.amber, cursor: "pointer" }}>
          <span style={{ flex: 1 }}>⚠ {lmsReviewCount} {lmsReviewCount === 1 ? T2("LMS function needs review") : T2("LMS functions need review")}</span>
          <span style={{ fontWeight: 700 }}>{T2("Review")} →</span>
        </div>
      )}
      {showLmsReview && <LmsReviewPanel lang={lang} currentUser={currentUser} onClose={function(){ setShowLmsReview(false); }} />}

      {/* Filter bar */}
      <div style={{ display: "flex", gap: 10, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        <input value={searchQ} onChange={function(e){ setSearchQ(e.target.value); }}
          placeholder={T2("Search guest name, venue or contact number…")}
          style={{ flex: 1, minWidth: 200, padding: "8px 12px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface, fontSize: 13, color: C.text }} />
        <span style={{ fontSize: 12, color: C.muted, marginLeft: 4 }}>
          {filteredList.length} {filteredList.length === 1 ? T2("function") : T2("functions")}
        </span>
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: C.muted }}>
          {T2("From")}
          <input type="date" value={fFrom} onChange={function(e){ setFFrom(e.target.value); }}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid " + (fFrom ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text }} />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: C.muted }}>
          {T2("To")}
          <input type="date" value={fTo} onChange={function(e){ setFTo(e.target.value); }}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid " + (fTo ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text }} />
        </label>
        <select value={fVenue} onChange={function(e){ setFVenue(e.target.value); }}
          style={{ padding: "7px 9px", borderRadius: 7, border: "1px solid " + (fVenue ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text }}>
          <option value="">{T2("All venues")}</option>
          {venueOptions.map(function(v){ return <option key={v} value={v}>{v}</option>; })}
        </select>
        <select value={fMadeBy} onChange={function(e){ setFMadeBy(e.target.value); }}
          style={{ padding: "7px 9px", borderRadius: 7, border: "1px solid " + (fMadeBy ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text }}>
          <option value="">{T2("All sales")}</option>
          {madeByOptions.map(function(v){ return <option key={v} value={v}>{v}</option>; })}
        </select>
        <select value={fFpStatus} onChange={function(e){ setFFpStatus(e.target.value); }}
          style={{ padding: "7px 9px", borderRadius: 7, border: "1px solid " + (fFpStatus ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text }}>
          <option value="">{T2("All FP status")}</option>
          <option value="none">{T2("Not made")}</option>
          <option value="made">{T2("Made")}</option>
          <option value="locked">{T2("Locked")}</option>
          <option value="sent">{T2("Sent to Kitchen")}</option>
        </select>
        <select value={fPackage} onChange={function(e){ setFPackage(e.target.value); }}
          style={{ padding: "7px 9px", borderRadius: 7, border: "1px solid " + (fPackage ? C.gold : C.border), background: C.surface, fontSize: 12.5, color: C.text, maxWidth: 200 }}>
          <option value="">{T2("All packages")}</option>
          {packageOptions.map(function(v){ return <option key={v} value={v}>{v}</option>; })}
        </select>
        {hasActiveFilters && (
          <button onClick={clearFilters}
            style={{ padding: "7px 12px", borderRadius: 7, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            ↺ {T2("Reset")}
          </button>
        )}
      </div>

      {loading && (
        <div style={{ padding: "60px 20px", textAlign: "center", color: C.muted }}>
          <div style={{ fontSize: 24, marginBottom: 8 }}>⏳</div>
          <div style={{ fontSize: 13 }}>{T2("Loading booked functions…")}</div>
        </div>
      )}

      {!loading && filteredList.length === 0 && (
        <div style={{ background: C.surface, borderRadius: 14, border: "1px dashed " + C.border, padding: "60px 24px", textAlign: "center" }}>
          <div style={{ fontSize: 48, marginBottom: 14 }}>🗂️</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.text, fontFamily: "var(--font-display)", marginBottom: 6 }}>
            {events.length === 0 ? T2("No booked functions yet") : T2("No matches")}
          </div>
          <div style={{ fontSize: 13, color: C.muted, maxWidth: 420, margin: "0 auto", lineHeight: 1.5 }}>
            {events.length === 0
              ? T2("Booked functions appear here once an event is confirmed.")
              : T2("Try clearing search.")}
          </div>
        </div>
      )}

      {!loading && filteredList.length > 0 && isMobile && (
        /* ── Mobile: stacked cards — a 6-column grid row has nowhere to go
           on a phone, so each event becomes its own card with labelled
           fields instead of shrinking columns past readability. ── */
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {visibleList.map(function(ev){
            var fpSt = fpStatusFor(ev);
            return (
              <div key={ev.id} style={{ background: C.surface, borderRadius: 12, border: "1px solid " + C.border, padding: "14px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14.5, color: C.text }}>{ev.guest || T2("Function")}</div>
                    <div style={{ fontSize: 11.5, color: C.muted, marginTop: 2 }}>{resolveEffectiveFunctionType(ev) || '—'}</div>
                  </div>
                  <span style={{ fontSize: 10.5, fontWeight: 700, padding: "3px 9px", borderRadius: 20, color: fpSt.color, background: fpSt.bg, border: "1px solid " + fpSt.border, whiteSpace: "nowrap" }}>
                    {T2("FP")}: {fpSt.label}
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 10px", marginTop: 12, paddingTop: 12, borderTop: "1px solid " + C.border }}>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Venue")}</div>
                    <div style={{ fontSize: 12.5, color: C.text, marginTop: 2 }}>{ev.venue || '—'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Date")}</div>
                    <div style={{ fontSize: 12.5, color: C.text, marginTop: 2 }}>{ev.date || '—'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Pax")}</div>
                    <div style={{ fontSize: 12.5, color: C.text, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{ev.pax != null ? ev.pax : '—'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Menu Package")}</div>
                    <div style={{ fontSize: 12.5, color: C.text, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.menu_package || ev.menuPackage || T2("Custom")}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Made By")}</div>
                    <div style={{ fontSize: 12.5, color: C.text, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{madeByFor(ev) || '—'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, color: C.faint, textTransform: "uppercase", letterSpacing: 0.4 }}>{T2("Chef Ack")}</div>
                    <div style={{ fontSize: 12.5, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: chefAckFor(ev) ? C.green : C.muted }}>
                      {chefAckFor(ev) ? ('✓ ' + chefAckFor(ev).by) : '—'}
                    </div>
                    {(function(){
                      // Small in-house Restro bookings (<50 pax at "Ambria
                      // Restro"/"AR") get a "From Restro Kitchen" marker
                      // under the chef-ack line — same rule the public FP
                      // hub and Build-menu cards use.
                      var _rv = String(ev.venue || '').trim().toLowerCase();
                      var isSmallRestro = (_rv === 'ambria restro' || _rv === 'ar') && (Number(ev.pax) || 0) < 50;
                      if (!isSmallRestro) return null;
                      return <div style={{ fontSize: 10.5, fontWeight: 700, color: "#8A5A00", marginTop: 3, whiteSpace: "nowrap" }}>{T2("From Restro Kitchen")}</div>;
                    })()}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                  <button onClick={function(){ openMenuBuilder(ev, 'items'); }} disabled={!isAdmin} title={isAdmin ? '' : T2("Admin only")}
                    style={{ flex: 1, padding: "9px 10px", borderRadius: 8, background: "#8A70C8", border: "none", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: isAdmin ? "pointer" : "not-allowed", opacity: isAdmin ? 1 : 0.4 }}>
                    🍽 {T2("Menu")}
                  </button>
                  <button onClick={function(){ openMenuBuilder(ev, 'fp'); }}
                    style={{ flex: 1, padding: "9px 10px", borderRadius: 8, background: fpSt.color, border: "none", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                    📋 {T2("FP")}
                  </button>
                  <button onClick={function(){ openMenuPrint(ev); }} title={T2("Print Menu")}
                    style={{ flex: 1, padding: "9px 10px", borderRadius: 8, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                    🖨 {T2("Print")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && filteredList.length > 0 && !isMobile && (()=>{
        var sortHead = function(key, label, align) {
          var on = sortKey === key;
          return (
            <button onClick={function(){ toggleSort(key); }}
              style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "none", border: "none", padding: 0,
                cursor: "pointer", font: "inherit", color: on ? C.text : "inherit", letterSpacing: "inherit",
                textTransform: "inherit", justifyContent: align === "right" ? "flex-end" : "flex-start", width: "100%" }}>
              {label}
              <span style={{ fontSize: 9, opacity: on ? 1 : 0.35 }}>{on && sortDir < 0 ? "▼" : "▲"}</span>
            </button>
          );
        };
        return (
        <div style={{ background: C.surface, borderRadius: 12, border: "1px solid " + C.border, overflow: "hidden" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1.3fr 0.7fr 0.8fr 0.4fr 0.8fr 0.75fr 0.85fr 0.85fr 1.3fr", gap: 8, padding: "10px 14px", background: C.bg, fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, borderBottom: "1px solid " + C.border }}>
            <div>{sortHead('guest', T2("Guest / Event"))}</div>
            <div>{sortHead('venue', T2("Venue"))}</div>
            <div>{sortHead('date', T2("Date"))}</div>
            <div style={{ textAlign: "right" }}>{sortHead('pax', T2("Pax"), "right")}</div>
            <div>{sortHead('menu_package', T2("Menu Package"))}</div>
            <div>{sortHead('fp', T2("FP Status"))}</div>
            <div>{sortHead('made_by', T2("Made By"))}</div>
            <div>{T2("Chef Ack")}</div>
            <div style={{ textAlign: "right" }}>{T2("Actions")}</div>
          </div>

          {visibleList.map(function(ev){
            var fpSt = fpStatusFor(ev);
            var madeBy = madeByFor(ev);
            var chefAck = chefAckFor(ev);
            return (
              <div key={ev.id}
                style={{ display: "grid", gridTemplateColumns: "1.3fr 0.7fr 0.8fr 0.4fr 0.8fr 0.75fr 0.85fr 0.85fr 1.3fr", gap: 8, padding: "12px 14px", fontSize: 13, color: C.text, borderBottom: "1px solid " + C.border, alignItems: "center" }}>
                <div>
                  <div style={{ fontWeight: 700 }}>{ev.guest || T2("Function")}</div>
                  <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{resolveEffectiveFunctionType(ev) || '—'}</div>
                </div>
                <div style={{ fontSize: 12 }}>{ev.venue || '—'}</div>
                <div style={{ fontSize: 12 }}>{ev.date || <span style={{color:C.muted}}>—</span>}</div>
                <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{ev.pax != null ? ev.pax : '—'}</div>
                <div style={{ fontSize: 12, color: C.muted }}>{ev.menu_package || ev.menuPackage || <span>{T2("Custom")}</span>}</div>
                <div>
                  <span style={{ fontSize: 10.5, fontWeight: 700, padding: "3px 9px", borderRadius: 20, color: fpSt.color, background: fpSt.bg, border: "1px solid " + fpSt.border, whiteSpace: "nowrap" }}>
                    {fpSt.label}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{madeBy || '—'}</div>
                <div title={chefAck && chefAck.at ? new Date(chefAck.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : undefined}
                  style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>
                  <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: chefAck ? C.green : C.muted }}>
                    {chefAck ? ('✓ ' + chefAck.by) : '—'}
                  </div>
                  {(function(){
                    var _rv = String(ev.venue || '').trim().toLowerCase();
                    var isSmallRestro = (_rv === 'ambria restro' || _rv === 'ar') && (Number(ev.pax) || 0) < 50;
                    if (!isSmallRestro) return null;
                    return <div style={{ fontSize: 10, fontWeight: 700, color: "#8A5A00", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{T2("From Restro Kitchen")}</div>;
                  })()}
                </div>
                <div style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}>
                  <button onClick={function(){ openMenuBuilder(ev, 'items'); }} disabled={!isAdmin} title={isAdmin ? T2("Open Menu Builder") : T2("Admin only")}
                    style={{ padding: "5px 10px", borderRadius: 6, background: "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: isAdmin ? "pointer" : "not-allowed", opacity: isAdmin ? 1 : 0.4 }}>
                    🍽 {T2("Menu")}
                  </button>
                  <button onClick={function(){ openMenuBuilder(ev, 'fp'); }} title={T2("Open Function Plan")}
                    style={{ padding: "5px 10px", borderRadius: 6, background: fpSt.color, border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    📋 {T2("FP")}
                  </button>
                  <button onClick={function(){ openMenuPrint(ev); }} title={T2("Print Menu")}
                    style={{ padding: "5px 10px", borderRadius: 6, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    🖨
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        );
      })()}

      {bfVisibleCount < filteredList.length && (
        <div style={{ textAlign: "center", marginTop: 14 }}>
          <button onClick={function(){ setBfVisibleCount(function(v){ return v + BF_PAGE_SIZE; }); }}
            style={{ padding: "9px 22px", borderRadius: 999, border: "1px solid " + C.border, background: C.surface, color: C.text, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
            {T2("Load more")} ({filteredList.length - bfVisibleCount} {T2("more")})
          </button>
        </div>
      )}

      {/* Footer */}
      <div style={{ marginTop: 18, textAlign: "center", fontSize: 11, color: C.muted }}>
        {T2("Signed in as")} <b style={{ color: C.text }}>{(currentUser && currentUser.name) || '—'}</b> · {T2("role")}: <b style={{ color: C.text }}>{(currentUser && currentUser.role) || '—'}</b>
        <span style={{ marginLeft: 10 }}>· {visibleList.length} {T2("of")} {filteredList.length} {T2("shown")}</span>
      </div>
    </div>
  );
}

export default BookedFunctionsView;
