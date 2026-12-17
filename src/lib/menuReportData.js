// Ambria FnB — Menu Packages Reports & Analysis: data-fetching + per-event
// report orchestration. The I/O half — menuSectionDiff.js stays pure and
// Supabase-free; this file is where that module's pieces get wired to real
// event_items/event_item_placements/dish_catalogue_sections rows.

import { supabase } from './supabase.js';
import { fetchAllRows } from './db.js';
import { resolvePkgName, resolveEffectiveFunctionType } from './eventItems.js';
import { resolveDeptForOverrideTarget } from './sectionDept.js';
import { getAllDishes } from '../data/recipeData.js';
import { MENU_PACKAGE_SECTIONS, MENU_PACKAGE_NO_AUTO_OVERRIDES } from '../data/menuPackages.js';
import {
  buildPkgCatalogueInfoByCatId, buildNoAutoSelectDishNames, buildCatalogueIdsByPkgDishName,
  unplacedDishNames, placementRowsToSeed, computeSectionDiffEntries, groupSectionDiffByPackageSection,
  classifyEventMenuData, stripWeddingOnlyCatalogueIds,
} from './menuSectionDiff.js';

// Same select list EventMenuBuilderView.jsx's own `sections` state uses — one
// shared fetch for the whole Reports screen (catalogue sections aren't
// per-event data), not refetched per event opened.
export async function fetchCatalogueSections() {
  return fetchAllRows(function () {
    return supabase.from('dish_catalogue_sections')
      .select('id, name, sort_order, sop_category_hint, sales_dept, dept, parent_section_id, addon_price_per_pax, no_auto_select')
      .order('sort_order', { ascending: true });
  });
}

// Batched event_items + event_item_placements fetch for one or many events —
// sorted by (event_id, dish_name)/(id), NOT the single-event `ordering`
// column eventItems.js's own batching uses, which is unique within one
// event's rows but NOT across several at once: paging with `.range()` over
// an order that isn't unique across the whole result set can silently drop
// or duplicate rows at a page boundary. Logged as a pre-existing gap in the
// two other sites that share this non-unique sort (KitchenHub.jsx's Day
// Sheet fetch, eventItems.js's syncAllKitchenMenuMirrors) — not fixed here,
// since this feature doesn't own that code.
export async function fetchEventMenuRows(eventIds) {
  var ids = (eventIds || []).filter(Boolean);
  var itemsByEvent = {}, placementsByEvent = {};
  if (ids.length === 0) return { itemsByEvent: itemsByEvent, placementsByEvent: placementsByEvent };
  var CHUNK = 100;
  var chunks = [];
  for (var i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  for (var c = 0; c < chunks.length; c++) {
    var chunk = chunks[c];
    var items = await fetchAllRows(function () {
      return supabase.from('event_items').select('event_id, dish_name')
        .in('event_id', chunk).order('event_id', { ascending: true }).order('dish_name', { ascending: true });
    });
    var placements = await fetchAllRows(function () {
      return supabase.from('event_item_placements').select('event_id, dish_name, catalogue_section_id')
        .in('event_id', chunk).order('id', { ascending: true });
    });
    (items || []).forEach(function (r) { (itemsByEvent[r.event_id] = itemsByEvent[r.event_id] || []).push(r); });
    (placements || []).forEach(function (r) { (placementsByEvent[r.event_id] = placementsByEvent[r.event_id] || []).push(r); });
  }
  return { itemsByEvent: itemsByEvent, placementsByEvent: placementsByEvent };
}

// Classifies an event with ZERO fetches — just fields already on `events`
// in memory (menu_package/menu/event_items_initialized). Only meaningful for
// an event whose Items tab was never opened: computeEventReport's own
// `!eventItemsInitialized` branch below calls this exact function, and so
// does the Reports screen's function-list quick badge — so the list's badge
// and the detail view's own classification for the SAME event can never show
// two different tiers (one computed here, one computed slightly differently
// inline in the UI) the way they could before this was pulled out.
export function quickClassifyEvent(event) {
  var pkgName = resolvePkgName(event.menu_package || event.menuPackage);
  if (!pkgName) return { classification: classifyEventMenuData({ pkgName: null }), pkgName: null };

  var pkgSecs = MENU_PACKAGE_SECTIONS[pkgName] || [];
  var pkgDefaultNames = {};
  pkgSecs.forEach(function (sec) {
    (sec.dishes || []).forEach(function (n) { pkgDefaultNames[n] = true; });
    (sec.subsections || []).forEach(function (sub) { (sub.dishes || []).forEach(function (n) { pkgDefaultNames[n] = true; }); });
  });
  var rawMenu = event.menu;
  if (typeof rawMenu === 'string' && rawMenu) { try { rawMenu = JSON.parse(rawMenu); } catch (e) { rawMenu = []; } }
  var rawMenuArr = Array.isArray(rawMenu) ? rawMenu : [];
  var rawMenuSet = new Set(rawMenuArr);
  var pkgDefaultKeys = Object.keys(pkgDefaultNames);
  // Real set equality, not a subset check — an old menu with some package
  // dishes removed is still a SUBSET of the package default, but it is not
  // "as sold unchanged"; only an exact same-size match counts as untouched.
  var rawMenuEqualsPackageDefault = rawMenuSet.size > 0 && rawMenuSet.size === pkgDefaultKeys.length &&
    pkgDefaultKeys.every(function (n) { return rawMenuSet.has(n); });

  return {
    classification: classifyEventMenuData({ pkgName: pkgName, eventItemsInitialized: false, rawMenu: rawMenuArr, rawMenuEqualsPackageDefault: rawMenuEqualsPackageDefault }),
    pkgName: pkgName,
  };
}

// Ties menuSectionDiff.js's pieces together for ONE event: resolves its
// package, virtual-seeds any dish that's selected but has no real placement
// row yet (same computation the live Items tab's self-heal uses — see
// placementRowsToSeed), diffs against the package baseline, and groups the
// result by the package's own section names. Returns null when there's no
// package to compare against at all (classify as 'no_package' by the caller).
export function computeEventReport(event, data) {
  var items = data.items || [];
  var placements = data.placements || [];
  var catalogueSections = data.catalogueSections || [];
  var pkgName = resolvePkgName(event.menu_package || event.menuPackage);

  if (!pkgName) {
    return { classification: classifyEventMenuData({ pkgName: null }), pkgName: null, diff: null };
  }

  if (!event.event_items_initialized) {
    var quick = quickClassifyEvent(event);
    return { classification: quick.classification, pkgName: quick.pkgName, diff: null };
  }

  var pkgSecs = MENU_PACKAGE_SECTIONS[pkgName] || [];
  var hasBaselineDishes = pkgSecs.some(function (sec) {
    return (sec.dishes && sec.dishes.length > 0) || (sec.subsections || []).some(function (sub) { return sub.dishes && sub.dishes.length > 0; });
  });
  if (!hasBaselineDishes) {
    // Matches the live Function Plan editor's own early-out when a package
    // has no baseline dishes at all (menuDiffByDept returns {} rather than
    // listing every placement as "outside the package") — there is nothing
    // sensible to diff against.
    return { classification: { tier: 'no_package', label: 'Package has no sections defined' }, pkgName: pkgName, diff: null };
  }

  var pkgCatalogueInfoByCatId = buildPkgCatalogueInfoByCatId(pkgSecs, catalogueSections);
  // Same non-Wedding Assembly Menu/Phera Menu stripping EventMenuBuilderView.jsx's
  // live editor applies — otherwise this report's virtual seed (below, for a
  // dish selected but never actually opened/placed live yet) would place a
  // multi-home dish at its wedding-only catalogue id too, showing it as
  // present when the live Function Plan would never actually place it there.
  var catalogueIdsByPkgDishName = stripWeddingOnlyCatalogueIds(
    buildCatalogueIdsByPkgDishName(pkgCatalogueInfoByCatId), pkgCatalogueInfoByCatId, resolveEffectiveFunctionType(event)
  );
  var allDishes = getAllDishes({ includeInactive: true });
  var noAutoSelectDishNames = buildNoAutoSelectDishNames(catalogueSections, allDishes, MENU_PACKAGE_NO_AUTO_OVERRIDES[pkgName] || {});

  var itemNames = items.map(function (r) { return r.dish_name; });
  var unplacedNames = unplacedDishNames(itemNames, placements);
  var seedRows = placementRowsToSeed(placements, unplacedNames, catalogueIdsByPkgDishName);
  var seededPlacements = placements.concat(seedRows);

  var entries = computeSectionDiffEntries({
    placements: seededPlacements,
    pkgCatalogueInfoByCatId: pkgCatalogueInfoByCatId,
    noAutoSelectDishNames: noAutoSelectDishNames,
    catalogueSections: catalogueSections,
    resolveDept: function (catId) { return resolveDeptForOverrideTarget(catId, [], catalogueSections); },
  });

  // Dishes still unplaced even after the virtual seed (no native catalogue id
  // at all — a genuine ad-hoc add with nothing to seed) surface here instead
  // of silently vanishing from the report.
  var trulyUnplaced = unplacedDishNames(itemNames, seededPlacements);

  var byPkgSection = groupSectionDiffByPackageSection({
    entries: entries,
    pkgSections: pkgSecs,
    catalogueSections: catalogueSections,
    unsectioned: trulyUnplaced,
  });

  return {
    classification: classifyEventMenuData({ pkgName: pkgName, eventItemsInitialized: true, itemCount: items.length, unplacedCount: trulyUnplaced.length }),
    pkgName: pkgName,
    diff: byPkgSection,
  };
}

// Indian financial year (Apr 1–Mar 31) bounds for the Reports screen's
// section-churn panel. offset 0 is the FY containing `todayStr`; +/-1 steps
// a whole FY at a time. Pure string math on a 'YYYY-MM-DD' — no Date/
// toISOString involved, so there's no timezone boundary to get wrong.
export function fyBoundsForOffset(todayStr, offset) {
  var y = +todayStr.slice(0, 4), m = +todayStr.slice(5, 7);
  var startYear = (m >= 4 ? y : y - 1) + (offset || 0);
  return {
    from: startYear + '-04-01',
    to: (startYear + 1) + '-03-31',
    label: 'FY ' + startYear + '–' + String(startYear + 1).slice(-2),
  };
}

// Which "sales person" bucket an event's LMS-entered-by id resolves to, for
// the Reports & Analysis filter and function-list badge. sales_person_name /
// lms_entered_by_id are set by supabase/functions/lms-sync/index.ts (see
// LMS_USER_LIST_API.md) — null for a manually-created (non-LMS) event, by
// design, which is why "no id at all" and "LMS-sourced but genuinely unknown"
// are told apart from "manual entry" below rather than collapsed into one
// generic bucket.
export function salesPersonBucket(ev) {
  if (!ev) return { key: 'unknown', label: 'Unknown' };
  if (ev.sales_person_name) return { key: 'name:' + ev.sales_person_name, label: ev.sales_person_name };
  var isLms = typeof ev.id === 'string' && ev.id.indexOf('LMS-') === 0;
  if (!isLms) return { key: 'manual', label: 'Manual entry' };
  if (ev.lms_entered_by_id) return { key: 'unresolved:' + ev.lms_entered_by_id, label: 'LMS user #' + ev.lms_entered_by_id + ' (unresolved)' };
  return { key: 'unknown', label: 'Unknown' };
}

// Defensive report-level fallback for a confirmed, ongoing lms-sync defect:
// the sync job occasionally inserts a brand-new row for a function it has
// already synced, instead of updating the existing one in place, leaving 2+
// active (lms_missing_since still null on both) rows for the one real
// booking — confirmed via a direct DB cross-check against a sibling venue-
// ops app's own report, which hits the exact same pipeline. This is NOT the
// venue's own legitimate "two sibling functions under one contract+date"
// pattern (e.g. a separate Lunch and Dinner function for the same wedding) —
// that pair differs by `session`, which this function's own group key
// already includes, so it's correctly kept as two separate rows. A genuine
// duplicate pair shares session, pax and (near-)identical time, differing
// only by row id / lms_synced_at.
//
// Only events with an `lms_contract` are grouped — a manually-created event
// has no contract and no sync-duplication risk, and would be unsafe to
// group on a blank/null key. Within a group, the row with the latest
// lms_synced_at wins; ties (or an unparsable timestamp) keep whichever row
// was first encountered, for a fully deterministic result.
//
// This only changes what the Reports tab computes/displays — it does not
// touch the underlying `events` table, and does not fix lms-sync itself.
export function dedupeLmsEvents(events) {
  var list = events || [];
  var passthrough = [];
  var order = [];
  var groups = {};
  list.forEach(function (e) {
    var contract = e && e.lms_contract;
    if (!contract) { passthrough.push(e); return; }
    var lmsRaw = e.lms_raw || {};
    var session = (lmsRaw && (lmsRaw.fiscd_session || lmsRaw.chcd_session)) || '';
    var key = contract + '|' + (e.date || '') + '|' + (e.guest || '') + '|' + session;
    var t = Date.parse(e.lms_synced_at) || 0;
    var g = groups[key];
    if (!g) { groups[key] = { best: e, bestTime: t }; order.push(key); return; }
    if (t > g.bestTime) { g.best = e; g.bestTime = t; }
  });
  return passthrough.concat(order.map(function (k) { return groups[k].best; }));
}
