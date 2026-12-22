// Ambria FnB — Public Function Plan hub
// An unauthenticated, link-shareable page listing upcoming functions, for
// people with no app login (venue/vendor partners) who just need to see a
// function's printed FP once it exists. Reached via ?fp=1 on the live URL —
// App.jsx checks for that before the login gate and renders this instead of
// LoginScreen.
//
// Deliberately self-contained via the public-fp-view edge function rather
// than reusing the main app's boot-loaded `events`/MENU_PACKAGES/etc. state:
// that global state is only populated for an authenticated, is_active_staff()
// session once RLS Stage 2 is live, and even before Stage 2, those tables
// hold a lot more than an anonymous visitor should see (client contact
// numbers, internal notes, ODC transport cost...). public-fp-view returns
// one audited, explicitly-projected payload instead — see its own header for
// the full reasoning, including why EventMenuBuilderView takes a `preload`
// prop here rather than being left to fetch (and, for a never-opened event,
// WRITE) these tables itself.
// Clicking a ready function mounts the existing EventMenuBuilderView in its
// FP-print mode (autoOpenPrint) — the printed sheet itself is NOT redesigned
// here, this file only adds the list in front of it.
// Place in: src/components/PublicFPHub.jsx

import React, { useState, useEffect, useMemo } from "react";
import { T } from '../data/translations.js';
import { K, type } from '../utils/theme.js';
import { Icon } from './Icons.jsx';
import { KStableLabel } from './KitchenUI.jsx';
import { supabase } from '../lib/supabase.js';
import { safeArr, TODAY, TOMORROW, localDateStr } from '../utils/helpers.js';
import { EventMenuBuilderView } from './EventMenuBuilderView.jsx';
import { buildDishMasterMap, buildDeptConfigs } from '../lib/dbConfig.js';
import { hydrateMenuPackages, hydrateMenuPackageSections, hydrateMenuPackageNoAutoOverrides, hydrateMenuPackageAltGroupOverrides } from '../data/menuPackages.js';
import { hydrateRecipeData } from '../data/recipeData.js';
import { hydrateSalesConfigs } from '../data/salesConfig.js';

export function PublicFPHub({ lang = "en" }) {
  var T2 = function(s) { return T(s, lang); };

  // ── Build freshness check — this page is reached via a bookmarked/shared
  // link with no login step to naturally force a reload, so a tab left open
  // (or revisited from an old history entry/GitHub Pages CDN edge that
  // hasn't caught up yet) could otherwise keep running a stale build
  // indefinitely after a newer one ships, even though this app's service
  // worker (vite.config.js's V96 note) no longer caches anything itself.
  // Compares the entry script this page is actually running (its own
  // <script type="module"> tag's src, which Vite content-hashes per build)
  // against whatever index.html a fresh, uncached fetch returns right now —
  // a mismatch means a newer build is live, so reload once to pick it up.
  useEffect(function(){
    try {
      var current = document.querySelector('script[type="module"][src*="/assets/"]');
      var currentSrc = current && current.getAttribute('src');
      if (!currentSrc) return;
      fetch(window.location.pathname, { cache: 'no-store' })
        .then(function(res){ return res.ok ? res.text() : null; })
        .then(function(html){
          if (!html) return;
          var tags = html.match(/<script[^>]*>/g) || [];
          var freshSrc = null;
          for (var i = 0; i < tags.length; i++) {
            if (tags[i].indexOf('type="module"') === -1) continue;
            var m = /src="([^"]+)"/.exec(tags[i]);
            if (m) { freshSrc = m[1]; break; }
          }
          if (freshSrc && freshSrc !== currentSrc) window.location.reload();
        })
        .catch(function(){});
    } catch (e) {}
  }, []);

  var [selEvId, setSelEvId] = useState(function(){
    try { return new URLSearchParams(window.location.search).get('event') || null; } catch (e) { return null; }
  });

  // ── Calendar: pick a date first, then the day's functions show below it. ──
  var now = new Date();
  var [calYr, setCalYr] = useState(now.getFullYear());
  var [calMo, setCalMo] = useState(now.getMonth());
  var [selDate, setSelDate] = useState(null);

  // ── The one edge-function call that replaces every direct table read this
  // page used to make: a safe projection of every event plus each one's FP
  // status (made/locked/none), fetched once up front for the calendar/list. ──
  var [events, setEvents] = useState([]);
  var [fpMap, setFpMap] = useState({});
  var [listError, setListError] = useState(null);
  useEffect(function(){
    supabase.functions.invoke('public-fp-view', { body: { action: 'list' } })
      .then(function(res){
        var data = res && res.data;
        if (!data || !data.ok) { setListError(true); return; }
        setEvents(data.events || []);
        var map = {};
        (data.fpStatus || []).forEach(function(r){ map[r.event_id] = { sentToKitchen: !!r.sent_to_kitchen, createdBy: r.created_by || null, chefAckBy: r.chef_ack_by || null }; });
        setFpMap(map);
      })
      .catch(function(e){ console.error('[PublicFPHub] list failed:', e); setListError(true); });
  }, []);

  function prevMo(){ setCalMo(function(m){ if (m === 0) { setCalYr(function(y){ return y - 1; }); return 11; } return m - 1; }); }
  function nextMo(){ setCalMo(function(m){ if (m === 11) { setCalYr(function(y){ return y + 1; }); return 0; } return m + 1; }); }

  // "Ready" here means sales has actually marked the FP Final and sent it
  // to kitchen -- a merely-locked (frozen-for-editing-but-not-dispatched)
  // or never-locked draft reads as "not ready yet", same as no row at all,
  // and (enforced server-side in public-fp-view, not just here) can't be
  // opened over this unauthenticated link either.
  function fpStatusFor(ev) {
    var row = fpMap[ev.id];
    if (row && row.sentToKitchen) return { key: 'ready', label: T2('FP Ready'), createdBy: row.createdBy, chefAckBy: row.chefAckBy };
    return { key: 'none', label: T2('Not ready yet'), createdBy: null, chefAckBy: null };
  }

  // ── Per-event detail payload (fp/items/configs/salesMeta/sections), fetched
  // only once a function is actually opened — not worth pulling for every
  // event up front just to populate a list. ──
  var [detail, setDetail] = useState(null);
  var [detailError, setDetailError] = useState(null);
  useEffect(function(){
    if (!selEvId) { setDetail(null); setDetailError(null); return; }
    var cancelled = false;
    setDetailError(null);
    supabase.functions.invoke('public-fp-view', { body: { action: 'detail', event_id: selEvId } })
      .then(function(res){
        if (cancelled) return;
        var data = res && res.data;
        if (!data || !data.ok) { setDetailError((data && data.reason) || 'failed'); return; }
        // Hydrate the SAME global module-state EventMenuBuilderView's normal
        // (authenticated) boot path hydrates via loadAllConfig -- just
        // scoped to this one event instead of the whole catalogue. Without
        // this, templateInfo/allDishesByName/DEPT_CONFIGS are empty for a
        // no-login viewer, and the print silently shows wrong department
        // grouping, wrong "added beyond template" marks, wrong veg/non-veg,
        // and no Service/Crockery/Transport config bullets at all.
        if (data.menuPackage) {
          hydrateMenuPackages({ [data.menuPackage.name]: data.menuPackage.dishes }, {}, {});
          // Without this, a dish tagged (via menu_section_overrides) into one of
          // THIS package's own custom sections -- not a raw dish_catalogue_sections
          // id -- can never resolve and silently lands in "Extras" instead of the
          // section it was actually tagged to (EventMenuBuilderView's
          // effectiveSectionIdByDish resolves through MENU_PACKAGE_SECTIONS).
          if (data.menuPackage.sections) hydrateMenuPackageSections({ [data.menuPackage.name]: data.menuPackage.sections });
          // Without these two, a package-specific either-or substitution (this
          // package's own "pick Steam Rice OR Jeera Rice, never both as a
          // silent default" -- distinct from either dish's catalogue-wide
          // no_auto_select/alt_group flag) was invisible here: the diff
          // printed the unpicked option as "removed" and never showed the
          // picked one as an addition, drifting from the authenticated app's
          // identical computation, which does have this override data.
          if (data.menuPackage.noAutoSelectOverrides) hydrateMenuPackageNoAutoOverrides({ [data.menuPackage.name]: data.menuPackage.noAutoSelectOverrides });
          if (data.menuPackage.altGroupOverrides) hydrateMenuPackageAltGroupOverrides({ [data.menuPackage.name]: data.menuPackage.altGroupOverrides });
        }
        // buildDishMasterMap needs dish_section_links (the true many-to-many
        // join table) as its second argument to bake in a correct
        // section_id/section_ids per dish -- without it every dish here
        // resolved to no section at all, which is exactly how this page
        // drifted from the authenticated in-app FP view (dept grouping and
        // "Extras" placement both depend on it).
        hydrateRecipeData({ dishMaster: buildDishMasterMap(data.dishMaster, data.dishSectionLinks), dishSectionLinks: data.dishSectionLinks || [] });
        hydrateSalesConfigs(buildDeptConfigs(data.salesConfigDefs, data.salesConfigOptions));
        setDetail(data);
      })
      .catch(function(e){
        console.error('[PublicFPHub] detail failed:', e);
        if (!cancelled) setDetailError('failed');
      });
    return function(){ cancelled = true; };
  }, [selEvId]);

  function openEvent(ev) {
    setSelEvId(ev.id);
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('event', ev.id);
      window.history.pushState({}, '', url);
    } catch (e) {}
  }
  function backToList() {
    setSelEvId(null);
    try {
      var url = new URL(window.location.href);
      url.searchParams.delete('event');
      window.history.pushState({}, '', url);
    } catch (e) {}
  }

  // "upcoming" still means strictly today-or-later — only used for the
  // header's "N upcoming functions" badge.
  var upcoming = useMemo(function(){
    return safeArr(events).filter(function(e){ return e.date && e.date >= TODAY; });
  }, [events]);

  // The calendar itself shows every function, past or future, so picking an
  // older date still lists (and links to) its Function Plan — the badge
  // above stays "upcoming"-only, this just feeds the day cells/dots/list.
  // Within a day, bucket by venue first so partners/kitchen staff reading the
  // list on their phone see all Manaktala functions together (morning→night),
  // then Exotica, then Pushpanjali, then Restro — instead of the venues
  // interleaving by time. Substring match (case-insensitive) so "Manaktala
  // Farm", "Ambria Manaktala" and similar variants all bucket together. Any
  // venue not in the priority list sorts after the named four. Within each
  // bucket, time still orders ascending.
  var VENUE_PRIORITY = ["manaktala", "exotica", "pushpanjali", "restro"];
  function venueRank(v) {
    var s = String(v || "").toLowerCase();
    for (var i = 0; i < VENUE_PRIORITY.length; i++) {
      if (s.indexOf(VENUE_PRIORITY[i]) !== -1) return i;
    }
    return VENUE_PRIORITY.length;
  }
  var eventsByDate = useMemo(function(){
    var m = {};
    safeArr(events).forEach(function(e){ if (e.date) (m[e.date] = m[e.date] || []).push(e); });
    Object.keys(m).forEach(function(date){
      m[date].sort(function(a, b){
        var rv = venueRank(a.venue) - venueRank(b.venue);
        if (rv !== 0) return rv;
        return (a.time || '').localeCompare(b.time || '');
      });
    });
    return m;
  }, [events]);

  var cells = useMemo(function(){
    var first = new Date(calYr, calMo, 1);
    var startWeekday = first.getDay();
    var daysInMonth = new Date(calYr, calMo + 1, 0).getDate();
    var arr = [];
    for (var i = 0; i < startWeekday; i++) arr.push(null);
    for (var d = 1; d <= daysInMonth; d++) arr.push(d);
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [calYr, calMo]);

  var dayEvs = selDate ? (eventsByDate[selDate] || []) : [];
  var MO_N = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var DY = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

  // Every hook above runs on every render regardless of selEvId — this
  // branch has to come after all of them, never before, or clicking a card
  // changes how many hooks ran and React throws (minified error #300/#310).
  // Branches on selEvId (the URL/click intent), NOT on finding a matching
  // row in `events` -- a direct ?event=<id> deep link fires the detail
  // fetch independently of the list call, so gating on the list's own
  // result would show the calendar instead of a loading/error state
  // whenever the list hadn't resolved yet (or failed) even though detail
  // was fine, or silently fall through to the calendar for an unknown id
  // instead of the "could not load" message below.
  if (selEvId) {
    if (detail) {
      return (
        <EventMenuBuilderView
          event={detail.event}
          onClose={backToList}
          lang={lang}
          currentUser={null}
          initialTab="fp"
          autoOpenPrint={true}
          preload={{ fp: detail.fp, items: detail.items, placements: detail.placements, configs: detail.configs, salesMeta: detail.salesMeta, sections: detail.sections }}
        />
      );
    }
    return (
      <div className="kh-scope" style={{ minHeight: "100vh", background: K.canvas, display: "flex", alignItems: "center", justifyContent: "center", padding: 32 }}>
        <div style={{ textAlign: "center", color: K.textFaint, fontSize: 13.5 }}>
          {detailError
            ? T2("Could not load this Function Plan — the link may be out of date, or it hasn't been made yet.")
            : T2("Loading…")}
          {detailError && (
            <div style={{ marginTop: 14 }}>
              <button onClick={backToList} style={{ padding: "8px 18px", borderRadius: 999, background: K.brand, color: "#fff", border: "none", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
                {T2("Back to list")}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="kh-scope" style={{ minHeight: "100vh", background: K.canvas, padding: "32px 16px" }}>
      <div style={{ maxWidth: 1000, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>

        {/* ── Header plate ── */}
        <div style={{ background: K.hdrBg, border: "1px solid " + K.hdrLine, borderRadius: K.rXl, padding: "26px 32px",
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20, flexWrap: "wrap", boxShadow: K.shadowCard }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ width: 50, height: 50, borderRadius: 14, background: K.hdrBadge, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxShadow: "0 4px 12px rgba(28,61,43,.25)" }}>
              <Icon name="chefHat" size={24} strokeWidth={1.8} color={K.hdrBadgeIcon} />
            </div>
            <div>
              <div style={{ ...type.pageTitle, fontSize: 26, color: K.hdrTitle }}>{T2("Ambria FnB Operations")}</div>
              <div style={{ fontSize: 12, fontStyle: "italic", fontWeight: 600, color: K.gold, marginTop: 2 }}>{T2("Function Plans — Shared View")}</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, background: K.brandBg, border: "1px solid " + K.brandBorder, color: K.brandText, padding: "7px 14px", borderRadius: 999, fontSize: 12.5, fontWeight: 700 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: K.ok }} />
            {upcoming.length} {upcoming.length === 1 ? T2("upcoming function") : T2("upcoming functions")}
          </div>
        </div>

        <div style={{ fontSize: 12.5, color: K.hdrMeta, padding: "0 4px" }}>
          {T2("Shared link — no login needed. Pick a date below, then tap a function once its Function Plan is ready to view it.")}
        </div>

        {listError && (
          <div style={{ fontSize: 12.5, color: K.warn || "#A15C00", background: K.warnBg || "#FFF3E0", border: "1px solid " + (K.warnBorder || "#FFD9A8"), borderRadius: 10, padding: "10px 16px" }}>
            {T2("Could not load the function list — check your connection and try reloading this page.")}
          </div>
        )}

        {/* ── Calendar ── */}
        <div style={{ backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine, borderRadius: 20, overflow: "hidden", boxShadow: K.shadowCard }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 20px", flexWrap: "wrap" }}>
            <span style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, background: "#F0EEE7", color: K.hdrMeta, display: "flex", alignItems: "center", justifyContent: "center", marginRight: 4 }}>
              <Icon name="calendarDays" size={19} strokeWidth={1.8} />
            </span>
            <div style={{ ...type.sectionHead, fontSize: 24, fontWeight: 700, color: K.hdrTitle, letterSpacing: "-0.4px", marginRight: 6 }}>
              <KStableLabel labels={MO_N.map(function(m){ return T2(m) + " " + calYr; })}>{T2(MO_N[calMo])} {calYr}</KStableLabel>
            </div>
            <button onClick={prevMo} aria-label={T2("Previous month")}
              style={{ width: 34, height: 34, borderRadius: 999, border: "1px solid " + K.cardWarmLine, background: "#FFFFFF", cursor: "pointer", color: K.textBody, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronL" size={15} strokeWidth={2.1} />
            </button>
            <button onClick={nextMo} aria-label={T2("Next month")}
              style={{ width: 34, height: 34, borderRadius: 999, border: "1px solid " + K.cardWarmLine, background: "#FFFFFF", cursor: "pointer", color: K.textBody, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="chevronR" size={15} strokeWidth={2.1} />
            </button>
            <button onClick={function(){ setCalYr(now.getFullYear()); setCalMo(now.getMonth()); setSelDate(TODAY); }}
              style={{ marginLeft: 6, padding: "8px 20px", borderRadius: 999, background: "#FFFFFF", border: "1px solid " + K.cardWarmLine, color: K.textBody, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
              {T2("Today")}
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))", background: "#F4F2EC", borderTop: "1px solid " + K.cardWarmLine, borderBottom: "1px solid " + K.cardWarmLine }}>
            {DY.map(function(d){ return <div key={d} style={{ textAlign: "center", fontSize: 12, fontWeight: 600, color: K.hdrMeta, padding: "9px 0" }}>{T2(d)}</div>; })}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))" }}>
            {cells.map(function(dNum, i){
              var dt = dNum ? localDateStr(new Date(calYr, calMo, dNum)) : null;
              var evs = dt ? (eventsByDate[dt] || []) : [];
              var isToday = dt === TODAY;
              var isSel = dt === selDate;
              var isPast = dt && dt < TODAY;
              // Past dates stay visually dimmed (still useful to tell "this
              // already happened" at a glance) but are pickable too, so an
              // older function's FP can still be pulled up from this link.
              var clickable = !!dt;
              return (
                <div key={i} onClick={function(){ if (clickable) setSelDate(dt); }}
                  className={clickable ? "kh-calcell" : undefined}
                  style={{ minHeight: 60, padding: 3, cursor: clickable ? "pointer" : "default", minWidth: 0,
                    borderBottom: "1px solid " + K.lineSoft, borderRight: (i % 7) < 6 ? "1px solid " + K.lineSoft : "none",
                    opacity: dNum ? (isPast ? 0.42 : 1) : 0.32 }}>
                  <div style={{ height: "100%", borderRadius: 10, padding: "4px 5px", display: "flex", flexDirection: "column", alignItems: "center",
                    background: isSel ? K.sageSel : isToday ? "#F6EFDD" : "transparent",
                    border: "1px solid " + (isToday ? K.goldSoft : "transparent") }}>
                    {dNum && (<>
                      <span style={{ minWidth: 20, height: 20, padding: "0 5px", borderRadius: 999, boxSizing: "border-box",
                        display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontVariantNumeric: "tabular-nums",
                        fontWeight: isToday || isSel ? 700 : 500,
                        background: isToday ? "#F2D9C8" : "transparent",
                        color: isSel ? K.sageText : isToday ? K.gold : K.textBody }}>{dNum}</span>
                      {evs.length > 0 && (
                        <span style={{ width: 6, height: 6, borderRadius: "50%", marginTop: 3, background: isPast ? K.textFaint : K.brand }} />
                      )}
                    </>)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Functions on the picked date ── */}
        {selDate && (function(){
          var isToday = selDate === TODAY;
          var isTmrw = selDate === TOMORROW;
          var d = new Date(selDate + "T00:00");
          var label = isToday ? T2("Today") : isTmrw ? T2("Tomorrow") : d.toLocaleDateString("en", { weekday: 'long', day: 'numeric', month: 'long' });
          return (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
                <span style={{ ...type.sectionHead, fontSize: 18, color: K.hdrTitle }}>{label}</span>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: dayEvs.length ? K.brandText : K.textFaint,
                  background: dayEvs.length ? K.brandBg : K.surfaceAlt, border: "1px solid " + (dayEvs.length ? K.brandBorder : K.line),
                  padding: "4px 11px", borderRadius: 999 }}>
                  {dayEvs.length} {dayEvs.length === 1 ? T2("function") : T2("functions")}
                </span>
              </div>

              {dayEvs.length === 0 && (
                <div style={{ textAlign: "center", padding: 32, color: K.textFaint, fontSize: 13, backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine, borderRadius: 16 }}>
                  {T2("No functions on this date")}
                </div>
              )}

              {dayEvs.map(function(ev){
                var fpSt = fpStatusFor(ev);
                var clickable = fpSt.key === 'ready';
                var badgeTone = fpSt.key === 'ready' ? { bg: K.okBg, fg: K.ok, border: K.okBorder }
                  : { bg: "#FFFFFF", fg: K.textFaint, border: K.cardWarmLine };
                // Small in-house Restro bookings (<50 pax at "Ambria Restro"/
                // "AR") get a secondary tag so the audience knows this is not
                // a normal banquet function. Matches the venue-set used by the
                // public-fp-view edge function (was previously the hide rule).
                var _rv = String(ev.venue || '').trim().toLowerCase();
                var isSmallRestro = (_rv === 'ambria restro' || _rv === 'ar') && (Number(ev.pax) || 0) < 50;
                return (
                  <div key={ev.id} style={{ position: "relative", marginBottom: 12 }}>
                    <button onClick={function(){ if (clickable) openEvent(ev); }}
                      disabled={!clickable}
                      className={clickable ? "kh-evcard kh-cardart-sm" : ""}
                      style={{ display: "flex", alignItems: "center", gap: 16, width: "100%", textAlign: "left",
                        position: "relative", backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine,
                        borderRadius: 18, padding: "16px 20px", cursor: clickable ? "pointer" : "default",
                        overflow: "hidden", boxShadow: K.shadowCard, opacity: clickable ? 1 : 0.62 }}>
                      <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, background: isToday ? K.brand : isTmrw ? K.warn : "transparent" }} />
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 16, fontWeight: 700, color: K.hdrTitle }}>{ev.guest || T2("Function")}</span>
                          <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 10.5, fontWeight: 700,
                            background: badgeTone.bg, color: badgeTone.fg, border: "1px solid " + badgeTone.border, whiteSpace: "nowrap" }}>
                            {fpSt.label}
                          </span>
                          {isSmallRestro && (
                            <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 10.5, fontWeight: 700,
                              background: "#FFF4E0", color: "#8A5A00", border: "1px solid #F1C66A", whiteSpace: "nowrap" }}>
                              {T2("From Restro Kitchen")}
                            </span>
                          )}
                        </span>
                        <span style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 7, fontSize: 12.5, color: K.hdrMeta }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="building" size={13} strokeWidth={1.9} />{ev.venue || "—"}</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="clock" size={13} strokeWidth={1.9} />{ev.time || T2("TBD")}</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="users" size={13} strokeWidth={1.9} />{ev.pax || "?"} {T2("pax")}</span>
                          {fpSt.createdBy && (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="contact" size={13} strokeWidth={1.9} />{T2("Prepared by")} {fpSt.createdBy}</span>
                          )}
                          {fpSt.chefAckBy && (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: K.ok }}><Icon name="check" size={13} strokeWidth={1.9} />{T2("Seen by")} {fpSt.chefAckBy}</span>
                          )}
                        </span>
                      </span>
                      <span style={{ flexShrink: 0, width: 30, height: 30, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center",
                        color: clickable ? K.brand : K.textFaint, background: clickable ? K.brandBg : "transparent" }}>
                        <Icon name={clickable ? "chevronR" : "lock"} size={clickable ? 15 : 14} strokeWidth={2.2} />
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })()}

        <div style={{ textAlign: "center", fontSize: 11.5, color: K.textFaint, padding: "18px 0 6px" }}>
          {T2("Ambria FnB Operations · Get Your Venue Events Pvt Ltd")}
        </div>
      </div>
    </div>
  );
}
