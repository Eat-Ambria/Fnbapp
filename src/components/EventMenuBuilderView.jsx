// Ambria FnB — Event Menu Builder View (Sales, Booked Functions)
// V78: same multi-dept item-picking UI as the Proposal builder (MenuBuilderView.jsx),
// pointed at an already-booked event instead of a draft proposal. Items live in
// event_items (mirrors proposal_items); kitchen-dept selections are also mirrored
// into events.menu so Kitchen Hub's existing production planning keeps working
// unchanged. Place in: src/components/EventMenuBuilderView.jsx

import React, { useState, useEffect, useMemo, useRef } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS, MENU_PACKAGE_NO_AUTO_OVERRIDES } from '../data/menuPackages.js';
import { APP_SETTINGS } from '../data/appSettings.js';
import { detectPackageDiet } from '../utils/helpers.js';
import { RECIPE_DB, createCustomDishInLibrary, getAllDishes, flattenSectionsToDishes } from '../data/recipeData.js';
import { resolveOverrideToCatalogueSectionId, buildOverrideResolver, normalizeOverrideIds, normalizeExcludedIds } from '../lib/catalogueSection.js';
import { resolveDeptForOverrideTarget } from '../lib/sectionDept.js';
import { SALES_DEPTS, SALES_DEPT_MAP, ITEM_HAVING_DEPTS, DIET_TAGS, DEFAULT_DIET, DEFAULT_DEPT, DEPT_CONFIGS, pinnedDeptForDish } from '../data/salesConfig.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows, dbSubscribe } from '../lib/db.js';
import * as menuItemOps from '../lib/menuItemOps.js';
import { buildPkgCatalogueInfoByCatId, buildCatalogueIdsByPkgDishName, buildNoAutoSelectDishNames, unplacedDishNames, computeSectionDiffEntries, groupSectionDiffByDept, stripWeddingOnlyCatalogueIds } from '../lib/menuSectionDiff.js';
import { resolveDeptForDish as resolveDeptForDishShared, resolveDeptsForDish, buildEventPlacementDeptContext, isKitchenTrackedDept, resolveEffectiveFunctionType } from '../lib/eventItems.js';
import { clearKitchenTrackingForRemovedDishes as clearKitchenTrackingForRemovedDishesShared } from '../lib/kitchenDishKey.js';
import { useMenuItemGrouping } from '../utils/useMenuItemGrouping.js';
import { ItemsTab, DietChip, ComingSoonPlaceholder, SubTabStrip, LiveTotalRows } from './MenuBuilderView.jsx';
import { ConfigsPanel } from './ConfigsPanel.jsx';
import { FunctionPlanTab, TIME_FIELDS, EQUIP_FIELDS } from './FunctionPlanTab.jsx';
import { FunctionPlanPrintView } from './FunctionPlanPrintView.jsx';
import MenuBuilderPreview from './MenuBuilderPreview.jsx';
import { MenuPrintView } from './MenuPrintView.jsx';
import { KModal } from './KitchenUI.jsx';
import { K, type } from '../utils/theme.js';
import { ripple } from '../utils/ripple.js';
import { Icon } from './Icons.jsx';
import { useIsMobile } from '../utils/useIsMobile.js';

// V79 — events.menu_package is free text (LMS sync, manual entry...) and often
// doesn't match a MENU_PACKAGES key byte-for-byte (e.g. "Multi-Cuisine Veg" vs
// the canonical "Multi Cuisine Veg") even though it's clearly the same package.
// Normalize punctuation/case before comparing so this still resolves. Also
// strips a trailing " menu" word so an LMS-sent "Pearl Veg Menu" matches an
// app-side package named "Pearl Veg" (same the other way round). Only TRAILING
// "menu" — mid-string occurrences like "Villa Menu Non-Veg" are left alone,
// since there "Menu" is part of the actual package name, not a suffix.
// Finally collapses ALL whitespace so "Multi-Cuisine Veg" and "Multicuisine
// Veg" both reduce to the same "multicuisineveg" — the hyphen made the first
// one's letters sit around a space ("multi cuisine veg") while the second had
// none ("multicuisine veg"), so a space-tolerant match never resolved them.
function normalizePkgName(s) {
  var raw = (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return raw.replace(/\s+menu$/, '').replace(/\s+/g, '');
}

// Phase 5's retired sectionOverrides read-fallback (see its declaration
// inside the component below) needs a stable reference, not a fresh `{}`
// every render — several useMemo hooks still list it as a dependency, and a
// new object literal each render would defeat their memoization entirely.
var EMPTY_SECTION_OVERRIDES = {};

// Shared by loadSalesMeta() and the public-hub preload path below, so a
// row from either the normal table read or public-fp-view's pass-through
// of the same rows turns into the exact same {dish_name: {...}} shape.
function buildSalesMetaMap(rows) {
  var m = {};
  (rows || []).forEach(function(r){
    m[r.dish_name] = {
      diet_tag:          r.diet_tag || DEFAULT_DIET,
      sales_dept:        r.sales_dept || DEFAULT_DEPT,
      sales_description: r.sales_description || '',
      hero_image_url:    r.hero_image_url || '',
    };
  });
  return m;
}

// Human-readable labels for the FP change history (see logFpHistory /
// saveFPField below) — built from the same TIME_FIELDS/EQUIP_FIELDS lists
// FunctionPlanTab.jsx renders from, plus every other named column on
// event_function_plans, so a history entry reads as "Chaat time" rather
// than the raw "chaat_time" column name.
var FP_FIELD_LABELS = (function(){
  var out = {
    guest_preference: 'Guest Preference', spice_tolerance: 'Spice tolerance',
    sweetness_tolerance: 'Sweetness tolerance', oil_preference: 'Oil preference',
    guest_community: 'Community',
    corkage_price: 'Corkage cost', corkage_details: 'Corkage details', corkage_liquor: 'Liquor being served',
    room_info_enabled: 'Room info', room_check_in: 'Room check-in',
    room_check_out: 'Room check-out', room_count: 'Room count',
    drivers_food_required: 'Drivers food', drivers_food_count: 'Drivers food pax',
    drivers_food_foc: 'Drivers food FOC',
    after_party_enabled: 'After party', after_party_pax: 'After party pax',
    after_party_start_time: 'After party start', after_party_windup_time: 'After party wind-up',
    bhaat_function_enabled: 'Bhaat function', bhaat_function_pax: 'Bhaat function pax',
    bhaat_function_start_time: 'Bhaat function start', bhaat_function_end_time: 'Bhaat function end',
    assembly_enabled: 'Assembly', assembly_pax: 'Assembly pax',
    ops_manager_name: 'Operation Manager name', ops_manager_contact: 'Operation Manager contact',
    service_notes: 'Service style notes',
    general_notes: 'General notes', layout_info: 'Layout and Crockery information', layout_image_url: 'Layout photo',
    guest_signature_name: 'Signed by', guest_signature: 'Guest signature',
  };
  TIME_FIELDS.forEach(function(f){ out[f.id] = f.label; });
  EQUIP_FIELDS.forEach(function(f){
    out[f.id + '_enabled'] = f.label; out[f.id + '_count'] = f.label + ' count'; out[f.id + '_price'] = f.label + ' price';
  });
  return out;
})();

function formatFpHistoryValue(field, v) {
  if (field === 'guest_signature') return v ? '(signed)' : '(cleared)';
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  return String(v);
}

// `preload`: pre-fetched {fp, items, configs, salesMeta, sections}, used
// ONLY by the no-login public FP hub (PublicFPHub.jsx) — a real staff
// session always leaves this undefined and loads everything itself the
// normal way below. See public-fp-view edge function's header for why an
// anonymous caller gets one audited, pre-shaped payload instead of direct
// table access: this component otherwise does its own event_items/
// event_function_plans/event_configs/dish_catalogue_sections/
// sales_items_meta reads (and, for a brand-new event, a legacy-menu
// SEED WRITE — see seedFromLegacyMenuIfNeeded) that a public, anonymous
// viewer has no business triggering.
export function EventMenuBuilderView({ event, onClose, lang = "en", currentUser = null, initialTab = 'items', autoOpenPrint = false, autoOpenMenuPrint = false, preload = null, kitchenTracking = null, setKitchenTracking = null }) {
  var T2 = function(s) { return T(s, lang); };
  var isMobile = useIsMobile();

  var [activeDept, setActiveDept]   = useState('kit');
  // The live-total rail starts closed on every visit, same as the Proposal
  // builder — it's a reference reached for now and then, not something read
  // while picking dishes, and open by default it takes 232px permanently.
  var [railOpen, setRailOpen] = useState(false);
  var [activeSubTab, setActiveSubTab] = useState(initialTab); // 'items' | 'fp'
  var [showPreview, setShowPreview] = useState(false);
  // V88 — dept-scoped choice between the item-picker and the Configs panel
  // (Service/Crockery/Transport), same pattern as MenuBuilderView.jsx's proposal
  // builder. Independent of activeSubTab, which switches the whole page between
  // the item builder and the Function Plan.
  var [activeDeptTab, setActiveDeptTab] = useState('items'); // 'items' | 'configs'
  var [dishItems, setDishItems]     = useState(function(){ return (preload && preload.items) || []; });        // event_items rows
  // event_item_placements rows — the menu-placement rebuild's real, stored
  // "which catalogue section is this dish placed in" fact (one row per
  // dish per real placement; a dish can have 2+). Seeded from preload.
  // placements for a public preload — this used to stay permanently null
  // there (no live session to read this table, same reasoning dishItems'
  // own realtime effect below skips for preload too), falling the public
  // FP hub all the way back to the OLD, pre-rebuild sectionOverrides-based
  // diff/grouping path — a path that's ALSO now guaranteed-empty on its
  // own (sectionOverrides is a permanently-empty constant post Phase 5),
  // so that fallback had quietly stopped working at all the moment this
  // rebuild shipped, not just become "the older, less precise" rendering
  // it was meant to be. Reported live as the public hub's FP drifting from
  // the authenticated in-app one again. `|| []`, not `|| null` — an empty
  // array is still truthy enough to take the correct placements-mode
  // branch everywhere that branches on `if (placements)`, where `null`
  // would silently fall through to that broken fallback instead. Once a
  // real (non-preload) boot's load below completes, this becomes a real
  // array the normal way regardless.
  var [placements, setPlacements] = useState(function(){ return preload ? (preload.placements || []) : null; });
  // onTogglePlacement reads these refs, not the dishItems/placements state
  // variables directly — applyPlacementIdDiff (ItemsTab, MenuBuilderView.jsx)
  // calls onTogglePlacement several times in a row, awaited sequentially, to
  // apply a multi-section pick/un-pick in one modal confirm. A plain closure
  // over dishItems/placements state would read the SAME pre-loop snapshot on
  // every one of those calls — no re-render happens between two `await`s in
  // one already-running async function, however many microtasks pass — so
  // call #2 would decide "is this the dish's last remaining placement?"
  // using call #1's now-stale count. Caught by adversarial review: removing
  // a dish's only 2 placements in one confirm deleted just one placement row
  // twice over, never reaching the "zero placements left → remove the
  // event_items row too" branch, leaving a zombie selected-dish row the UI
  // then silently showed as a checked Extras card. The refs are updated
  // synchronously inside onTogglePlacement's own optimistic setters (not via
  // an effect, which would still lag a tick behind) and mirrored generally
  // by the effect below for every OTHER write path (toggleDish,
  // addCustomDish, removeWholeSection, realtime, initial load) — none of
  // which run in a tight same-tick loop, so effect-timing is fine for them.
  var dishItemsRef = useRef(dishItems);
  var placementsRef = useRef(placements);
  useEffect(function(){ dishItemsRef.current = dishItems; }, [dishItems]);
  useEffect(function(){ placementsRef.current = placements; }, [placements]);
  var outsourcedDishesRef = useRef(null); // assigned once outsourcedDishes exists, below
  // Either-or groups (events.alt_group_resolved, { [tag]: true }) the team
  // has ever deliberately resolved on THIS event -- a one-way latch (see the
  // persist effect below, and useMenuItemGrouping.js's own `resolved` use of
  // this map) so that later deselecting every dish in an already-resolved
  // group reads as "neither of these, remove it from the menu," not "never
  // decided," and doesn't re-open the mandatory either-or gate. Declared this
  // early (not grouped with outsourcedDishes further down) because the
  // grouping hook call right below needs it already in scope -- same
  // hoisting reasoning as that call's own leading comment.
  var [altGroupResolved, setAltGroupResolved] = useState(function(){
    return (event && event.alt_group_resolved && typeof event.alt_group_resolved === 'object') ? event.alt_group_resolved : {};
  });
  var altGroupResolvedRef = useRef(altGroupResolved);
  altGroupResolvedRef.current = altGroupResolved;
  var [salesMeta, setSalesMeta]     = useState(function(){ return preload ? buildSalesMetaMap(preload.salesMeta) : {}; });
  var [loading, setLoading]         = useState(function(){ return !preload; }); // preload already has everything synchronously
  // Boot's own catch below just alerts and leaves dishItems empty — without
  // this, both auto-open-print effects only checked `loading`, which goes
  // false either way, so a failed boot still auto-opened a printable sheet
  // showing 0 dishes/0 sections instead of refusing to open at all.
  var [bootError, setBootError] = useState(false);
  var [seeding, setSeeding]         = useState(false);
  // Replaces window.confirm() for every destructive gate in this file
  // (removeWholeSection x2, loadPackageDefaults) — MenuPackagesView.jsx's own
  // V80 note documents window.confirm() NOT reliably pausing for input in
  // this app's runtime (it can resolve without ever showing a prompt at
  // all), already a suspected cause of one menu-wipe bug slipping past a
  // window.confirm guard unnoticed. Reported here as: "Load defaults" button
  // clicked, the toRemove-dishes confirm should have appeared, nothing
  // visibly happened and the stale add-on placements were never actually
  // reset — exactly this failure mode (the confirm() resolving falsy with no
  // visible dialog, so the whole function returned before doing any work).
  // A real in-app modal, gated on an explicit button click, can't silently
  // auto-resolve the same way.
  var [pendingConfirm, setPendingConfirm] = useState(null); // { message, onConfirm } | null
  var [searchQ, setSearchQ]         = useState('');
  var [dietFilter, setDietFilter]   = useState('all');
  var [showAddons, setShowAddons]   = useState(false);
  // Phase 5 of the menu-placement rebuild (plan §7) retired the
  // events.menu_section_overrides write path entirely — placements
  // (below) is now the one real fact for "which section is this dish
  // placed in," for every event, package or no package (decision 11).
  // This stays a plain, permanently-empty constant (not state) purely so
  // the handful of pre-rebuild fallback reads sprinkled through this file
  // — every one of them gated behind `!placements`, i.e. only reachable
  // during the brief window before loadPlacements() resolves, while the
  // screen is still showing its loading spinner — don't need their own
  // separate "placements not loaded yet" branch. Never written to again.
  // A stable module-level reference (not a fresh `{}` literal here) — several
  // useMemo hooks below still list sectionOverrides as a dependency, and a
  // new object every render would defeat their memoization. Caught by
  // adversarial review.
  var sectionOverrides = EMPTY_SECTION_OVERRIDES;
  // V78 — Function Plan (food preference, spice tolerance, allergies, notes)
  var [fp, setFp]                   = useState(function(){ return (preload && preload.fp) || null; });
  // A load failure used to silently set fp to just {event_id} — exactly the
  // same shape as a genuinely-new, never-saved FP — so the next field edit
  // (or worse, a lock/unlock) wrote that empty shell straight over whatever
  // was actually in the database, wiping real fp_history/lock_history. Now
  // fp stays null (every read site in this file and FunctionPlanTab.jsx
  // already null-checks it) and every write function below refuses to run.
  var [fpLoadError, setFpLoadError] = useState(null);
  var [showFPPrint, setShowFPPrint] = useState(false);
  var [showMenuPrint, setShowMenuPrint] = useState(false);
  // V89 — Service/Crockery/Transport configs, fetched fresh right before print
  // so the "1 doc for kitchen + service" always reflects the latest saves,
  // rather than being kept in sync with ConfigsPanel's own internal state.
  var [printConfigs, setPrintConfigs] = useState({});
  async function openFPPrint() {
    var rows;
    if (preload) {
      rows = preload.configs || [];
    } else {
      try {
        var res = await supabase.from('event_configs').select('*').eq('event_id', event.id);
        if (res.error) throw res.error;
        rows = res.data || [];
      } catch (e) {
        console.error('[EventMenuBuilder] load configs for print failed:', e);
        rows = null;
      }
    }
    if (rows) {
      var next = {};
      rows.forEach(function(r){
        if (!next[r.dept_id]) next[r.dept_id] = {};
        next[r.dept_id][r.config_key] = r.config_value;
      });
      setPrintConfigs(next);
    } else {
      setPrintConfigs({});
    }
    setShowFPPrint(true);
  }
  // Jumping here straight from the Build Menu list (its own "View FP" button)
  // skips the normal flow of opening the event then clicking into Function
  // Plan — but the print view needs fp and dishItems/salesMeta (for
  // itemsByDept/menuDiffByDept below) loaded first, so it waits for both
  // loads to finish rather than firing on mount with empty data.
  var autoOpenedRef = useRef(false);
  useEffect(function(){
    if (!autoOpenPrint || autoOpenedRef.current) return;
    if (loading || fp == null || bootError) return;
    autoOpenedRef.current = true;
    openFPPrint();
  // eslint-disable-next-line
  }, [autoOpenPrint, loading, fp, bootError]);
  // Same jump-straight-in pattern as autoOpenPrint above, but for the plain
  // dish-list Print Menu (Booked Functions / Function Plans list "🖨 Menu"
  // button) — only needs dishItems/sections loaded, not fp. bootError guard
  // matters here specifically: without it, a failed boot still left
  // `loading` false with dishItems == [], so this auto-opened a printable
  // sheet showing "0 dishes · 0 sections" instead of refusing to open.
  var autoOpenedMenuPrintRef = useRef(false);
  useEffect(function(){
    if (!autoOpenMenuPrint || autoOpenedMenuPrintRef.current) return;
    if (loading || bootError) return;
    autoOpenedMenuPrintRef.current = true;
    setShowMenuPrint(true);
  // eslint-disable-next-line
  }, [autoOpenMenuPrint, loading, bootError]);

  var hasItems   = ITEM_HAVING_DEPTS.indexOf(activeDept) >= 0;
  var hasConfigs = activeDept !== 'kit' && !!(DEPT_CONFIGS[activeDept] && DEPT_CONFIGS[activeDept].length > 0);

  // ── Template dishes: resolved directly from event.menu_package (a name, not an
  // id — events store the package name straight on the row). No stale-catalogue
  // race like proposals had (that only existed because of the id→name lookup). ──
  var [pkgVer, setPkgVer] = useState(0);
  useEffect(function(){
    var h = function(){ setPkgVer(function(v){ return v + 1; }); };
    window.addEventListener('ambria:menu-packages-refreshed', h);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', h); };
  }, []);
  // MENU_PACKAGES is hydrated once at app boot (no per-component fetch/race like
  // proposals' id→name lookup needed) — pkgVer just forces a re-eval after edits.
  var pkgNameIndex = useMemo(function(){
    var m = {};
    Object.keys(MENU_PACKAGES).forEach(function(name){ m[normalizePkgName(name)] = name; });
    return m;
  // eslint-disable-next-line
  }, [pkgVer]);
  function resolvePkgName(raw) {
    if (!raw) return null;
    if (MENU_PACKAGES[raw]) return raw;
    return pkgNameIndex[normalizePkgName(raw)] || null;
  }
  var templateInfo = useMemo(function(){
    var raw = event && (event.menu_package || event.menuPackage) || null;
    var name = resolvePkgName(raw);
    if (!name) return { name: null, dishes: [], diet: null };
    return { name: name, dishes: MENU_PACKAGES[name] || [], diet: detectPackageDiet(name) };
  // eslint-disable-next-line
  }, [event, pkgVer, pkgNameIndex]);

  // A veg-base event has no business surfacing non-veg add-ons by default —
  // default the diet filter to 'veg' for one (still overridable via the
  // filter chips, e.g. to add a paid non-veg live counter to a veg wedding).
  // A non-veg event is NOT the mirror case: in this catering domain "Non-Veg"
  // means the event's menu is ALLOWED to include non-veg dishes, not that it
  // excludes veg ones — a non-veg function's menu is overwhelmingly veg plus
  // a handful of non-veg dishes. Auto-filtering to 'nonveg' used to hide
  // every not-yet-selected veg dish in a catalogue-linked section (a Chaat
  // Station with 30 veg + 1 non-veg dish showed only the 1, plus whatever was
  // already selected), which looked like a broken/empty section rather than
  // what it actually was: a filter silently narrowing the browse pool.
  useEffect(function(){
    if (templateInfo.diet === 'veg') {
      setDietFilter('veg');
    }
  // eslint-disable-next-line
  }, [templateInfo.name]);

  // ── All dishes (from dishes_master via getAllDishes) ──
  // dishLibBump forces a re-read after addCustomDish adds a brand-new dish —
  // getAllDishes() reads DISH_MASTER, a plain in-memory object createCustomDish
  // mutates directly (not React state), so without this the empty dep array
  // below would keep serving the mount-time snapshot forever: the new dish
  // would get selected (event_items) but never appear in ANY section group,
  // since groupedByPkgSection/groupedBySection look it up by name in here.
  var [dishLibBump, setDishLibBump] = useState(0);
  // ── dish_catalogue_sections (all depts) ──
  var [sections, setSections] = useState(function(){ return (preload && preload.sections) || []; });
  useEffect(function(){
    if (preload) return; // public hub already supplied this in one shot
    var cancelled = false;
    (async function(){
      try {
        var rows = await fetchAllRows(function(){
          return supabase.from('dish_catalogue_sections')
            .select('id, name, sort_order, sop_category_hint, sales_dept, dept, parent_section_id, addon_price_per_pax, no_auto_select')
            .order('sort_order', { ascending: true });
        });
        if (!cancelled) setSections(rows || []);
      } catch (e) {
        console.warn('[EventMenuBuilder] sections load failed, falling back to cat grouping:', e);
      }
    })();
    return function(){ cancelled = true; };
  }, []);

  var itemsOpsConfig = {
    itemsTable: 'event_items', itemsFk: 'event_id', itemsFkValue: event.id,
    parentTable: 'events', parentIdValue: event.id, initializedColumn: 'event_items_initialized',
    placementsTable: 'event_item_placements',
  };

  // Placed early (right after `sections` is declared) rather than down near
  // deptCounts where MenuBuilderView.jsx keeps its own copy — several
  // existing useMemos below (itemsByDept, menuDiffByDept) already call
  // effectiveDeptForDish/read dishNameToPkgDept etc. inline at THEIR own
  // position in render order, not just inside a later event handler; a
  // useMemo factory runs immediately when its statement executes, so those
  // would have read this hook's outputs as still-undefined var-hoisted
  // placeholders had this call stayed any later in the file.
  var grouping = useMenuItemGrouping({
    dishItems: dishItems, templateInfo: templateInfo, sections: sections, sectionOverrides: sectionOverrides,
    activeDept: activeDept, dietFilter: dietFilter, searchQ: searchQ, showAddons: showAddons,
    salesMeta: salesMeta, dishLibBump: dishLibBump, pax: event && event.pax, noPackage: !templateInfo.name, T2: T2,
    placements: placements, eventId: event && event.id, altGroupResolved: altGroupResolved,
  });
  var allDishes = grouping.allDishes;
  var allDishesByName = grouping.allDishesByName;
  var sectionSalesDeptMap = grouping.sectionSalesDeptMap;
  var catSubsByParent = grouping.catSubsByParent;
  var catalogueSectionOptions = grouping.catalogueSectionOptions;
  var catalogueSectionGroups = grouping.catalogueSectionGroups;
  var templateSet = grouping.templateSet;
  var selectedSet = grouping.selectedSet;
  var focSet = grouping.focSet;
  var dishNameToPkgDept = grouping.dishNameToPkgDept;
  var sectionOverrideDept = grouping.sectionOverrideDept;
  var deptCounts = grouping.deptCounts;
  var deptAddonTotal = grouping.deptAddonTotal;
  var grandTotal = grouping.grandTotal;
  var deptDishes = grouping.deptDishes;
  var templateDishesInDept = grouping.templateDishesInDept;
  var visibleDishes = grouping.visibleDishes;
  var groupedByPlacements = grouping.groupedByPlacements;
  var catalogueTree = grouping.catalogueTree;
  var groupedByCat = grouping.groupedByCat;
  var groupedBySection = grouping.groupedBySection;
  var groupedByPkgSection = grouping.groupedByPkgSection;
  var altGroupsByDept = grouping.altGroupsByDept;

  // ── Cross-dept Options gate: Kitchen → Beverage → Bakery, in that fixed
  // order, must each have every either-or pick resolved before the team can
  // do anything else anywhere in the builder — by request, so the either-or
  // choices get made FIRST, not whenever staff happen to wander into that
  // dept's tab. Whichever of the three still has an unresolved pick is
  // forced into view (and every OTHER dept tab, including this one if it
  // isn't the one with the pick, is unclickable below) — once all three
  // clear, the view snaps back to Kitchen, where staff expect to land to do
  // their ordinary dept work, and every tab unlocks. Same mechanism as
  // MenuBuilderView.jsx's Proposals builder, kept independent here since
  // this screen owns its own activeDept state.
  var OPTIONS_GATE_DEPTS = ['kit', 'bev', 'bak'];
  var optionsGateSequenceDept = OPTIONS_GATE_DEPTS.find(function(id){
    return (altGroupsByDept[id] || []).some(function(g){ return !g.resolved; });
  }) || null;
  var optionsGated = !!optionsGateSequenceDept;
  var [wasOptionsGated, setWasOptionsGated] = useState(false);
  useEffect(function(){
    if (optionsGated) {
      if (!wasOptionsGated) setWasOptionsGated(true);
      if (activeDept !== optionsGateSequenceDept) setActiveDept(optionsGateSequenceDept);
    } else if (wasOptionsGated) {
      setWasOptionsGated(false);
      setActiveDept('kit');
    }
  // eslint-disable-next-line
  }, [optionsGated, optionsGateSequenceDept, activeDept, wasOptionsGated]);
  function canSwitchToDept(id) { return !optionsGated || id === optionsGateSequenceDept; }

  // Pick up a fresher events.alt_group_resolved that arrived via App.jsx's
  // own `events` realtime subscription (e.g. another open tab/device
  // resolved this same event's pick) -- altGroupResolved's own useState
  // above is a LAZY initializer, which React only ever runs once at mount,
  // so without this this component would otherwise never notice a fresher
  // prop for the rest of this mount's lifetime, even though `event` itself
  // keeps getting fresh object references as App.jsx's local `events` array
  // updates. Merges additively only (never drops a tag this tab resolved
  // itself moments ago, whose own write below may still be in flight) --
  // the latch only ever grows, from either side. Caught by adversarial
  // review.
  useEffect(function(){
    var fromProp = (event && event.alt_group_resolved && typeof event.alt_group_resolved === 'object') ? event.alt_group_resolved : {};
    var newKeys = Object.keys(fromProp).filter(function(tag){ return !altGroupResolvedRef.current[tag]; });
    if (newKeys.length === 0) return;
    var next = Object.assign({}, altGroupResolvedRef.current);
    newKeys.forEach(function(tag){ next[tag] = true; });
    altGroupResolvedRef.current = next;
    setAltGroupResolved(next);
  // eslint-disable-next-line
  }, [event && event.alt_group_resolved]);

  // Persist the moment a group's own `resolved` first goes true (live
  // selection, from ANY path — the either-or picker above, Load defaults,
  // Add to section, …) so it latches for good: see
  // useMenuItemGrouping.js's own `resolved` computation and altGroupResolved's
  // declaration above for why. Deliberately watches every dept's groups, not
  // just the currently-gating one — a dept not currently gating can still
  // have its own already-resolved groups that need to stick the first time,
  // same as the gating one does. A plain object-diff per render (not a ref
  // gate) since altGroupsByDept is itself cheap to recompute and already
  // memoized; this effect only does any work (and only ever writes new keys
  // in, never removes one) on the render where a new tag actually resolves.
  // Skipped entirely on the public, anonymous preload path (no live session
  // to write with, same reasoning as every other write-effect in this file)
  // -- it has no mandatory gate to unlock anyway (PublicFPHub is read-only).
  // Also skipped while `seeding` -- Load Defaults' own applyPackageDefaults
  // clears alt_group_resolved to {} and awaits that write as part of its
  // reset; without this gate, THIS effect could fire on the intervening
  // render (triggered by that same clear's setAltGroupResolved) for some
  // OTHER, untouched group that's still genuinely selected, writing its own
  // {tag:true} patch concurrently with the reset's {} write -- last-write-
  // wins, so whichever lands second on the server could silently clobber
  // the other. Gating on `seeding` serializes the two: this effect can only
  // run again once Load Defaults' own write has fully finished (seeding
  // only flips back to false in its `finally`), at which point it correctly
  // self-heals any still-resolved group from the now-settled, post-reset
  // altGroupsByDept -- sequential, never concurrent. Caught by adversarial
  // review.
  useEffect(function(){
    if (preload || loading || seeding || !event || !event.id) return;
    var newlyResolved = [];
    Object.keys(altGroupsByDept).forEach(function(dept){
      (altGroupsByDept[dept] || []).forEach(function(g){
        if (g.resolved && !altGroupResolvedRef.current[g.tag]) newlyResolved.push(g.tag);
      });
    });
    if (newlyResolved.length === 0) return;
    var prev = altGroupResolvedRef.current;
    var next = Object.assign({}, prev);
    newlyResolved.forEach(function(tag){ next[tag] = true; });
    altGroupResolvedRef.current = next;
    setAltGroupResolved(next);
    supabase.from('events').update({ alt_group_resolved: next }).eq('id', event.id).then(function(res){
      if (res.error) throw res.error;
    }).catch(function(e){
      // Revert the optimistic update -- a failed write must not leave this
      // tab believing a tag is persisted when the DB never got it (same
      // revert-on-failure pattern as toggleOutsourced above). The gate
      // itself stays correctly unlocked regardless (still live-resolved),
      // this only affects whether a LATER deselect in THIS tab re-locks it.
      console.error('[EventMenuBuilder] failed to persist alt_group_resolved', e);
      altGroupResolvedRef.current = prev;
      setAltGroupResolved(prev);
    });
  // eslint-disable-next-line
  }, [altGroupsByDept, loading, preload, seeding]);

  // ── Load sales_items_meta ──
  async function loadSalesMeta() {
    try {
      // fetchAllRows, not a plain .select('*') — this table is keyed one row
      // per dish, so it scales with the dish catalogue (already 600+ rows
      // there) and would silently truncate at PostgREST's 1000-row cap with
      // no error the same way kitchen_tracking did otherwise.
      var rows = await fetchAllRows(function(){ return supabase.from('sales_items_meta').select('*'); });
      setSalesMeta(buildSalesMetaMap(rows));
    } catch (e) {
      console.error('[EventMenuBuilder] loadSalesMeta failed:', e);
      setSalesMeta({});
    }
  }

  // ── Load event_items ──
  async function loadItems() {
    if (!event || !event.id) return [];
    try {
      var res = await supabase.from('event_items').select('*').eq('event_id', event.id);
      if (res.error) throw res.error;
      return res.data || [];
    } catch (e) {
      console.error('[EventMenuBuilder] loadItems failed:', e);
      return [];
    }
  }

  // ── Load event_item_placements — see the placements state's own comment
  // above for why this always resolves to a real array (never leaves
  // `placements` state null after a successful boot). ──
  async function loadPlacements() {
    if (!event || !event.id) return [];
    try {
      var res = await supabase.from('event_item_placements').select('*').eq('event_id', event.id);
      if (res.error) throw res.error;
      return res.data || [];
    } catch (e) {
      console.error('[EventMenuBuilder] loadPlacements failed:', e);
      return [];
    }
  }

  // ── First-open seeder: migrate the event's existing flat `menu` array (kitchen
  // dishes only, same as it's always been) into event_items, once. ──
  async function seedFromLegacyMenuIfNeeded() {
    if (!event || !event.id) return [];
    var evRes = await supabase.from('events').select('event_items_initialized, menu, menu_package').eq('id', event.id).single();
    if (evRes.error) throw evRes.error;
    if (evRes.data.event_items_initialized) return await loadItems();

    var existing = await loadItems();
    if (existing.length > 0) {
      await supabase.from('events').update({ event_items_initialized: true }).eq('id', event.id);
      return existing;
    }

    var legacyMenu = Array.isArray(evRes.data.menu) ? evRes.data.menu.filter(Boolean) : [];
    var seedNames = legacyMenu;
    if (seedNames.length === 0) {
      // Raw events.menu can be legitimately empty for LMS-synced events that were
      // never manually customized — the real menu only exists as the resolved
      // package's dish list (same as App.jsx resolves it for display elsewhere).
      var pkgName = resolvePkgName(evRes.data.menu_package);
      if (pkgName) {
        // Soup-Station-style "pick any 2-3 of these 8-10" sections never get
        // auto-seeded from a raw package list — see filterAutoSeedable's own
        // comment. Only applies to this fresh-from-package fallback, not to
        // an already-curated legacyMenu above (never strip an existing,
        // deliberate selection during a one-time migration).
        seedNames = await menuItemOps.filterAutoSeedable(MENU_PACKAGES[pkgName] || [], pkgName, resolveEffectiveFunctionType(event));
      }
    }
    if (seedNames.length === 0) {
      await supabase.from('events').update({ event_items_initialized: true }).eq('id', event.id);
      return [];
    }

    setSeeding(true);
    try {
      var rows = seedNames.map(function(d, i){ return { event_id: event.id, dish_name: d, is_addon: false, ordering: i }; });
      var ins = await supabase.from('event_items').insert(rows).select();
      if (ins.error) throw ins.error;
      await supabase.from('events').update({ event_items_initialized: true }).eq('id', event.id);
      return ins.data || [];
    } finally {
      setSeeding(false);
    }
  }

  useEffect(function(){
    if (preload) return; // public hub already supplied salesMeta/items in one shot, no seed write to risk
    var cancelled = false;
    async function boot(){
      setLoading(true);
      setBootError(false);
      try {
        await loadSalesMeta();
        var items = await seedFromLegacyMenuIfNeeded();
        if (!cancelled) setDishItems(items || []);
        var loadedPlacements = await loadPlacements();
        if (!cancelled) setPlacements(loadedPlacements);
      } catch (e) {
        console.error('[EventMenuBuilder] boot failed:', e);
        alert(T2('A one-time menu setup step failed for this function — the Items tab may show as empty. Try reloading the page; if it keeps happening, contact support.'));
        if (!cancelled) setBootError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    boot();
    return function(){ cancelled = true; };
  // eslint-disable-next-line
  }, [event && event.id]);

  // ── Realtime for event_items on this event ──
  useEffect(function(){
    if (preload) return; // a static public snapshot has no live session to keep in sync
    if (!event || !event.id) return;
    var chan = supabase.channel('eitems_rt_' + event.id)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'event_items', filter: 'event_id=eq.' + event.id },
        function(payload){
          if (payload.eventType === 'INSERT' && payload.new) {
            setDishItems(function(prev){ if (prev.some(function(x){return x.dish_name===payload.new.dish_name;})) return prev; return prev.concat([payload.new]); });
          } else if (payload.eventType === 'DELETE' && payload.old) {
            setDishItems(function(prev){ return prev.filter(function(x){ return x.dish_name !== payload.old.dish_name; }); });
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            setDishItems(function(prev){ return prev.map(function(x){ return x.dish_name === payload.new.dish_name ? payload.new : x; }); });
          }
        })
      .subscribe();
    return function(){ supabase.removeChannel(chan); };
  }, [event && event.id]);

  // ── Realtime for event_item_placements on this event — a second open
  // tab/device placing or removing a dish from a specific section must be
  // reflected here too, same reasoning as event_items' own channel above.
  // A placement row's real key is (dish_name, catalogue_section_id), not
  // dish_name alone — a dish can have 2+ rows, so dedup/removal/update all
  // match on BOTH columns, never dish_name by itself. ──
  useEffect(function(){
    if (preload) return;
    if (!event || !event.id) return;
    var chan = supabase.channel('eplacements_rt_' + event.id)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'event_item_placements', filter: 'event_id=eq.' + event.id },
        function(payload){
          function sameKey(a, b) { return a.dish_name === b.dish_name && a.catalogue_section_id === b.catalogue_section_id; }
          if (payload.eventType === 'INSERT' && payload.new) {
            setPlacements(function(prev){
              var list = prev || [];
              if (list.some(function(x){ return sameKey(x, payload.new); })) return list;
              return list.concat([payload.new]);
            });
          } else if (payload.eventType === 'DELETE' && payload.old) {
            setPlacements(function(prev){ return (prev || []).filter(function(x){ return !sameKey(x, payload.old); }); });
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            setPlacements(function(prev){ return (prev || []).map(function(x){ return sameKey(x, payload.new) ? payload.new : x; }); });
          }
        })
      .subscribe();
    return function(){ supabase.removeChannel(chan); };
  }, [event && event.id]);

  // V90 — FOC (free of cost): an add-on dish a sales person waives the
  // charge on for this guest. Only meaningful on add-ons — template dishes
  // are already covered by the package's own per-head budget.
  function toggleFoc(dishName) {
    if (blockIfMenuLocked()) return;
    var cur = dishItems.find(function(x){ return x.dish_name === dishName; });
    var willBeFoc = !(cur && cur.foc);
    logFpHistory((willBeFoc ? T2('Marked FOC') : T2('Removed FOC')) + ': ' + dishName);
    return menuItemOps.toggleFocItem(itemsOpsConfig, dishItems, dishName, setDishItems);
  }

  // Outsourced (vendor-supplied) dishes — same events.outsourced_dishes array
  // Kitchen Hub, Transport & Dispatch and Store already read to keep a vendor
  // item out of production tracking/ordering (see TransportDispatch.jsx's
  // menuArr / KitchenHub.jsx), so toggling it here takes effect everywhere,
  // not just in this builder.
  var [outsourcedDishes, setOutsourcedDishes] = useState(function(){
    return (event && Array.isArray(event.outsourced_dishes)) ? event.outsourced_dishes : [];
  });
  outsourcedDishesRef.current = outsourcedDishes;
  var outsourcedSet = useMemo(function(){
    var s = {}; outsourcedDishes.forEach(function(n){ s[n] = true; }); return s;
  }, [outsourcedDishes]);
  async function toggleOutsourced(dishName) {
    if (blockIfMenuLocked()) return;
    var isOut = !!outsourcedSet[dishName];
    var next = isOut ? outsourcedDishes.filter(function(n){ return n !== dishName; }) : outsourcedDishes.concat([dishName]);
    var prev = outsourcedDishes;
    setOutsourcedDishes(next);
    logFpHistory((isOut ? T2('Unmarked outsourced') : T2('Marked outsourced')) + ': ' + dishName);
    try {
      var res = await supabase.from('events').update({ outsourced_dishes: next }).eq('id', event.id);
      if (res.error) throw res.error;
    } catch (e) {
      console.error('[EventMenuBuilder] toggleOutsourced failed:', e);
      setOutsourcedDishes(prev);
    }
  }

  // Self-heal once right after the initial load finishes, same gating/reasoning
  // as the mirrorKitchenMenu self-heal effect further below: a dish could have
  // been removed from the menu by a path that predates clearOutsourcedForRemovedDishes
  // existing at all (or by any future removal path that forgets to call it),
  // leaving a stale name sitting in events.outsourced_dishes for a dish that
  // isn't even on the menu anymore. Reconciling against the freshly-loaded
  // dishItems once per load catches that retroactively, not just going forward.
  useEffect(function(){
    if (loading || !event || !event.id || !currentUser) return;
    var present = {}; (dishItemsRef.current || []).forEach(function(x){ present[x.dish_name] = true; });
    var stale = (outsourcedDishesRef.current || []).filter(function(n){ return !present[n]; });
    if (stale.length === 0) return;
    clearOutsourcedForRemovedDishes(stale);
  // eslint-disable-next-line
  }, [loading]);

  // Delegates to eventItems.js's resolveDeptForDish — the SAME precedence
  // chain this file used to maintain its own hand-copied version of (see
  // that file's header comment). One source of truth now instead of two
  // that happened to agree today but had nothing keeping them that way.
  // Single-dept only — used by the OLD, pre-placements fallback logic still
  // intact further down this file (reachable only while `!placements`, i.e.
  // only during the brief pre-load window). isKitchenTrackedDish below needs
  // the FULL multi-dept picture instead, via effectiveDeptsForDish.
  function effectiveDeptForDish(name) {
    var meta = salesMeta[name];
    return resolveDeptForDishShared(name, {
      allDishesByName: allDishesByName,
      sectionSalesDeptMap: sectionSalesDeptMap,
      metaDeptByName: { [name]: meta && meta.sales_dept },
      dishNameToPkgDept: dishNameToPkgDept,
      sectionOverrideDept: sectionOverrideDept,
    });
  }

  // Every real department this dish spans for THIS event — real placements
  // win outright when any exist (decision 4 of the menu-placement rebuild),
  // falling back to effectiveDeptForDish's single-dept chain only for a dish
  // with zero placements (not yet seeded). Same precedence eventItems.js's
  // own getEventItemsByDept/syncAllKitchenMenuMirrors already use, shared via
  // resolveDeptsForDish instead of a second hand-copied version here — that
  // second copy (this function, before this fix) is exactly what let this
  // file's own isKitchenTrackedDish disagree with the rest of the app for a
  // dish with real placements in 2+ departments. Reported and fixed.
  var placementDeptsByDish = useMemo(function(){
    return buildEventPlacementDeptContext(placements || [], sections);
  }, [placements, sections]);
  function effectiveDeptsForDish(name) {
    var meta = salesMeta[name];
    return resolveDeptsForDish(name, placementDeptsByDish, {
      allDishesByName: allDishesByName,
      sectionSalesDeptMap: sectionSalesDeptMap,
      metaDeptByName: { [name]: meta && meta.sales_dept },
      dishNameToPkgDept: dishNameToPkgDept,
      sectionOverrideDept: sectionOverrideDept,
    });
  }

  // Whether Kitchen actually tracks this dish (events.menu / Kitchen Hub's
  // Event Day, Prep Day, Analytics...). NOT the same question as "what dept
  // tab is it filed under" (effectiveDeptForDish, above) — sales_dept only
  // ever routes which Proposal-builder / Items-tab tab a dish shows under; a
  // dish Kitchen actually cooks (has a real SOP/recipe mapping) belongs in
  // Kitchen Tracking regardless of which dept tab it's organized under there
  // — e.g. a Bakery-tab dessert that's a genuine Kitchen-cooked SOP item.
  // Beverage/Fruit win outright the moment EITHER is one of this dish's real
  // departments (isKitchenTrackedDept, eventItems.js) — a dish placed under
  // both a kitchen-side section and a Beverages one (e.g. "Mineral Water
  // 250ml") is a Beverages dish, full stop, never also kept in Kitchen
  // tracking just because it has a kitchen-side placement too.
  function isKitchenTrackedDish(name) {
    var d = allDishesByName[name];
    if (!d || !d.hasRecipe) return false;
    return isKitchenTrackedDept(effectiveDeptsForDish(name));
  }

  // Kitchen Hub's entire production pipeline reads events.menu as a flat kitchen
  // dish list — keep it in perfect sync so nothing there needs to change.
  async function mirrorKitchenMenu(items) {
    // Guard against a not-yet-hydrated dish catalogue: isKitchenTrackedDish
    // would wrongly say "no recipe" for every single dish (allDishesByName
    // empty), and writing that as the new events.menu would silently wipe
    // Kitchen Hub's whole dish list for this event. A real "nothing selected
    // has a recipe" case is only possible when items itself is empty.
    if (items.length > 0 && Object.keys(allDishesByName).length === 0) {
      console.error('[EventMenuBuilder] mirrorKitchenMenu: dish catalogue not loaded yet — skipping sync to avoid wiping events.menu');
      return;
    }
    var kitchenNames = items.filter(function(x){ return isKitchenTrackedDish(x.dish_name); }).map(function(x){ return x.dish_name; });
    try {
      var res = await supabase.from('events').update({ menu: kitchenNames }).eq('id', event.id);
      if (res.error) throw res.error;
    } catch (e) {
      console.error('[EventMenuBuilder] mirrorKitchenMenu failed:', e);
      alert(T2('Kitchen Hub menu sync failed — this dish list may not reach Kitchen Hub:') + ' ' + (e.message || e));
    }
  }

  // Fable audit "orphaned rows on dish removal": a dish's own kitchen_tracking
  // row (keyed evId|dishName) used to never get cleared when the dish left
  // this event's menu — local state or server — so re-adding the SAME dish
  // to the SAME event later resurrected its old ready/step progress, looking
  // like it had already been worked on. Called at the exact moment a dish is
  // deliberately removed (toggleDish/removeWholeSection below), NOT from a
  // reactive comparison against events.menu — that mirror is known to go
  // transiently stale right after a package quick-start/switch (see
  // kitchenDishKey.js's realDeptExcludesDish header comment), and wiping a
  // row based on a transient absence there would risk destroying a chef's
  // real in-progress data instead of just stale data.
  // No-op if this view wasn't given write access to kitchen_tracking (the
  // public FP link — PublicFPHub.jsx — never is, and never reaches this
  // code path anyway: it mounts read-only, currentUser null, straight into
  // the FP print tab) or if nothing was ever tracked for these names (no
  // local entry to clear) — setKitchenTracking's updater returns the exact
  // same `prev` reference in that case, so React skips the re-render too.
  function clearKitchenTrackingForRemovedDishes(names) {
    clearKitchenTrackingForRemovedDishesShared(setKitchenTracking, event && event.id, names);
  }

  // A dish removed from the menu by ANY path (Load defaults' reset, a single
  // toggle, a whole-section removal) must also lose its outsourced tag —
  // otherwise it stays marked outsourced forever (reappearing pre-tagged if
  // re-added later) even though it's no longer on the menu at all.
  // User-reported 2026-12-12 — originally patched inline inside Load
  // defaults' own applyPackageDefaults only; this is the same fix pulled out
  // into one helper and wired into every other full-removal call site
  // alongside clearKitchenTrackingForRemovedDishes above, which the first
  // pass missed (removeWholeSection, the single-dish toggle, and the
  // placement toggle's own full-removal branch all delete a dish from
  // event_items just as finally as Load defaults does). Uses the ref, not
  // the closed-over outsourcedDishes state, for the same stale-closure
  // reason dishItemsRef/placementsRef are used elsewhere in this file.
  async function clearOutsourcedForRemovedDishes(names) {
    if (!names || names.length === 0 || !event || !event.id) return;
    var removedSet = {}; names.forEach(function(n){ removedSet[n] = true; });
    var current = outsourcedDishesRef.current || [];
    var stillOutsourced = current.filter(function(n){ return !removedSet[n]; });
    if (stillOutsourced.length === current.length) return;
    outsourcedDishesRef.current = stillOutsourced;
    setOutsourcedDishes(stillOutsourced);
    try {
      var res = await supabase.from('events').update({ outsourced_dishes: stillOutsourced }).eq('id', event.id);
      if (res.error) throw res.error;
    } catch (e) {
      console.error('[EventMenuBuilder] clearing outsourced flags on removal failed:', e);
    }
  }

  // V79 — self-heal once right after the initial load finishes (using the fresh,
  // post-render salesMeta/dishNameToPkgDept — not the stale closures still in
  // scope inside boot() itself). Covers events whose items arrived by some path
  // other than a toggle in this editor (e.g. converted from a won proposal), so
  // Kitchen Hub sees the right menu the moment anyone opens this event, not only
  // after the next manual toggle.
  useEffect(function(){
    // No currentUser means no real session drove this open at all (the
    // public FP hub's read-only preview, currentUser={null}) — there is no
    // legitimate reason for a no-identity viewer to ever write to events.menu,
    // and doing so from an anonymous session on possibly-incomplete catalogue
    // data (see preload's header comment) risked silently overwriting the
    // real Kitchen menu with a wrong one. This check is NOT preload-specific
    // on purpose: it closes the gap for any currentUser-less render, today,
    // independent of whether preload is used.
    if (loading || !event || !event.id || !currentUser) return;
    mirrorKitchenMenu(dishItems);
  // eslint-disable-next-line
  }, [loading]);

  // A brand-new custom dish can't be judged by isKitchenTrackedDish inside
  // addCustomDish itself: that handler's allDishesByName predates the
  // setDishLibBump re-render that makes the new dish resolvable (so hasRecipe
  // reads as unknown/false), and its effectiveDeptForDish predates the
  // sectionOverrides tag just saved (so a dish tagged into a Beverages/Fruits
  // section could be wrongly judged "Kitchen" using its OLD, pre-tag dept).
  // Defer the check to the render that has dishLibBump, dishItems AND
  // sectionOverrides all applied — same self-heal idea as the V79 effect
  // above, just fired once per add instead of once per initial load.
  // { name } — single-dish add, only re-mirrors if THAT dish is itself
  // kitchen-tracked (skips a pointless write for e.g. a plain beverage add);
  // { all: true } — a bulk change (removeWholeSection) can shift MANY
  // dishes' resolved department at once, any of which could flip
  // kitchen-tracked status, so there's no single name to gate on — always
  // re-mirror.
  var [pendingKitchenMirror, setPendingKitchenMirror] = useState(null); // { name } | { all: true } | null, a fresh object every time so this re-fires each time
  useEffect(function(){
    if (!pendingKitchenMirror) return;
    if (!event || !event.id || !currentUser) return; // same guard as the V79 effect above
    if (pendingKitchenMirror.all || isKitchenTrackedDish(pendingKitchenMirror.name)) mirrorKitchenMenu(dishItems);
  // eslint-disable-next-line
  }, [pendingKitchenMirror]);

  // ── V78: Function Plan (event_function_plans, one row per event) ──
  var fpCancelledRef = useRef(false);
  function loadFp() {
    if (!event || !event.id) return;
    setFpLoadError(null);
    (async function(){
      try {
        var res = await supabase.from('event_function_plans').select('*').eq('event_id', event.id).maybeSingle();
        if (res.error) throw res.error;
        if (!fpCancelledRef.current) setFp(res.data || { event_id: event.id });
      } catch (e) {
        console.error('[EventMenuBuilder] load FP failed:', e);
        if (!fpCancelledRef.current) { setFp(null); setFpLoadError(e); }
      }
    })();
  }
  useEffect(function(){
    if (preload) return; // fp already seeded from preload above; no live session to subscribe for
    fpCancelledRef.current = false;
    loadFp();
    // Keeps the Final/Locked badge, blockIfMenuLocked, and the "did someone
    // else already change this?" checks in writeFpLockState fresh without
    // needing every write to be the thing that discovers a stale view — a
    // tablet sitting on this tab when another device locks/unlocks/marks
    // final sees it update live instead of silently acting on old state
    // until its next own write happens to fail.
    var unsub = (event && event.id) ? dbSubscribe('event_function_plans', function(payload){
      var row = (payload && (payload.new || payload.old)) || {};
      if (row.event_id !== event.id) return;
      if (payload.eventType === 'DELETE') { if (!fpCancelledRef.current) setFp({ event_id: event.id }); return; }
      // Refetch rather than trust payload.new directly — fp_history/
      // lock_history are large jsonb columns, and an unchanged TOASTed
      // column can be omitted from a realtime payload (same risk already
      // flagged for events.menu elsewhere in this app).
      loadFp();
    }) : (function(){});
    return function(){ fpCancelledRef.current = true; unsub(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event && event.id]);

  // Kitchen Hub's D-1 planning already scans events.special for dietary keywords
  // (jain, no onion, nut-free, gluten...) — mirror the FP's text fields into it so
  // that existing detection picks up whatever sales captures here, unchanged.
  async function mirrorFPToEvent(fpRow) {
    var parts = [];
    if (fpRow.guest_preference) parts.push('Guest pref: ' + fpRow.guest_preference);
    if (fpRow.guest_community) parts.push('Community: ' + fpRow.guest_community);
    if (fpRow.spice_tolerance) parts.push('Spice: ' + fpRow.spice_tolerance);
    if (fpRow.service_notes) parts.push('Service: ' + fpRow.service_notes);
    if (fpRow.general_notes) parts.push('Notes: ' + fpRow.general_notes);
    var payload = { special: parts.length ? parts.join(' | ') : null };
    try {
      var res = await supabase.from('events').update(payload).eq('id', event.id);
      if (res.error) throw res.error;
    } catch (e) {
      console.error('[EventMenuBuilder] mirrorFPToEvent failed:', e);
      alert(T2('The Function Plan field saved, but this allergy/dietary note may not have reached Kitchen Hub — please double-check Kitchen Hub\'s D-1 view for this event.') + ' (' + (e.message || e) + ')');
    }
  }

  // Re-fetches the specific columns about to be touched immediately before
  // writing, same pattern as menuItemOps.js's mergeOverridesForWrite — the
  // three write functions below used to build their whole upserted payload
  // from the LOCAL fp snapshot (which can be stale by however long it's been
  // since this tablet last loaded/received an update), so one tablet's edit
  // could silently carry an old lock_history/fp_history array over whatever
  // another tablet had already appended to it, or even un-lock an FP another
  // device had just marked final. Returns null if the row doesn't exist yet.
  async function fetchFpFresh(cols) {
    var res = await supabase.from('event_function_plans').select(cols).eq('event_id', event.id).maybeSingle();
    if (res.error) throw res.error;
    return res.data || null;
  }

  async function saveFPField(field, value) {
    if (!fp) { alert(T2('Function Plan failed to load — cannot save. Please retry.')); return; }
    var prevVal = fp[field];
    var who = (currentUser && currentUser.name) || null;
    var historyEntry = null;
    // Only log an actual change — a field that's blurred without being
    // touched still calls onSaveField in a couple of spots (e.g. re-saving
    // guest_signature_name alongside the signature itself), and that isn't
    // a change worth cluttering the history with.
    if (prevVal !== value && !(prevVal == null && value == null)) {
      var label = FP_FIELD_LABELS[field] || field;
      var summary = T2('Changed') + ' ' + T2(label) + ': ' + formatFpHistoryValue(field, prevVal) + ' → ' + formatFpHistoryValue(field, value);
      historyEntry = { at: new Date().toISOString(), by: who, summary: summary };
    }
    var localNext = { ...fp, [field]: value };
    if (historyEntry) localNext.fp_history = [ ...(fp.fp_history || []), historyEntry ];
    setFp(localNext);
    try {
      var fresh = await fetchFpFresh('fp_history, created_by');
      var payload = { event_id: event.id, [field]: value };
      if (historyEntry) payload.fp_history = [ ...((fresh && fresh.fp_history) || []), historyEntry ];
      if (!(fresh && fresh.created_by) && who) payload.created_by = who;
      // Upsert is safe here even though it carries only the touched
      // columns: Postgres' ON CONFLICT DO UPDATE SET only touches the
      // columns actually present in the payload, leaving every other
      // column (including a concurrently-changed lock state) untouched.
      var res = await supabase.from('event_function_plans').upsert(payload, { onConflict: 'event_id' }).select().single();
      if (res.error) throw res.error;
      setFp(res.data);
      await mirrorFPToEvent(res.data);
    } catch (e) {
      console.error('[EventMenuBuilder] saveFPField failed:', e);
      alert(T2('Failed to save:') + ' ' + (e.message || e));
    }
  }

  // Shared append-only history write for anything that changes the FP but
  // doesn't go through saveFPField/writeFpLockState — menu dish add/remove,
  // FOC toggles, outsourced toggles. One extra write per action; best-effort
  // (a history write failing should never undo or block the action itself).
  async function logFpHistory(summary) {
    if (!fp) return;
    var who = (currentUser && currentUser.name) || null;
    var histEntry = { at: new Date().toISOString(), by: who, summary: summary };
    setFp(function(prevFp){
      var base = prevFp || { event_id: event.id };
      return { ...base, fp_history: [ ...(base.fp_history || []), histEntry ] };
    });
    try {
      var fresh = await fetchFpFresh('fp_history, created_by');
      var payload = { event_id: event.id, fp_history: [ ...((fresh && fresh.fp_history) || []), histEntry ] };
      if (!(fresh && fresh.created_by) && who) payload.created_by = who;
      var res = await supabase.from('event_function_plans').upsert(payload, { onConflict: 'event_id' }).select().single();
      if (res.error) throw res.error;
      setFp(res.data);
    } catch (e) {
      console.error('[EventMenuBuilder] logFpHistory failed:', e);
    }
  }

  // ── Head Chef acknowledgement — a one-way "I've seen this FP" stamp,
  // pressed from the print view's own button (head_chef role only — gated
  // there, not here). Surfaced to sales as a "Chef Ack" column in
  // BookedFunctionsView and on the public FP Hub's calendar cards (both
  // already read event_function_plans the same way "Made By" does).
  // `snapshot` -- {fp: {key: diffVal}, dishNames: [...], dishPlacement: {name: "dept|section"}} --
  // is built by FunctionPlanPrintView from exactly what it just rendered, so
  // a later print can diff "now" against "what the chef actually saw" and
  // highlight anything that changed since, whether that's a menu dish being
  // added/removed, a dish RE-TAGGED to a different dept/section (same dish
  // set, different placement — dishPlacement is what catches this), an
  // F&B/banquet info line, a timing, anything printed. Re-acknowledging (the
  // button reappears once something changes) overwrites the snapshot with
  // the current one, clearing every highlight the chef has now reviewed.
  async function ackFpChef(snapshot) {
    if (!fp) return;
    var who = (currentUser && currentUser.name) || null;
    if (!who) return;
    var now = new Date().toISOString();
    var wasAlreadyAcked = !!fp.chef_ack_by;
    var histEntry = { at: now, by: who, summary: T2(wasAlreadyAcked ? 'Head chef re-acknowledged this Function Plan' : 'Head chef acknowledged this Function Plan') };
    setFp(function(prevFp){
      var base = prevFp || { event_id: event.id };
      return { ...base, chef_ack_by: who, chef_ack_at: now, chef_ack_snapshot: snapshot, fp_history: [ ...(base.fp_history || []), histEntry ] };
    });
    try {
      var fresh = await fetchFpFresh('fp_history, created_by');
      var payload = { event_id: event.id, chef_ack_by: who, chef_ack_at: now, chef_ack_snapshot: snapshot,
        fp_history: [ ...((fresh && fresh.fp_history) || []), histEntry ] };
      if (!(fresh && fresh.created_by) && who) payload.created_by = who;
      var res = await supabase.from('event_function_plans').upsert(payload, { onConflict: 'event_id' }).select().single();
      if (res.error) throw res.error;
      setFp(res.data);
    } catch (e) {
      console.error('[EventMenuBuilder] ackFpChef failed:', e);
      alert(T2('Failed to save:') + ' ' + (e.message || e));
    }
  }

  // ── Lock / Mark Final / unlock (V92, split V93) — "Lock" freezes the FP
  // while the team is still drafting it, with no Kitchen notification.
  // "Mark Final" locks it (if not already) AND notifies Kitchen — the only
  // action that does, so drafting back and forth under a plain Lock never
  // spams them with the same FP "changing" multiple times. Re-opening a
  // locked FP always asks for a reason so there's a record of why it moved;
  // every transition appends to lock_history rather than overwriting it, and
  // notifyKitchen (in-app bell + web push, below) only fires for Mark Final
  // and for an unlock that reopens an FP Kitchen had actually already seen.
  var [fpLockModal, setFpLockModal] = useState(null); // null | 'lockOnly' | 'markFinal' | 'unlock'
  var [unlockReason, setUnlockReason] = useState('');
  // Admin-set in Access Manager (Security card) — a shared code staff must
  // enter to re-open a locked FP, so it takes more than just typing any
  // reason into the prompt below. Empty = admin hasn't set one, so unlocking
  // falls back to reason-only, same as before this existed.
  var [unlockCode, setUnlockCode] = useState('');
  // Whether a code is even configured. Reads APP_SETTINGS directly (same
  // boot-hydrated client cache AccessManager's Security card already reads
  // off) rather than via the fp_unlock_code_required()/verify_fp_unlock_code()
  // RPCs those functions were written for — those only exist once RLS
  // "stage 2" (supabase/migrations/20261112010000_rls_stage2_enforced.sql)
  // is live, which depends on real Supabase Auth sign-in that hasn't shipped
  // yet (see that migration's own header) — calling them 404s against the
  // current DB and the unlock modal always showed "Could not verify the
  // code". app_settings is still openly readable under RLS stage 1 (every
  // client already has fp_unlock_code sitting in APP_SETTINGS at boot, same
  // as before this RPC layer was written), so this is no less secure than
  // today's actual deployed state — just restores the feature to it.
  var fpCodeRequired = !!(APP_SETTINGS.fp_unlock_code && APP_SETTINGS.fp_unlock_code.trim());
  // The person who marked it final can always re-open their own FP with just
  // a reason, same as before the code existed — the code is only a gate
  // against someone OTHER than the locker re-opening it.
  var isOwnLock = !!(fp && fp.locked_by && currentUser && currentUser.name && fp.locked_by === currentUser.name);
  var showUnlockCodeField = !isOwnLock && fpCodeRequired;

  // A locked FP has to freeze the menu too — otherwise "locking" only
  // protects the text fields while dishes keep changing underneath it,
  // which is no protection at all. Unlocking (via the existing flow above —
  // free for whoever locked it, code-gated for anyone else) is the one gate
  // for both; there's no separate bypass for menu edits specifically.
  function blockIfMenuLocked() {
    // A load failure means the real lock state is unknown — treat it as
    // locked rather than silently letting menu edits through on a guess.
    if (fpLoadError) { alert(T2("Could not confirm this Function Plan's lock state — try reloading before changing the menu.")); return true; }
    if (!(fp && fp.locked)) return false;
    alert(T2('This Function Plan is locked. Unlock it first to change the menu.'));
    return true;
  }

  // The highest-stakes write in this file — lock/unlock/mark-final — so it's
  // the one place that does a genuine optimistic-concurrency check, not just
  // a fresh-fetch-then-merge. A stale upsert here used to be able to un-lock
  // an FP another tablet had already marked Final (and vice versa), silently
  // dropping whichever lock/fp_history entries the OTHER tablet's action had
  // just appended. Returns true only if the write actually took effect.
  async function writeFpLockState(patch, histEntry, fpHistorySummary) {
    if (!fp) { alert(T2('Function Plan failed to load — cannot change lock state. Please retry.')); return false; }
    var expectedLocked = !!fp.locked;
    var expectedSent = !!fp.sent_to_kitchen;
    var localNext = { ...fp, ...patch,
      lock_history: [ ...(fp.lock_history || []), histEntry ],
      fp_history: [ ...(fp.fp_history || []), { at: histEntry.at, by: histEntry.by, summary: fpHistorySummary } ] };
    if (!localNext.created_by && currentUser && currentUser.name) localNext.created_by = currentUser.name;
    setFp(localNext);
    try {
      // The row may not exist yet if this is the very first thing anyone's
      // done on this FP (no field ever saved) — create it if missing before
      // the conditional update below, which can only ever affect a row that
      // already exists. ON CONFLICT DO NOTHING, so a harmless no-op if the
      // row is already there.
      await supabase.from('event_function_plans').upsert({ event_id: event.id }, { onConflict: 'event_id', ignoreDuplicates: true });
      var fresh = await fetchFpFresh('lock_history, fp_history, created_by');
      var payload = { ...patch,
        lock_history: [ ...((fresh && fresh.lock_history) || []), histEntry ],
        fp_history: [ ...((fresh && fresh.fp_history) || []), { at: histEntry.at, by: histEntry.by, summary: fpHistorySummary } ] };
      if (!(fresh && fresh.created_by) && currentUser && currentUser.name) payload.created_by = currentUser.name;
      var res = await supabase.from('event_function_plans')
        .update(payload)
        .eq('event_id', event.id).eq('locked', expectedLocked).eq('sent_to_kitchen', expectedSent)
        .select();
      if (res.error) throw res.error;
      if (!res.data || res.data.length !== 1) {
        // Nothing matched: the lock state changed on another device since
        // this tablet last saw it. Resync to the real current state instead
        // of silently proceeding as if our own stale view were still right.
        var full = await supabase.from('event_function_plans').select('*').eq('event_id', event.id).maybeSingle();
        if (!full.error) setFp(full.data || fp);
        alert(T2("This Function Plan's lock state was changed on another device — review and try again."));
        return false;
      }
      setFp(res.data[0]);
      return true;
    } catch (e) {
      console.error('[EventMenuBuilder] FP lock state save failed:', e);
      alert(T2('Failed to save:') + ' ' + (e.message || e));
      return false;
    }
  }

  // Best-effort: a notification failing to send should never block the lock/
  // unlock itself, so this never throws into its caller.
  async function notifyKitchen(kind, title, body) {
    try {
      var ins = await supabase.from('notifications').insert({
        target_role: 'kitchen', event_id: event.id, kind: kind, title: title, body: body,
      }).select().single();
      if (ins.error) throw ins.error;
      // Push is background delivery only (closed/backgrounded tabs) — an open
      // tab already got this via the realtime insert above, so a failure here
      // (no VAPID secrets configured yet, no subscribed devices...) is fine to
      // swallow rather than surface to whoever just locked the FP.
      supabase.functions.invoke('send-push', { body: { notification_id: ins.data.id } }).catch(function (e) {
        console.error('[EventMenuBuilder] send-push invoke failed:', e);
      });
    } catch (e) {
      console.error('[EventMenuBuilder] notifyKitchen failed:', e);
    }
  }

  // Lock only freezes editing — a team still drafting the FP uses this so it
  // can't be changed by accident, without pinging Kitchen about a plan that
  // isn't ready yet.
  async function confirmLockOnly() {
    var who = (currentUser && currentUser.name) || null;
    var now = new Date().toISOString();
    var ok = await writeFpLockState(
      { locked: true, locked_at: now, locked_by: who, sent_to_kitchen: false },
      { action: 'locked', by: who, at: now },
      T2('Locked (not yet sent to Kitchen)')
    );
    if (ok) setFpLockModal(null);
  }

  // Mark Final is the one action that actually notifies Kitchen — locks the
  // FP if it isn't already (preserving the original lock_at/by if it was
  // locked first via Lock above, since sent_to_kitchen_at/by is this
  // action's own record), and fires the notification exactly once per
  // "final" moment, not on every Lock/Unlock cycle while drafting.
  async function confirmMarkFinal() {
    var who = (currentUser && currentUser.name) || null;
    var now = new Date().toISOString();
    var patch = { locked: true, sent_to_kitchen: true, sent_to_kitchen_at: now, sent_to_kitchen_by: who };
    if (!(fp && fp.locked)) { patch.locked_at = now; patch.locked_by = who; }
    var ok = await writeFpLockState(
      patch,
      { action: 'marked_final', by: who, at: now },
      T2('Marked Final — sent to Kitchen')
    );
    if (!ok) return; // write didn't take — don't tell Kitchen about something that didn't happen
    setFpLockModal(null);
    notifyKitchen('fp_locked', T2('FP released') + ': ' + (event.guest || T2('Function')),
      (event.date ? event.date + ' · ' : '') + (who ? T2('by') + ' ' + who : ''));
  }

  async function confirmUnlock() {
    var who = (currentUser && currentUser.name) || null;
    var reason = unlockReason.trim();
    if (!reason) return;
    if (showUnlockCodeField) {
      // Compared client-side against APP_SETTINGS (see fpCodeRequired's
      // comment above) -- not a server-verified RPC, since that RPC doesn't
      // exist in the current DB. No weaker than today's actual deployed
      // state: app_settings.fp_unlock_code is already openly readable (RLS
      // stage 1), so every client already has this value in memory.
      if (unlockCode.trim() !== (APP_SETTINGS.fp_unlock_code || '').trim()) { alert(T2("Incorrect code.")); return; }
    }
    // Kitchen only hears about this unlock if they'd actually been sent the
    // FP before — reopening a plan that was only ever locked-while-drafting
    // (never marked final) is not news to them.
    var wasSentToKitchen = !!(fp && fp.sent_to_kitchen);
    var ok = await writeFpLockState(
      { locked: false, sent_to_kitchen: false },
      { action: 'unlocked', by: who, at: new Date().toISOString(), reason: reason },
      T2('Unlocked for a late change') + ' — ' + reason
    );
    if (!ok) return;
    setFpLockModal(null);
    setUnlockReason('');
    setUnlockCode('');
    if (wasSentToKitchen) {
      notifyKitchen('fp_unlocked', T2('FP changed — last-minute update') + ': ' + (event.guest || T2('Function')),
        reason + (who ? ' (' + who + ')' : ''));
    }
  }

  // ── All selected dish names grouped by effective dept, for the printable FP ──
  // Caught by a Fable audit ("stale deps on itemsByDept / menuDiffByDept"):
  // effectiveDeptForDish reads sectionOverrideDept (a per-event placement-tag
  // override, resolved by useMenuItemGrouping.js) as part of its own
  // precedence chain, but this memo's dep array never listed it — the same
  // omission newSectionsByDept's own deps (below) were already fixed to
  // include, and the exact class of bug this codebase has hit before (see
  // this file's own header-adjacent useMenuItemGrouping.js comment on
  // deptDishes). Re-tagging a dish's placement (which changes
  // sectionOverrideDept) didn't recompute itemsByDept until some UNRELATED
  // dependency happened to change and force a recompute — the FP print's
  // dept groupings (and everything downstream of them, including the
  // ack-diff placement signature) could silently show the dish under its
  // OLD department until then.
  // Multi-dept via effectiveDeptsForDish, not the single-dept
  // effectiveDeptForDish — a dish with real placements in 2+ departments
  // (e.g. "Mineral Water 250ml", placed under both a kit section and a bev
  // one) genuinely prints on BOTH departments' FP pages, same as
  // getEventItemsByDept's own un-exclusive per-dept push; this is a
  // PRINT/communication grouping, not the kitchen-TRACKING question
  // isKitchenTrackedDish/isKitchenTrackedDept answers (where bev/frt wins
  // outright) — those are deliberately different rules for different
  // purposes. Found still single-dept (pre-placements-cutover) by
  // adversarial review while fixing the kitchen-tracking side of this same
  // class of bug — a real, live gap: this feeds FunctionPlanPrintView's
  // itemsByDept prop directly (its per-dept page dish lists), so a
  // dual-placed dish was only ever printing on ONE department's page.
  var itemsByDept = useMemo(function(){
    var out = {};
    SALES_DEPTS.forEach(function(d){ out[d.id] = []; });
    dishItems.forEach(function(x){
      effectiveDeptsForDish(x.dish_name).forEach(function(dept){
        if (!out[dept]) out[dept] = [];
        out[dept].push(x.dish_name);
      });
    });
    return out;
  // eslint-disable-next-line
  }, [dishItems, dishNameToPkgDept, allDishesByName, sectionSalesDeptMap, salesMeta, sectionOverrideDept, placementDeptsByDish]);

  // dish_name -> a sortable number for the printable FP's catalogue order.
  // dish_catalogue_sections' sort_order is only meaningful among SIBLINGS —
  // e.g. "Tandoori Snacks"=10 and "Awadhi Cuisine"=10 are both "10" but live
  // under different top-level parents ("Pass Around Snacks"=20 vs "Indian
  // Main Course"=80), so sorting on the leaf's own sort_order alone ties
  // snack and main-course dishes together and leaves them in arbitrary
  // selection order (the bug: Lababdar printing before Shashlik). Combining
  // the top-level ancestor's sort_order (the dominant term) with the leaf's
  // own sort_order (the tie-break among siblings under the same parent)
  // reproduces the real menu flow: Snacks, then Live stations, Soups,
  // Salads, Achar/Papad, Main Course, Rice, Breads, Desserts, ...
  // *1000 assumes no more than ~2 levels of nesting and child sort_orders
  // well under 1000 — true of every row in dish_catalogue_sections today.
  // dish_name -> the catalogue section id that actually governs its print
  // grouping for a no-package event: a per-event sectionOverrides tag (the
  // section picked in the "add dish" modal) when it resolves to a real
  // section, else the dish's own catalogue section_id, else null (Extras).
  // dishSectionOrder (sort key) and dishSectionName (heading) are BOTH
  // derived from this single resolution so they can never disagree about
  // which section a dish is in — they used to be resolved separately, which
  // let the same heading print twice, split apart by the veg/non-veg
  // tie-break, and let an override-tagged "extra" dish sit in its own
  // disconnected Extras block instead of merging into the real section it
  // was tagged to.
  // catalogue_section_id -> what the active package says about it: its own
  // section/subsection NAME (the print's/builder's "package name wins over
  // the raw catalogue name" rule — useMenuItemGrouping.js's
  // groupedByPlacements uses the identical rule for pill labels, so the
  // builder and the print never show two different names for the same
  // section) and its own default dish list (used by menuDiffByDept's
  // placements-mode diff below as the BASELINE to compare real placements
  // against). One shared id-first/name-second resolution feeds both —
  // avoids a third near-identical resolver in this same file (the hook's
  // own catalogueIdFor is a separate, deliberate duplicate across files;
  // THIS file doesn't need two of its own on top of that).
  var pkgCatalogueInfoByCatId = useMemo(function(){
    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    return buildPkgCatalogueInfoByCatId(pkgSecs, sections);
  }, [templateInfo.name, sections]);
  var packageSectionNameByCatId = useMemo(function(){
    var out = {};
    Object.keys(pkgCatalogueInfoByCatId).forEach(function(id){ out[id] = pkgCatalogueInfoByCatId[id].name; });
    return out;
  }, [pkgCatalogueInfoByCatId]);
  // The inverse of pkgCatalogueInfoByCatId: dish name -> every real
  // catalogue id the package's own definition places it under (an array —
  // a dish native to 2+ package sections at once, e.g. "Assorted Soft
  // Drinks" in both Assembly Menu and Phera Menu, resolves to 2+ ids).
  // Used only to SEED placements for a dish that was just bulk-selected
  // (loadPackageDefaults) without going through the per-pill
  // onTogglePlacement click — never read for anything else, so there's no
  // risk of this drifting from pkgCatalogueInfoByCatId; it's built from it.
  // Stripped of the Assembly Menu/Phera Menu catalogue id(s) for a non-
  // Wedding event (see stripWeddingOnlyCatalogueIds/classifyPkgWeddingOnlyDishNames
  // in menuSectionDiff.js) — a multi-home dish (also grouped under one of
  // THIS package's other sections, e.g. "Mineral Water 250ml" under both
  // Assembly Menu and Beverages) still seeds/keeps its placement at that
  // other native id; it's only ever placed at the wedding-only one when the
  // event actually is a Wedding.
  var catalogueIdsByPkgDishName = useMemo(function(){
    var raw = buildCatalogueIdsByPkgDishName(pkgCatalogueInfoByCatId);
    return stripWeddingOnlyCatalogueIds(raw, pkgCatalogueInfoByCatId, resolveEffectiveFunctionType(event));
  }, [pkgCatalogueInfoByCatId, event && event.type, event && event.lms_raw]);

  // One-time self-heal, same idea as the V79 Kitchen-mirror self-heal
  // above: any dish selected before this session's placement-seeding
  // existed — every event built via "Load defaults" or an either-or pick
  // prior to the placement rebuild shipping — is genuinely selected
  // (event_items) but has zero event_item_placements rows ANYWHERE, which
  // made it print as a false "− dish" against the package baseline and
  // show unchecked in its own catalogue pill. Repairs itself the moment
  // anyone opens the event, rather than only once someone happens to
  // click "Load defaults" again.
  //
  // Scoped here to a dish with ZERO placements ANYWHERE — not just zero at
  // its own native id, which seedPlacementsForDishes' own per-dish skip
  // alone used to leave this effect checking. That native-id-only gate
  // can't tell "never seeded" apart from "a human just deliberately
  // scoped-removed this dish's native placement, on purpose, keeping only
  // its ad hoc one" — both look identical from the DB's own current state
  // (zero placements at the native id). Reported live: scoped-removing
  // "Matra Kulcha"'s native Chaat Station placement (keeping its ad hoc
  // Phera Menu one) got silently RE-ADDED the moment this effect's own
  // dependencies (`placements`) next changed, since the dish still had
  // zero placements at its native id by seedPlacementsForDishes' own
  // check. A dish with ANY real placement — native or ad hoc — has
  // already been touched by the placements-aware system, so its current
  // set is trusted as the human's own deliberate choice from then on;
  // this filter is a permanent, survives-reload gate on that one dish (not
  // the whole event — a first version of this fix gated on the EVENT
  // having ANY placement at all, which also correctly stopped the
  // re-add, but then left any OTHER still-genuinely-unseeded dish in that
  // same event unhealed forever too; caught by adversarial review).
  //
  // Known, accepted trade-off: a BRAND-NEW dish added cold via "Add to
  // section" straight to a non-native section (seedPlacementsForDishes'
  // own doc comment describes this ordering case) now also no longer gets
  // its own native placement auto-added by this effect, since it already
  // has one (ad hoc) placement the instant it's created. Only the
  // explicit "Load defaults" button restores it from there — accepted,
  // since this effect's whole purpose is catching up genuinely-legacy,
  // zero-placement dishes, not quietly adding a placement nobody asked for
  // next to one the user DID explicitly choose.
  //
  // seedPlacementsForDishes is idempotent and a true no-op (no DB call at
  // all) once every placement already exists, so this is safe to let
  // re-run as placements/catalogueIdsByPkgDishName settle during boot —
  // no ref-gate needed, and none would be safe here anyway: sections
  // (catalogueIdsByPkgDishName's own input) loads on a separate effect,
  // not gated by `loading`, so a one-shot ref could fire before it's ready
  // and never get a second chance.
  useEffect(function(){
    if (loading || !event || !event.id || !currentUser || !placements) return;
    if (Object.keys(catalogueIdsByPkgDishName).length === 0) return;
    // Reads the REFS, not this render's own dishItems/placements closure,
    // and hands seedPlacementsForDishes a live getter for the same reason.
    // This effect is async and re-fires on every dishItems/placements
    // change, so it routinely overlaps another write that is mid-flight —
    // and it used to write this render's `placements` snapshot (plus its
    // own new rows) back as an absolute value, twice. Root-caused on a real
    // event, 2026-12-16: "Load defaults" sets the new dishItems, awaits one
    // more round trip, THEN prunes the removed dishes' placements. This
    // effect fired in that gap off a render that still held the un-pruned
    // placements, and wrote them straight back over the prune. Every dish
    // the reset had just removed kept a checked card with no event_items
    // row behind it, and unchecking one re-inserted it as an add-on with
    // no placement (see toggleDishPlacement's own full-removal comment) —
    // eight such rows then printed under "Extras" on the client's menu.
    //
    // Only a server-confirmed row (one with an `id`) is ever seeded: a
    // dish toggled on is in dishItems optimistically BEFORE its insert
    // lands, and seeding its placement in that window failed the
    // event_item_placements -> event_items FK (a 409 on every single
    // either-or pick, visible in the console) while leaving the optimistic
    // placement row behind locally. The row's real insert re-fires this
    // effect a moment later, by which point the click's own placement
    // write has normally covered it.
    var liveItems = dishItemsRef.current || [];
    var livePlacements = placementsRef.current || [];
    var confirmedNames = liveItems.filter(function(x){ return x && x.id; }).map(function(x){ return x.dish_name; });
    var seedNames = unplacedDishNames(confirmedNames, livePlacements);
    if (seedNames.length === 0) return;
    menuItemOps.seedPlacementsForDishes(
      itemsOpsConfig, livePlacements, seedNames, catalogueIdsByPkgDishName,
      function(next){ placementsRef.current = next; setPlacements(next); },
      function(){ return placementsRef.current || []; }
    ).catch(function(e){ console.error('[EventMenuBuilder] placement self-heal failed:', e); });
  // eslint-disable-next-line
  }, [loading, placements, catalogueIdsByPkgDishName, dishItems]);

  var effectiveSectionIdByDish = useMemo(function(){
    var byId = {};
    (sections || []).forEach(function(s){ byId[s.id] = s; });
    // Placements mode (real event_item_placements rows loaded): a dish's
    // print section is simply whichever real catalogue section it's
    // actually placed under for THIS event — no tag/marker resolution
    // needed at all. Picks the FIRST placement when a dish has 2+ (this map
    // is the single-valued "where does this dish sort/file" answer;
    // dishPrintPlacements below is the one place that deliberately shows
    // ALL of a dish's placements instead of collapsing to one).
    if (placements) {
      var firstPlacementByDish = {};
      placements.forEach(function(p){
        if (!p || !p.dish_name || !p.catalogue_section_id) return;
        if (!firstPlacementByDish[p.dish_name]) firstPlacementByDish[p.dish_name] = p.catalogue_section_id;
      });
      var outP = {};
      (allDishes || []).forEach(function(d){
        var id = firstPlacementByDish[d.name];
        outP[d.name] = (id && byId[id]) ? id : null;
      });
      return outP;
    }
    // A sectionOverrides tag can point at a PACKAGE section's own id (e.g.
    // "Rice Factory" picked from the package's section pills), a package
    // SUBSECTION's own id, or a "<id>__unplaced" id — none of those ever
    // appear in `sections` directly. buildOverrideResolver (shared with
    // addCustomDish below and with MenuBuilderView/MenuEditor's own custom-
    // dish flows — see src/lib/catalogueSection.js) resolves all of those
    // the same way, through the package section's/subsection's own
    // catalogue_section_id link, so the print groups/orders exactly like
    // any other dish in that same catalogue section.
    var resolveOv = buildOverrideResolver(sections, templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : []);
    var out = {};
    // allDishes here is grouping.allDishes (useMenuItemGrouping's own shape),
    // which renames dishes_master's dish_name to .name — NOT the raw
    // getAllDishes() rows (those do use .dish_name).
    (allDishes || []).forEach(function(d){
      // Reads through normalizeOverrideIds (not the raw value) so a per-event
      // exclusion marker (MenuBuilderView.jsx's/EventMenuBuilderView.jsx's
      // deselect handler, see catalogueSection.js's excludeMarkerFor) mixed
      // into the same array doesn't get mistaken for a genuine 2+-id
      // additive array, or treated as a scalar placement tag if it's the
      // only entry: either would silently relocate the dish to this bogus,
      // unresolvable id instead of leaving its real native section (or lack
      // of one) alone. Print deliberately keeps its existing single-tie-break
      // resolution otherwise — an exclusion marker only affects the BUILDER's
      // own pill display, not which heading a still-selected dish prints
      // under; this is contamination-safety, not active subtraction.
      var tagIds = normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]);
      // A single real tag is a deliberate PLACEMENT, same as always — it wins
      // over the dish's native section, however it got there (addCustomDish/
      // addExistingDish's own sectionId, or a single retag). 2+ real tags are
      // the newer, purely ADDITIVE multi-section shape (useMenuItemGrouping.js's
      // groupedByPkgSection / newSectionsByDept above show the dish under
      // every extra pill) — it never relocates a dish's canonical sort/print
      // section away from wherever it already lives, so a dish with a real
      // native section keeps that as canonical even while also being tagged
      // elsewhere; only a dish with no native section of its own falls
      // through to its (array) tag's first id.
      if (tagIds.length <= 1) {
        if (tagIds.length === 1) { out[d.name] = resolveOv(tagIds[0]); return; } // '__extras__' and anything unresolved both correctly give null
        out[d.name] = (d.section_id && byId[d.section_id]) ? d.section_id : null;
        return;
      }
      if (d.section_id && byId[d.section_id]) { out[d.name] = d.section_id; return; }
      out[d.name] = resolveOv(tagIds[0]);
    });
    return out;
  }, [allDishes, sections, sectionOverrides, templateInfo.name, placements]);

  var dishSectionOrder = useMemo(function(){
    var byId = {};
    (sections || []).forEach(function(s){ byId[s.id] = s; });
    function orderKeyFor(sectionId) {
      var s = sectionId && byId[sectionId];
      if (!s) return null;
      var parent = s.parent_section_id && byId[s.parent_section_id];
      return parent ? (parent.sort_order || 0) * 1000 + (s.sort_order || 0) : (s.sort_order || 0) * 1000;
    }
    var out = {};
    Object.keys(effectiveSectionIdByDish).forEach(function(name){
      var key = orderKeyFor(effectiveSectionIdByDish[name]);
      out[name] = key == null ? Infinity : key;
    });
    return out;
  }, [effectiveSectionIdByDish, sections]);

  // dish_name -> its display-section name (Dish Library > Sections tab), for
  // the no-package print branch to group dishes under a visible sub-heading
  // in the same order dishSectionOrder sorts them by. 'Extras' (translated
  // at render) when effectiveSectionIdByDish resolved to no real section.
  var dishSectionName = useMemo(function(){
    var byId = {};
    (sections || []).forEach(function(s){ byId[s.id] = s; });
    var out = {};
    Object.keys(effectiveSectionIdByDish).forEach(function(name){
      var sid = effectiveSectionIdByDish[name];
      var s = sid && byId[sid];
      // Package's own section/subsection name wins over the raw catalogue
      // name when one maps to this id — a no-package event has no package
      // to map from, so packageSectionNameByCatId is simply empty there and
      // this falls straight through to the catalogue name, unchanged.
      out[name] = (sid && packageSectionNameByCatId[sid]) || (s ? s.name : 'Extras');
    });
    return out;
  }, [effectiveSectionIdByDish, sections, packageSectionNameByCatId]);

  // For the printed Function Plan specifically — NOT dept-routing or kitchen
  // tracking, which both stay single-valued per dish (see
  // effectiveSectionIdByDish's own comment above; a dish's prep quantity is
  // one card regardless of how many headings it prints under): a dish
  // tagged to a genuine 2+-section sectionOverrides array prints under EVERY
  // one of those headings, by request, instead of collapsing to one. A
  // scalar tag or no tag keeps today's single placement — this is additive
  // display only, built the same way effectiveSectionIdByDish's own
  // resolver works, just not collapsed to a single id.
  var dishPrintPlacements = useMemo(function(){
    var byId = {};
    (sections || []).forEach(function(s){ byId[s.id] = s; });
    function orderKeyFor(sectionId) {
      var s = sectionId && byId[sectionId];
      if (!s) return null;
      var parent = s.parent_section_id && byId[s.parent_section_id];
      return parent ? (parent.sort_order || 0) * 1000 + (s.sort_order || 0) : (s.sort_order || 0) * 1000;
    }
    var out = {};
    // Placements mode: every one of a dish's real, CURRENT
    // event_item_placements rows prints as its own entry (deduped by
    // catalogue id) — no tag resolution, no package-local id fallback, no
    // "unlinked package section" edge case at all, since every placement is
    // always a real catalogue_section_id by construction. A dish with zero
    // current placements (Extras) gets exactly one 'Extras' entry, same as
    // the pre-rebuild fallback below.
    if (placements) {
      var byDish = {};
      placements.forEach(function(p){
        if (!p || !p.dish_name || !p.catalogue_section_id) return;
        (byDish[p.dish_name] = byDish[p.dish_name] || []).push(p.catalogue_section_id);
      });
      (allDishes || []).forEach(function(d){
        var ids = byDish[d.name] || [];
        // `dept` on every entry — the FP print's expandPlacements (FunctionPlanPrintView.jsx)
        // re-expands a dish name to every one of its real placements once per
        // department block it's being printed in (one dish can now be "added"
        // in 2+ departments independently, e.g. placed under both a kitchen
        // section and a Beverages one). Without a dept to filter by, expanding
        // inside the WRONG department's block pulled in every placement
        // regardless of which department it actually belongs to — a dish's
        // Beverages placement printed its Kitchen-side section heading nested
        // under the Beverage block, and vice versa. Reported against a real
        // event: "Steam Rice" (kit + bev placements) printed BOTH "Refreshing
        // Station" and "Rice Factory" headings under "Beverage (Add-on)".
        if (ids.length === 0) { out[d.name] = [{ name: 'Extras', order: Infinity, dept: effectiveDeptForDish(d.name) }]; return; }
        var seen = {};
        var entries = [];
        ids.forEach(function(id){
          if (seen[id]) return;
          seen[id] = true;
          var s = byId[id];
          var ord = orderKeyFor(id);
          // catId carried through (not just the resolved name/order/dept) so
          // the FP print's diff rendering can resolve ONE specific placement
          // by id — see menuDiffByDept's own `added` entries, which now
          // carry the exact catalogue id that was actually added, not just
          // the dish name.
          entries.push({ name: packageSectionNameByCatId[id] || (s ? s.name : 'Extras'), order: ord == null ? Infinity : ord, dept: resolveDeptForOverrideTarget(id, [], sections) || 'kit', catId: id });
        });
        out[d.name] = entries;
      });
      return out;
    }
    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    // A package can have its own section with NO catalogue link at all (e.g.
    // "Assembly Menu" — purely a tag-only pill for dishes that also need to
    // show there, never backed by a real dish_catalogue_sections row).
    // resolveOv below can only ever resolve to a real catalogue id, so a tag
    // pointing at one of these silently vanished from this print's placement
    // list — a dish tagged to both its native section and an unlinked
    // package section only ever printed under the native one. Reported: a
    // dish added to "Assembly Menu" never showed there on the FP, even
    // though it showed correctly in the Menu Builder grid (whose own ad-hoc
    // "📚" pill synthesis in useMenuItemGrouping.js doesn't require a
    // catalogue link the way this print-only resolution did).
    var pkgLocalById = {};
    pkgSecs.forEach(function(sec, i){
      if (sec && sec.id) pkgLocalById[sec.id] = { name: sec.name, order: i * 1000 };
      (sec.subsections || []).forEach(function(sub, j){
        if (sub && sub.id) pkgLocalById[sub.id] = { name: sub.name, order: i * 1000 + j + 1 };
      });
    });
    var resolveOv = buildOverrideResolver(sections, pkgSecs);
    (allDishes || []).forEach(function(d){
      // normalizeOverrideIds, not the raw value — see effectiveSectionIdByDish's
      // own comment above for why an exclusion marker mixed into this array
      // must never be mistaken for a genuine additive placement id.
      var ids = normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]);
      if (ids.length > 1) {
        var seen2 = {};
        var multiPlacements = [];
        ids.forEach(function(id){
          var resolved = resolveOv(id);
          if (resolved && byId[resolved] && !seen2[resolved]) {
            seen2[resolved] = true;
            var ord = orderKeyFor(resolved);
            multiPlacements.push({ name: byId[resolved].name, order: ord == null ? Infinity : ord });
            return;
          }
          var local = !resolved && pkgLocalById[id];
          if (local && !seen2[id]) {
            seen2[id] = true;
            multiPlacements.push({ name: local.name, order: local.order });
          }
        });
        if (multiPlacements.length > 1) { out[d.name] = multiPlacements; return; }
      }
      var sid = effectiveSectionIdByDish[d.name];
      var s = sid && byId[sid];
      var ord2 = sid ? orderKeyFor(sid) : null;
      out[d.name] = [{ name: s ? s.name : 'Extras', order: ord2 == null ? Infinity : ord2 }];
    });
    return out;
  // eslint-disable-next-line
  }, [allDishes, sections, sectionOverrides, templateInfo.name, effectiveSectionIdByDish, placements, packageSectionNameByCatId, salesMeta, dishNameToPkgDept, sectionSalesDeptMap, sectionOverrideDept]);

  // Dishes in a no_auto_select section (Soup Station: pick any 2-3 of 8-10),
  // OR individually flagged no_auto_select on dishes_master itself (a 2-way
  // choice sitting inside an otherwise normal auto-select section), are never
  // part of the package's EFFECTIVE default even though they're listed in
  // templateInfo.dishes — so menuDiffByDept below must not count an unpicked
  // one as a "removed" dish. Mirrors filterAutoSeedable's own logic
  // (menuItemOps.js) but computed locally since this needs to be a
  // synchronous useMemo, not an async DB round-trip, and `sections` is
  // already loaded here for other reasons.
  var noAutoSelectDishNames = useMemo(function(){
    var overrides = (templateInfo.name && MENU_PACKAGE_NO_AUTO_OVERRIDES[templateInfo.name]) || {};
    return buildNoAutoSelectDishNames(sections, getAllDishes({ includeInactive: true }), overrides);
  }, [sections, dishLibBump, templateInfo.name, pkgVer]);

  // A whole catalogue section added ad hoc for this event (via "Add section
  // from library", including a brand-new section created on the spot) isn't
  // a "Swap" against the package — there's no prior baseline for a section
  // that didn't exist in the package at all. Grouped under its own heading
  // in the FP instead, so "we added a whole new section" reads as what it
  // is, not as a pile of stray additions mixed into the flat diff list.
  //
  // This has to be checked against CATALOGUE section ids, not package
  // section ids — a dish tag (sectionOverrides value) is always a
  // dish_catalogue_sections id (see the `!sec` guard below, which already
  // requires that), while a package section's own `id` is a package-local
  // id (`sec_…`/`sub_…`, genSecId()/genSubId() in MenuPackagesView.jsx) that
  // can never equal a catalogue id. Comparing a catalogue tag against a set
  // of package-local ids meant this NEVER matched, so every catalogue-
  // tagged, non-baseline dish printed as "New" even when its section was
  // genuinely linked to the current package.
  //
  // The membership test has to match the SAME check the builder itself uses
  // to decide a tagged dish already belongs to an existing package group
  // rather than becoming its own separate ad-hoc 📚 pill — the override
  // pass in useMenuItemGrouping.js (~line 748-766): a tag counts as "in the
  // package" only when it equals a linked section's own catalogue id OR one
  // of that section's catalogue CHILDREN (resolveOwnDishes pooling a linked
  // section's subsections, ~line 581-594). Two tempting widenings were
  // tried and DISPROVEN against that real check and live production
  // package data (do not reintroduce either without re-verifying against
  // useMenuItemGrouping.js:748-766 first):
  //   - ancestors of a seed (e.g. counting the catalogue PARENT of a linked
  //     child as "in the package") — the override pass has no such
  //     fallback, so the builder itself still shows a dish tagged to the
  //     bare parent as its own separate ad-hoc pill.
  //   - the seed's whole TOP-LEVEL ancestor subtree, i.e. treating sibling
  //     sections as merged because pillTree visually clusters every
  //     section sharing a top ancestor into one DISPLAY pill
  //     (MenuBuilderView.jsx ~line 913-930) — that clustering is cosmetic;
  //     each sibling still renders as its OWN child pill inside it, with
  //     its own 📚 icon and "remove ad-hoc section" control. Against real
  //     package data this widening suppressed genuine "(New X)" labels —
  //     e.g. adding "Sushi Counter" to a Double Magnum Veg 2027 event,
  //     whose package links "Pre Dining Live"'s Dimsum/Galouti children
  //     but not Sushi Counter, a sibling under the same broad umbrella.
  // So the correct seed set is exactly: each package section's/
  // subsection's own live catalogue_section_id link, plus (for an unlinked
  // TOP-LEVEL section only, mirroring the builder's own id-first/name-
  // second resolveTop order) an exact name match — then every catalogue
  // DESCENDANT of each seed. Nothing more.
  var pkgCatalogueSectionIds = useMemo(function(){
    var out = new Set();
    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    if (pkgSecs.length === 0) return out;
    var byId = {}, byName = {}, childrenOf = {};
    (sections || []).forEach(function(s){
      byId[s.id] = s;
      var n = (s.name || '').toLowerCase().trim();
      if (n && !byName[n]) byName[n] = s; // first wins, same tie-break as catalogueTree
      if (s.parent_section_id) (childrenOf[s.parent_section_id] = childrenOf[s.parent_section_id] || []).push(s.id);
    });
    // Name fallback applies ONLY to a top-level package section's own link,
    // matching catalogueTree.resolveTop's id-first/name-second order
    // exactly (useMenuItemGrouping.js:302-304) — resolveTop is only ever
    // called with a TOP-LEVEL section's own catSectionId/name (pillTree,
    // MenuBuilderView.jsx:916), never a subsection's, so a subsection gets
    // no name fallback here either: it needs a real, live catalogue link or
    // it isn't a seed (an unlinked, hand-built subsection just isn't part
    // of the catalogue tree at all, on screen or here).
    function seedFor(id, name) {
      if (id && byId[id]) return id;
      var m = byName[(name || '').toLowerCase().trim()];
      return m ? m.id : null;
    }
    var seeds = [];
    pkgSecs.forEach(function(sec){
      var s = seedFor(sec.catalogue_section_id, sec.name);
      if (s) seeds.push(s);
      (sec.subsections || []).forEach(function(sub){
        if (sub.catalogue_section_id && byId[sub.catalogue_section_id]) seeds.push(sub.catalogue_section_id);
      });
    });
    // Descendants of each seed, any depth — BFS over childrenOf, not a
    // single pass, since `sections` is sort_order, not tree order (a
    // grandchild can precede its parent). `out.has(id)` doubles as the
    // BFS's cycle guard (no DB constraint stops parent_section_id from
    // cycling).
    var queue = seeds.slice();
    while (queue.length > 0) {
      var id = queue.shift();
      if (out.has(id)) continue;
      out.add(id);
      (childrenOf[id] || []).forEach(function(c){ queue.push(c); });
    }
    return out;
  }, [templateInfo.name, sections, pkgVer]);

  // The package's genuine baseline dish LIST — prefers templateInfo.dishes
  // (MENU_PACKAGES[name], the flat `dishes[]` column), falling back to
  // flattening the sections overlay (MENU_PACKAGE_SECTIONS[name]) when that
  // flat column is empty. flattenSectionsToDishes is supposed to keep the
  // two in sync on every package save, but a package managed purely through
  // the Sections editor before that sync existed, or one whose flat column
  // simply never got backfilled, can have a genuinely non-empty sections
  // overlay while the flat column alone reads empty. Caught by a Fable
  // audit ("false 'matches exactly' when the package has an empty dishes
  // list"): menuDiffByDept used to gate its entire diff on
  // templateInfo.dishes.length alone, so such a package always reported
  // "Menu matches the package exactly" on the FP print regardless of what
  // was actually selected — the diff never even ran, so nothing could ever
  // show as added/removed/swapped. pkgVer forces a re-check after a package
  // refresh (MENU_PACKAGE_SECTIONS is a mutated-in-place module object, same
  // reasoning as pkgCatalogueSectionIds above).
  var pkgBaselineDishList = useMemo(function(){
    if (templateInfo.dishes && templateInfo.dishes.length > 0) return templateInfo.dishes;
    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    return flattenSectionsToDishes(pkgSecs);
  // eslint-disable-next-line
  }, [templateInfo.dishes, templateInfo.name, pkgVer]);

  // The package's genuine baseline dish set — same filtering menuDiffByDept's
  // own pkgSet below uses, hoisted so newSectionsByDept can share it: a
  // baseline dish the chef relocated into an ad hoc new section (via "Move
  // to") was still being counted as a "+" addition under that new section,
  // when it was never actually added to the menu, just redisplayed under a
  // different heading.
  var pkgBaselineDishNames = useMemo(function(){
    if (!pkgBaselineDishList || pkgBaselineDishList.length === 0) return new Set();
    return new Set(pkgBaselineDishList.filter(function(d){ return !noAutoSelectDishNames.has(d); }));
  }, [pkgBaselineDishList, noAutoSelectDishNames]);

  // "Add section from library" tags EVERY dish in that catalogue section into
  // sectionOverrides up front (so whichever ones get toggled on land in the
  // right pill) — tagged is not the same as selected. Without the selSet
  // check below, the FP listed the section's full dish list even when only
  // one of them was ever actually toggled on.
  var selectedDishNames = useMemo(function(){
    return new Set(dishItems.map(function(x){ return x.dish_name; }));
  }, [dishItems]);

  var newSectionsByDept = useMemo(function(){
    var out = {}; // deptId -> { sectionId: { name, dishes: [] } }
    // A catalogue section already in genuine use on this exact sheet — some
    // OTHER currently-selected dish's own PRIMARY section (allDishesByName's
    // d.section_id, not a tag) is this same id — isn't "new" either, even
    // when it's not part of the package: a dish only reaches this id via an
    // explicit tag (its OWN section_id points elsewhere, e.g. Continental
    // Snacks), so without this it printed its own separate "(New X)" block
    // right next to the SAME section's dishes already printing correctly
    // under a plain heading via the normal dishPrintPlacements path — two
    // headings, same section, on the same page. Reported: "Papdi Avocado
    // Canapes" tagged to "Guest Welcoming Starter" (a section several other
    // selected dishes are natively catalogued under) printed as "(New Guest
    // Welcoming Starter)" instead of just adding a bullet to the section
    // already on the sheet. Deliberately exact-id equality only, no
    // ancestor/descendant widening — see pkgCatalogueSectionIds's own
    // comment just above for why a wider match was tried and disproven for
    // this exact kind of check before.
    var nativeCatalogueIdsInUse = new Set();
    selectedDishNames.forEach(function(name){
      var d = allDishesByName[name];
      if (d && d.section_id) nativeCatalogueIdsInUse.add(d.section_id);
    });
    Object.keys(sectionOverrides || {}).forEach(function(dishName){
      if (!selectedDishNames.has(dishName)) return; // tagged, never actually added
      var targetIds = normalizeOverrideIds(sectionOverrides[dishName]);
      // A dish tagged to 2+ sections at once prints under EVERY one of them
      // via the regular diff flow instead — see dishPrintPlacements/
      // expandPlacements in FunctionPlanPrintView.jsx. This ad hoc "(New
      // Section)" block below exists for the single-target case (one whole
      // new section genuinely added for this event); running a multi-tagged
      // dish through it too used to silently exclude it from EVERY other
      // placement the moment any ONE target created a new-section entry
      // (newSectionDishNames below drops a dish from the normal addedByDept
      // pass globally, not per-section) — reported: a dish tagged to both an
      // ad hoc section (Chaat Station) and a real package-linked one
      // (Amritsari Cuisine, under "Indian Main Course") printed ONLY under
      // "(New Chaat Station)", Amritsari never shown at all.
      if (targetIds.length > 1) return;
      // A package-baseline dish (still part of the package, unchanged) used to
      // be excluded here entirely ("relocated, not added") — but a tag is now
      // purely ADDITIVE (see useMenuItemGrouping.js's groupedByPkgSection):
      // it never relocates a baseline dish away from the package, it only
      // ALSO shows it under an extra ad hoc pill, e.g. a Rice Factory dish
      // also tagged to a new "Driver Food" section for this event. Such a
      // dish must still print under that extra pill too, even though it's
      // never counted toward addedByDept/menuDiffByDept's "+" additions
      // above (it's not a new dish — multi-value overrides never reach that
      // delta logic at all, only this ad hoc-section block).
      targetIds.forEach(function(targetId){
        var sec = (sections || []).find(function(s){ return s.id === targetId; });
        if (!sec) return; // not a real catalogue section id (e.g. '__extras__')
        if (pkgCatalogueSectionIds.has(targetId)) return; // part of the package (a linked section or its catalogue subtree) — not ad hoc
        if (nativeCatalogueIdsInUse.has(targetId)) return; // already on this sheet natively via another dish's own primary section — not ad hoc either
        // Same precedence chain itemsByDept/menuDiffByDept's own `added` use
        // (effectiveDeptForDish), not just the section's own catalogue dept —
        // otherwise a new-section dish could print under a different dept
        // here than the Items tab/kitchen mirror actually place it in.
        var dept = effectiveDeptForDish(dishName);
        if (!out[dept]) out[dept] = {};
        if (!out[dept][targetId]) out[dept][targetId] = { id: targetId, name: sec.name, dishes: [] };
        if (out[dept][targetId].dishes.indexOf(dishName) === -1) out[dept][targetId].dishes.push(dishName);
      });
    });
    return out;
  // eslint-disable-next-line
  }, [sectionOverrides, sections, pkgCatalogueSectionIds, selectedDishNames, pkgBaselineDishNames,
      allDishesByName, sectionSalesDeptMap, dishNameToPkgDept, sectionOverrideDept, salesMeta]);

  // ── Package vs. actual-selection diff, per dept, for the printable FP ──
  // Replaces a full dish-by-dish listing with just the package name plus
  // whatever changed against it: a dept with only additions is an "Add-on"
  // (green), only removals is a "Deduction" (red), and both together is a
  // "Swap" (blue) — kitchen/service only need to see what differs from the
  // base package, not re-read the whole menu every time. A picked Soup
  // Station dish shows as an "Add-on" (it's a deliberate pick out of many
  // options), never as part of a silent baseline; an unpicked one is just
  // absent, not a "Deduction" — see noAutoSelectDishNames above.
  // `sectionOverrideDept` is in this memo's own deps for the same reason as
  // itemsByDept above: the `added` bucket below resolves through
  // effectiveDeptForDish, which reads it — the `removed` bucket doesn't
  // (a never-selected dish was never re-tagged via an event-specific
  // override to begin with), but the memo as a whole still depends on it.
  var menuDiffByDept = useMemo(function(){
    if (!templateInfo.name || pkgBaselineDishList.length === 0) return {};
    var pkgSecsAll = MENU_PACKAGE_SECTIONS[templateInfo.name] || [];

    // ── Placements mode: one unified per-catalogue-id comparison, replacing
    // the OLD dishNativeSections/excludedByDept/nativeIdFor/
    // newSectionsByDept/pkgCatalogueSectionIds machinery below entirely —
    // every one of those existed only to approximate "which section is this
    // dish really in" from a package definition plus a JSON blob of tags and
    // markers. Real placement rows make the comparison direct: for every
    // real catalogue id, which dishes does the PACKAGE say belong there by
    // default (pkgCatalogueInfoByCatId), and which dishes are ACTUALLY
    // placed there right now (placements). A dish removed from just one of
    // its 2+ real placements (the "Assorted Soft Drinks" case the OLD
    // comment below documents at length) falls out of this naturally: it's
    // simply missing from THAT one id's current set while still present at
    // its other id(s) — no separate exclusion-marker concept needed at all.
    // Likewise a whole new section (baseline empty, current non-empty) is
    // just an ordinary addition under this same per-id diff — no separate
    // "(New X)" label, no separate newSectionsByDept pass; every id is
    // compared the exact same way, decision-driven by this session's own
    // plan (print headings always prefer the package's own name; a dish
    // removed from 2+ placements prints one line per section it used to be
    // in) rather than two historically-separate code paths that could drift.
    if (placements) {
      // Moved to src/lib/menuSectionDiff.js (computeSectionDiffEntries +
      // groupSectionDiffByDept) so Menu Packages' Reports & Analysis batch
      // report can call the exact same diff, not a second copy of it. See
      // that file's own comments for the per-catalogue-id comparison and
      // the two different removed-name fallbacks this reproduces exactly.
      var diffEntries = computeSectionDiffEntries({
        placements: placements,
        pkgCatalogueInfoByCatId: pkgCatalogueInfoByCatId,
        noAutoSelectDishNames: noAutoSelectDishNames,
        catalogueSections: sections,
        resolveDept: function(catId){ return resolveDeptForOverrideTarget(catId, [], sections); },
      });
      return groupSectionDiffByDept(diffEntries, SALES_DEPTS);
    }

    var pkgSet = pkgBaselineDishNames;
    var selSet = selectedDishNames;
    // A dish native to 2+ of the package's OWN sections (e.g. "Assorted Soft
    // Drinks" listed in both "Assembly Menu" and "Phera Menu") can be
    // deselected from just ONE of those placements while staying selected
    // overall via the other — see MenuBuilderView.jsx's ItemsTab smartToggle/
    // removeDishFromThisSection, the per-pill deselect that's only reachable
    // once a dish has 2+ visible placements, which records a per-event
    // exclusion marker for that ONE section instead of removing the dish.
    // removedByDept below only ever catches a dish that's gone from the
    // WHOLE menu (!selSet.has(name)) — a per-placement exclusion like this
    // produced no diff line at all, even though the dish genuinely dropped
    // off that section's own printed list. Reported: deselecting "Assorted
    // Soft Drinks" from "Assembly Menu" (still selected via "Phera Menu")
    // left the FP print showing no change whatsoever.
    // The exclusion marker isn't always keyed to the package section's own
    // id: when that section's linked catalogue section (sec.catalogue_
    // section_id) itself has catalogue subsections, useMenuItemGrouping.js's
    // resolveOwnDishes pools this section's OWN direct catalogue dishes into
    // a NESTED subGroup keyed by the catalogue id itself (not sec.id) — and
    // only a dish actually found there (d.section_id === catalogueSectionId)
    // takes that path; a dish merely NAMED in sec.dishes with no matching
    // catalogue row falls through to a `sec.id + '__unplaced'` bucket that
    // MenuBuilderView.jsx's own stripUnplacedSuffix normalizes back to plain
    // sec.id before ever writing/reading a marker. Mirrors that exact
    // resolution here instead of assuming sec.id always — caught by
    // adversarial review: assuming sec.id unconditionally would silently
    // never match the real marker for a section shaped like "Beverages"
    // (has real catalogue subsections), reproducing this same bug for that
    // shape of section.
    function nativeIdFor(dishName, secLike) {
      var catId = secLike.catalogue_section_id;
      var catSubs = catId ? (catSubsByParent[catId] || []) : [];
      if (catSubs.length > 0) {
        var d = allDishesByName[dishName];
        if (d && d.section_id === catId) return catId;
      }
      return secLike.id;
    }
    var dishNativeSections = {}; // dish name -> every package section (own name/dept) it's natively listed in
    pkgSecsAll.forEach(function(sec){
      var dept = sec.sales_dept || 'kit';
      (sec.dishes || []).forEach(function(n){ if (n) (dishNativeSections[n] = dishNativeSections[n] || []).push({ id: nativeIdFor(n, sec), name: sec.name, dept: dept }); });
      (sec.subsections || []).forEach(function(sub){
        var subDept = sub.sales_dept || dept;
        (sub.dishes || []).forEach(function(n){ if (n) (dishNativeSections[n] = dishNativeSections[n] || []).push({ id: nativeIdFor(n, sub), name: sub.name, dept: subDept }); });
      });
    });
    var excludedByDept = {};
    Object.keys(dishNativeSections).forEach(function(name){
      var placements = dishNativeSections[name];
      // A dish with only one native placement can never carry this kind of
      // per-section exclusion marker in the first place (smartToggle only
      // ever takes that path once a dish has 2+ visible placements) — any
      // exclusion marker on a single-placement dish is from an unrelated
      // non-native pill (a catalogue-pooled placement it isn't a package
      // default of), already handled correctly by the plain removed/added
      // flow above.
      if (placements.length < 2) return;
      if (!selSet.has(name)) return; // fully gone — already a plain removal above, not a partial exclusion
      placements.forEach(function(p){
        if (normalizeExcludedIds(sectionOverrides && sectionOverrides[name]).indexOf(p.id) === -1) return;
        (excludedByDept[p.dept] = excludedByDept[p.dept] || []).push({ name: name, sectionName: p.name });
      });
    });
    // Already reported via newSectionsByDept below — don't also list these as
    // a plain "+" addition in the regular diff.
    var newSectionDishNames = new Set();
    Object.keys(newSectionsByDept).forEach(function(dept){
      Object.keys(newSectionsByDept[dept]).forEach(function(sid){
        newSectionsByDept[dept][sid].dishes.forEach(function(n){ newSectionDishNames.add(n); });
      });
    });
    var addedByDept = {}, removedByDept = {};
    dishItems.forEach(function(x){
      if (newSectionDishNames.has(x.dish_name)) return;
      if (!pkgSet.has(x.dish_name)) {
        var dept = effectiveDeptForDish(x.dish_name);
        (addedByDept[dept] = addedByDept[dept] || []).push(x.dish_name);
      }
    });
    pkgBaselineDishList.forEach(function(name){
      if (noAutoSelectDishNames.has(name)) return; // never part of the baseline to begin with
      if (!selSet.has(name)) {
        var dept = pinnedDeptForDish(name) || dishNameToPkgDept[name] || DEFAULT_DEPT;
        (removedByDept[dept] = removedByDept[dept] || []).push(name);
      }
    });
    var out = {};
    SALES_DEPTS.forEach(function(d){
      var added = addedByDept[d.id] || [];
      var removed = removedByDept[d.id] || [];
      var newSections = newSectionsByDept[d.id] ? Object.values(newSectionsByDept[d.id]) : [];
      // A package-default section whose ENTIRE baseline is gone (whether via
      // "remove whole section" or one-by-one toggles that happen to zero it
      // out) reads as one "section removed" line in the FP instead of a pile
      // of individual "− dish" bullets — the mirror-image of newSections
      // above, which already gets this one-line treatment for an added section.
      var removedSet = {};
      removed.forEach(function(n){ removedSet[n] = true; });
      var removedSections = [];
      var coveredByRemovedSection = {};
      pkgSecsAll.forEach(function(sec){
        if ((sec.sales_dept || 'kit') !== d.id) return;
        // A dish literally listed under this section can still resolve to a
        // DIFFERENT dept once pinnedDeptForDish/dishNameToPkgDept are applied
        // (the same resolution removedByDept itself was bucketed by, just
        // above) — e.g. a tea/coffee/ice-cream dish pinned to Beverages
        // regardless of which section's static list names it. Such a dish
        // could never appear in THIS dept's removedSet even when it really
        // is gone, so it must not be required for the section to count as
        // fully removed.
        // sec.dishes alone is only this section's OWN direct dishes — a
        // section with subsections (e.g. "Main Course" > "Hyderabadi
        // Cuisine") can have few or none of its own, with the real dish
        // list living in sec.subsections[].dishes. Reading only sec.dishes
        // here either (a) never collapses such a section at all, even once
        // every one of its subsection dishes is gone, or worse (b) falsely
        // reports the WHOLE section removed once just its few direct
        // dishes are gone, while a subsection's dishes are still being
        // served. Pooling both before filtering fixes both directions.
        // De-duplicated: a dish can end up listed in both a section's own
        // list and a subsection's (or two subsections') — addDishToSubsection/
        // resyncSubsection in MenuPackagesView.jsx only check for an existing
        // name within the ONE list they're adding to, not the parent or
        // sibling subsections. Pooling without deduping would inflate the
        // displayed dish count and, for a section whose only real dish is
        // double-listed this way, could let a single dish removal slip past
        // the "more than one dish" collapse threshold just below.
        var allSectionDishNames = (sec.dishes || []).concat(
          (sec.subsections || []).reduce(function(acc, sub){ return acc.concat(sub.dishes || []); }, [])
        ).filter(function(n, i, arr){ return arr.indexOf(n) === i; });
        var names = allSectionDishNames.filter(function(n){
          if (noAutoSelectDishNames.has(n)) return false;
          var dept = pinnedDeptForDish(n) || dishNameToPkgDept[n] || DEFAULT_DEPT;
          return dept === d.id;
        });
        // A one-dish section collapsing to zero is just that one dish being
        // removed, not a section being eliminated — "Removed section: X (1
        // dish)" reads as a bigger, more structural change than actually
        // happened. The one-line "section removed" summary only earns its
        // keep when it's actually standing in for more than one "− dish"
        // bullet it would otherwise take the place of.
        if (names.length <= 1) return;
        if (!names.every(function(n){ return removedSet[n]; })) return;
        removedSections.push({ id: sec.id, name: sec.name, dishes: names });
        names.forEach(function(n){ coveredByRemovedSection[n] = true; });
      });
      var excluded = excludedByDept[d.id] || [];
      if (removedSections.length > 0) removed = removed.filter(function(n){ return !coveredByRemovedSection[n]; });
      if (added.length === 0 && removed.length === 0 && newSections.length === 0 && removedSections.length === 0 && excluded.length === 0) return;
      // null when a dept has ONLY a new/removed section and nothing else
      // differs — there's no +/- diff list to label in that case, just the
      // section block(s). A newSections entry counts as an addition for
      // "swap" purposes (removed dishes AND a new-section addition is a
      // swap, not a bare "deduction" that silently drops the fact that
      // something was also added) — but NOT for "addon" on its own: with
      // nothing in `added`, there's no +/- list to put an "(Add-on)" header
      // over, only the "(New X)" block(s) below it. An excluded-placement
      // entry (dish dropped from one of its own 2+ native sections, still
      // selected overall via another) reads the same as a `removed` dish for
      // "what kind of change is this" purposes — it IS a loss from this
      // dept's printed menu, just a partial one.
      var kind = ((removed.length > 0 || excluded.length > 0) && (added.length > 0 || newSections.length > 0)) ? 'swap'
        : (added.length > 0 ? 'addon' : ((removed.length > 0 || excluded.length > 0) ? 'deduction' : null));
      out[d.id] = { added: added, removed: removed, kind: kind, newSections: newSections, removedSections: removedSections, excluded: excluded };
    });
    return out;
  // eslint-disable-next-line
  }, [dishItems, templateInfo.name, pkgBaselineDishList, dishNameToPkgDept, allDishesByName, sectionSalesDeptMap, salesMeta, sectionOverrideDept, noAutoSelectDishNames, pkgBaselineDishNames, newSectionsByDept, sectionOverrides, catSubsByParent, placements, pkgCatalogueInfoByCatId, sections]);

  // ── Toggle dish: insert or delete in event_items, mirror kitchen dept to events.menu ──
  async function toggleDish(dishName) {
    if (blockIfMenuLocked()) return;
    try {
      var result = await menuItemOps.toggleDishItem(itemsOpsConfig, dishItems, dishName, !!templateSet[dishName], setDishItems);
      logFpHistory((result.action === 'added' ? T2('Added dish') : T2('Removed dish')) + ': ' + dishName);
      if (isKitchenTrackedDish(dishName)) await mirrorKitchenMenu(result.nextItems);
      if (result.action === 'removed') { clearKitchenTrackingForRemovedDishes([dishName]); await clearOutsourcedForRemovedDishes([dishName]); }
    } catch (e) {
      console.error('[EventMenuBuilder] toggle failed:', e);
      await loadItems().then(setDishItems);
      alert(T2('Failed to update dish:') + ' ' + (e.message || e));
    }
  }

  // The menu-placement rebuild's own per-card toggle — catalogueSectionId is
  // always a real dish_catalogue_sections id (every pill groupedByPlacements
  // builds is keyed by one), so there is no tag/marker resolution needed at
  // all: toggleDishPlacement itself decides add / scoped-remove / full-remove
  // from the dish's own current placement count.
  async function onTogglePlacement(dishName, catalogueSectionId) {
    if (blockIfMenuLocked()) return;
    try {
      var result = await menuItemOps.toggleDishPlacement(
        itemsOpsConfig, dishItemsRef.current, placementsRef.current || [], dishName, catalogueSectionId, !!templateSet[dishName],
        function(next){ dishItemsRef.current = next; setDishItems(next); },
        function(next){ placementsRef.current = next; setPlacements(next); }
      );
      logFpHistory((result.action === 'added-placement' ? T2('Added dish') : (result.action === 'removed' ? T2('Removed dish') : T2('Updated dish'))) + ': ' + dishName);
      // Deferred, not an inline isKitchenTrackedDish(dishName) check here —
      // same reasoning as addCustomDish/addExistingDish's own pendingKitchenMirror
      // use below: placementDeptsByDish is a useMemo over `placements` state,
      // which only reflects THIS call's own just-written placement once the
      // NEXT render has happened. Checking it synchronously, in the same tick
      // as the write that's supposed to change its answer, read the PRE-write
      // dept set — a dish gaining its first bev/frt placement (so it should
      // now drop OUT of Kitchen per isKitchenTrackedDept) stayed wrongly
      // included in events.menu until some unrelated resync happened to run
      // later. Caught by adversarial review.
      setPendingKitchenMirror({ name: dishName });
      if (result.action === 'removed') { clearKitchenTrackingForRemovedDishes([dishName]); await clearOutsourcedForRemovedDishes([dishName]); }
    } catch (e) {
      console.error('[EventMenuBuilder] placement toggle failed:', e);
      await loadItems().then(function(next){ dishItemsRef.current = next; setDishItems(next); });
      await loadPlacements().then(function(next){ placementsRef.current = next; setPlacements(next); });
      alert(T2('Failed to update dish:') + ' ' + (e.message || e));
    }
  }

  // V87 — add a brand-new dish: library entry + SOP stub (shared helper),
  // select it for this event, and tag which section/subsection pill it shows
  // under (this event only — never touches the shared package).
  async function addCustomDish(name, catId, sectionId, explicitCatalogueSectionId) {
    if (blockIfMenuLocked()) return;
    // SOP / recipe section is optional, by request — createCustomDishInLibrary
    // already handles catId being blank (the dish stays genuinely uncategorized
    // and surfaces in Kitchen Hub Planning's "Unmapped" list, which is the
    // intended way to notice it needs one, not an upfront hard block).
    try {
      // An explicit catalogue pick (the Add-dish modal's own "Menu section"
      // field) always wins — it's a real dish_catalogue_sections id, no
      // resolution needed. Left blank, fall back to resolving it from the
      // per-proposal placement pill, same as before this field existed.
      var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
      var catalogueSectionId = explicitCatalogueSectionId || resolveOverrideToCatalogueSectionId(sectionId, sections, pkgSecs);
      var lib = await createCustomDishInLibrary(supabase, name, catId, catalogueSectionId);
      setDishLibBump(function(n){ return n + 1; });
      // Placements mode (placements is loaded — always true for a real,
      // non-preload boot by the time this is reachable): a resolved
      // catalogue id IS the placement to create, via the same
      // toggleDishPlacement every checkbox already uses — no separate
      // sectionOverrides tag. Left blank (no section resolved at all),
      // just select the dish with zero placements (today's Extras case).
      if (placements && catalogueSectionId) {
        // isTemplate: false, always — addCustomDish/addExistingDish exist
        // specifically for manually adding an EXTRA dish (a brand-new
        // custom one, or an existing-but-not-yet-selected one), never a
        // package template default. The function this replaced
        // (addDishItem) had no isTemplate concept at all and hardcoded
        // is_addon:true unconditionally — passing true here instead of
        // false flips that (toggleDishItem sets is_addon = !isTemplate),
        // silently marking every dish added this way as a package baseline
        // item instead of an add-on: no add-on pricing, no "ADD-ON" badge,
        // and no "+" line on the printed Function Plan. Caught by
        // adversarial review before this ever reached a real event.
        await menuItemOps.toggleDishPlacement(itemsOpsConfig, dishItems, placements, name, catalogueSectionId, false, setDishItems, setPlacements);
      } else {
        await menuItemOps.addDishItem(itemsOpsConfig, dishItems, name, setDishItems);
      }
      logFpHistory(T2('Added dish') + ': ' + name);
      setPendingKitchenMirror({ name: name }); // deferred — see the useEffect above for why this can't run synchronously here
      if (lib.masterError || lib.categoryError || lib.recipeError) {
        alert('"' + name + '" ' + T2('was added, but its library/SOP recipe entry did not fully save, so Kitchen Hub may not track it. Check it in the Dish Library.') + ' ' + (((lib.recipeError || lib.categoryError || lib.masterError) || {}).message || ''));
      }
    } catch (e) {
      // addDishItem only calls its onOptimistic setter AFTER a successful
      // insert (see menuItemOps.js), so dishItems/setDishItems was never
      // touched here — nothing to revert, the dish simply never appears added.
      console.error('[EventMenuBuilder] addCustomDish failed:', e);
      alert(T2('Failed to add dish:') + ' ' + (e.message || e));
    }
  }

  // Same as addCustomDish, minus the library-creation step — for a dish the
  // chef picked from the existing library search instead of typing a new one.
  async function addExistingDish(name, sectionId) {
    if (blockIfMenuLocked()) return;
    try {
      var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
      var catalogueSectionId = sectionId ? resolveOverrideToCatalogueSectionId(sectionId, sections, pkgSecs) : null;
      if (placements && catalogueSectionId) {
        // isTemplate: false, always — addCustomDish/addExistingDish exist
        // specifically for manually adding an EXTRA dish (a brand-new
        // custom one, or an existing-but-not-yet-selected one), never a
        // package template default. The function this replaced
        // (addDishItem) had no isTemplate concept at all and hardcoded
        // is_addon:true unconditionally — passing true here instead of
        // false flips that (toggleDishItem sets is_addon = !isTemplate),
        // silently marking every dish added this way as a package baseline
        // item instead of an add-on: no add-on pricing, no "ADD-ON" badge,
        // and no "+" line on the printed Function Plan. Caught by
        // adversarial review before this ever reached a real event.
        await menuItemOps.toggleDishPlacement(itemsOpsConfig, dishItems, placements, name, catalogueSectionId, false, setDishItems, setPlacements);
      } else {
        await menuItemOps.addDishItem(itemsOpsConfig, dishItems, name, setDishItems);
      }
      logFpHistory(T2('Added dish') + ': ' + name);
      setPendingKitchenMirror({ name: name }); // deferred — effectiveDeptsForDish inside isKitchenTrackedDish must see the placement just saved above, not a stale pre-placement dept set
    } catch (e) {
      console.error('[EventMenuBuilder] addExistingDish failed:', e);
      alert(T2('Failed to add dish:') + ' ' + (e.message || e));
    }
  }

  // Remove every dish actually selected in a PACKAGE-DEFAULT section: a real
  // bulk delete of event_items rows, since these are the package's own
  // pre-selected dishes,
  // not just a tag to clear. Logged to the FP's history as one line so the
  // Function Plan shows the whole section was dropped, instead of leaving the
  // reader to infer it from a pile of individual "− dish" diff lines.
  async function removeWholeSection(grp) {
    if (blockIfMenuLocked()) return;
    // Placements mode: grp.id/grp.subGroups[].id are always real catalogue
    // section ids (groupedByPlacements never synthesizes a package-local or
    // '__unplaced' id) — removeSectionPlacements itself only ever touches
    // REAL placement rows at those ids, so there's no need to pre-filter
    // grp.dishes (which also includes dishes merely browsable, not placed,
    // there) the way the pre-rebuild path below has to.
    if (placements) {
      var allIds = [grp.id].concat((grp.subGroups || []).map(function(sg){ return sg.id; }));
      var idSet = {};
      allIds.forEach(function(id){ idSet[id] = true; });
      var affectedNames = {};
      placements.forEach(function(p){ if (idSet[p.catalogue_section_id]) affectedNames[p.dish_name] = true; });
      var affectedCount = Object.keys(affectedNames).length;
      if (affectedCount === 0) return;
      var confirmMsg2 = T2('Remove the whole') + ' "' + grp.name + '" ' + T2('section') + ' (' + affectedCount + ' ' + T2('dishes') + ')'
        + ' ' + T2('from this menu? A dish also placed in another section will be kept.');
      setPendingConfirm({ title: T2('Remove this section?'), confirmLabel: T2('Remove'), confirmIcon: 'trash', message: confirmMsg2, onConfirm: async function() {
        try {
          var beforeNames = {};
          dishItems.forEach(function(x){ beforeNames[x.dish_name] = true; });
          var result2 = await menuItemOps.removeSectionPlacements(itemsOpsConfig, dishItems, placements, allIds, setDishItems, setPlacements);
          var fullyRemovedNames = Object.keys(beforeNames).filter(function(n){ return !result2.nextItems.some(function(x){ return x.dish_name === n; }); });
          if (fullyRemovedNames.some(isKitchenTrackedDish)) await mirrorKitchenMenu(result2.nextItems);
          if (fullyRemovedNames.length > 0) { clearKitchenTrackingForRemovedDishes(fullyRemovedNames); await clearOutsourcedForRemovedDishes(fullyRemovedNames); }
          logFpHistory(T2('Removed section') + ': ' + grp.name + ' (' + affectedCount + ' ' + T2('dishes') + ')');
        } catch (e) {
          console.error('[EventMenuBuilder] removeWholeSection failed:', e);
          await loadItems().then(setDishItems);
          await loadPlacements().then(setPlacements);
          alert(T2('Failed to remove section:') + ' ' + (e.message || e));
        }
      } });
      return;
    }
    var selectedInGrp = (grp.dishes || []).filter(function(d){ return selectedSet[d.name]; }).map(function(d){ return d.name; });
    // A catalogue-linked package section pools in every alternative from its
    // shared catalogue section, including a dish whose own department
    // (effectiveDeptForDish — the same resolution the rest of this file
    // treats as that dish's one true home) is somewhere else entirely, e.g.
    // a generic "Mineral Water" that's really Beverages' own dish but also
    // browsable under a Kitchen section linked to the same catalogue entry.
    // Only delete dishes this section's own dept actually owns — a shared
    // dish just stays selected (and still shows) wherever it really lives.
    var names = selectedInGrp.filter(function(n){ return effectiveDeptForDish(n) === activeDept; });
    var keptElsewhere = selectedInGrp.length - names.length;
    if (names.length === 0) return;
    var confirmMsg = T2('Remove the whole') + ' "' + grp.name + '" ' + T2('section') + ' (' + names.length + ' ' + T2('dishes') + ')'
      + (keptElsewhere > 0 ? ' — ' + keptElsewhere + ' ' + T2('also used in another department will be kept') : '')
      + ' ' + T2('from this menu?');
    setPendingConfirm({ title: T2('Remove this section?'), confirmLabel: T2('Remove'), confirmIcon: 'trash', message: confirmMsg, onConfirm: async function() {
      try {
        var result = await menuItemOps.removeSectionItems(itemsOpsConfig, dishItems, names, setDishItems);
        if (names.some(isKitchenTrackedDish)) await mirrorKitchenMenu(result.nextItems);
        clearKitchenTrackingForRemovedDishes(names);
        await clearOutsourcedForRemovedDishes(names);
        logFpHistory(T2('Removed section') + ': ' + grp.name + ' (' + names.length + ' ' + T2('dishes') + ')');
      } catch (e) {
        console.error('[EventMenuBuilder] removeWholeSection failed:', e);
        await loadItems().then(setDishItems);
        alert(T2('Failed to remove section:') + ' ' + (e.message || e));
      }
    } });
  }

  // RESETS the menu to exactly the package's defaults — removes anything
  // selected that isn't part of that default set (a custom add-on, or a
  // dish individually picked from a no-auto-select section/dish) and adds
  // whatever's missing. User-requested change (2026-11-25): this used to
  // only ever ADD missing package dishes, never touching an existing
  // selection; confirms first (via the shared pendingConfirm modal —
  // removeWholeSection above uses the same one) whenever anything would
  // actually be removed — purely additive runs, the common case, skip the
  // confirm entirely, same ergonomics as before.
  async function loadPackageDefaults() {
    if (blockIfMenuLocked()) return;
    if (!event || !event.id || templateInfo.dishes.length === 0 || seeding) return;
    setSeeding(true);
    try {
      var seedDishes = await menuItemOps.filterAutoSeedable(templateInfo.dishes, templateInfo.name, resolveEffectiveFunctionType(event));
      var wantSet = {}; seedDishes.forEach(function(d){ wantSet[d] = true; });
      var toRemove = dishItems.filter(function(x){ return !wantSet[x.dish_name]; }).map(function(x){ return x.dish_name; });
      if (toRemove.length > 0) {
        var preview = toRemove.slice(0, 8).join(', ') + (toRemove.length > 8 ? '…' : '');
        setPendingConfirm({
          title: T2('Reset to package defaults?'), confirmLabel: T2('Reset'), confirmIcon: 'refresh',
          message: T2('This removes') + ' ' + toRemove.length + ' ' + T2('dish(es) not in the package\'s default selection') + ': ' + preview,
          onConfirm: function(){ applyPackageDefaults(seedDishes, toRemove); }
        });
        return;
      }
      await applyPackageDefaults(seedDishes, toRemove);
    } catch (e) {
      console.error('[EventMenuBuilder] loadPackageDefaults failed:', e);
      alert(T2('Failed to load package defaults:') + ' ' + (e.message || e));
    } finally {
      setSeeding(false);
    }
  }

  async function applyPackageDefaults(seedDishes, toRemove) {
    setSeeding(true);
    try {
      // dishItemsRef.current, not the closed-over dishItems state var — this
      // function is now invoked from a modal's onConfirm, which can fire an
      // arbitrarily long time after loadPackageDefaults computed its closure
      // (the user takes their time clicking "Reset"), long enough for
      // another tab/device's realtime edit to land in between. A stale
      // dishItems snapshot here could re-list an already-added dish in
      // toAdd, and loadPackageDefaultItems's own insert (unlike
      // toggleDishItem/addDishItem elsewhere in this file) isn't
      // upsert+ignoreDuplicates-guarded — it would throw on the real unique
      // constraint instead of no-op'ing, surfacing as "Failed to load
      // package defaults" with nothing actually reset. Caught by
      // adversarial review.
      var result = await menuItemOps.loadPackageDefaultItems(itemsOpsConfig, dishItemsRef.current, seedDishes, function(next){ dishItemsRef.current = next; setDishItems(next); });
      // loadPackageDefaultItems deletes a removed dish's event_items row and
      // relies on the DB's ON DELETE CASCADE to drop its event_item_placements
      // rows server-side — real, but server-side only: nothing here told the
      // local `placements` state the same thing, so the FP print (reading
      // local state, not a fresh fetch) kept showing a just-removed dish's
      // old placement as a "+" add-on until a full reload re-fetched
      // everything fresh. toggleDishPlacement's own full-removal branch
      // already prunes placements locally the same way — this mirrors that.
      if (result.removed && result.removed.length > 0) {
        var removedSet = {}; result.removed.forEach(function(n){ removedSet[n] = true; });
        var placementsAfterRemoval = (placementsRef.current || []).filter(function(p){ return !removedSet[p.dish_name]; });
        placementsRef.current = placementsAfterRemoval;
        setPlacements(placementsAfterRemoval);
      }
      // "Outsourced" is a per-event customization layered on top of the
      // menu, same category as a manual placement tweak — "Load defaults"
      // resets ALL of those unconditionally (see the placements block
      // below's own comment), not just for dishes it happens to remove. A
      // dish that STAYS selected (it's a genuine package default) keeps its
      // outsourced tag just as wrongly as a removed one would if this only
      // subtracted result.removed — reported 2026-12-12 against exactly
      // that case (the dish stayed "Included", tag didn't clear).
      var hadOutsourced = (outsourcedDishesRef.current || []).length > 0;
      if (hadOutsourced) {
        outsourcedDishesRef.current = [];
        setOutsourcedDishes([]);
        try {
          var outRes = await supabase.from('events').update({ outsourced_dishes: [] }).eq('id', event.id);
          if (outRes.error) throw outRes.error;
        } catch (e) {
          console.error('[EventMenuBuilder] clearing outsourced flags on reset failed:', e);
        }
      }
      // Clears the either-or one-way latch too — same "FULL reset" semantics
      // as outsourced/placements above. The package's own auto-seedable list
      // (filterAutoSeedable, computed by the caller before this function
      // runs) never includes an alt-group dish — those are no_auto_select by
      // design, exactly because one of them is meant to be a deliberate
      // pick, never a silent default — so Load Defaults un-selects whichever
      // alternative had been chosen. Leaving the latch set would then show
      // the gate as already resolved with NOTHING actually selected, so the
      // team is never asked to pick again: reported live as "Load defaults
      // didn't make me select the either-or options."
      var hadAltGroupResolved = Object.keys(altGroupResolvedRef.current || {}).length > 0;
      if (hadAltGroupResolved) {
        altGroupResolvedRef.current = {};
        setAltGroupResolved({});
        try {
          var altRes = await supabase.from('events').update({ alt_group_resolved: {} }).eq('id', event.id);
          if (altRes.error) throw altRes.error;
        } catch (e) {
          console.error('[EventMenuBuilder] clearing alt_group_resolved on reset failed:', e);
        }
      }
      var placementsTouched = 0;
      if (placements) {
        // A FULL reset, not just a backfill — decided explicitly by the
        // user: re-running "Load defaults" is meant to undo per-section
        // customization, not just gently fill in what's missing. For every
        // currently-selected package-native dish, strip any placement it
        // picked up beyond the package's own native catalogue id(s) (a
        // manual "Add to section"), and restore any native one that's
        // missing — whether it was never seeded, or was previously
        // scoped-removed from just one of the dish's 2+ native sections.
        // Deliberately NOT seedPlacementsForDishes here (that one's
        // additive-only, "skip once any native placement exists" logic is
        // specifically for the passive boot self-heal, which must never
        // undo a deliberate customization on its own — this explicit button
        // press is exactly the case that guard exists to distinguish from).
        var seedNames = (result.nextItems || dishItems).map(function(x){ return x.dish_name; });
        var addPairs = [], removePairs = [];
        seedNames.forEach(function(name){
          var nativeIds = catalogueIdsByPkgDishName[name];
          if (!nativeIds) return; // no package-native concept for this dish at all — leave its placements alone
          var nativeSet = {}; nativeIds.forEach(function(id){ nativeSet[id] = true; });
          var currentIds = (placementsRef.current || []).filter(function(p){ return p.dish_name === name; }).map(function(p){ return p.catalogue_section_id; });
          var currentSet = {}; currentIds.forEach(function(id){ currentSet[id] = true; });
          nativeIds.forEach(function(id){ if (!currentSet[id]) addPairs.push({ name: name, id: id }); });
          currentIds.forEach(function(id){ if (!nativeSet[id]) removePairs.push({ name: name, id: id }); });
        });
        // Add first, then remove — a dish whose only current placement is
        // an extra (non-native) one must gain its real native placement
        // BEFORE that extra is removed, or toggleDishPlacement's own "last
        // placement left → full removal" rule would deselect the dish
        // entirely instead of just correcting which section it's under.
        // Sequential, through the dishItemsRef/placementsRef pair (not the
        // dishItems/placements state closures) — each call must see the
        // previous one's own write, same reasoning as onTogglePlacement's
        // own stale-closure fix earlier this session.
        // Each pair is re-checked against the live ref immediately before
        // its own write: toggleDishPlacement is a bare toggle, and the
        // boot self-heal effect above can seed these very same native
        // placements concurrently (it fires the moment the reset's new
        // dishItems render). A pair computed as "missing" a few awaits ago
        // that has since been placed would otherwise be toggled OFF again
        // — and, being that dish's only placement, take the dish with it.
        function isPlacedNow(pair) {
          return (placementsRef.current || []).some(function(p){ return p.dish_name === pair.name && p.catalogue_section_id === pair.id; });
        }
        for (var i = 0; i < addPairs.length; i++) {
          if (isPlacedNow(addPairs[i])) continue;
          await menuItemOps.toggleDishPlacement(
            itemsOpsConfig, dishItemsRef.current, placementsRef.current || [], addPairs[i].name, addPairs[i].id, !!templateSet[addPairs[i].name],
            function(next){ dishItemsRef.current = next; setDishItems(next); },
            function(next){ placementsRef.current = next; setPlacements(next); }
          );
        }
        for (var j = 0; j < removePairs.length; j++) {
          if (!isPlacedNow(removePairs[j])) continue;
          await menuItemOps.toggleDishPlacement(
            itemsOpsConfig, dishItemsRef.current, placementsRef.current || [], removePairs[j].name, removePairs[j].id, !!templateSet[removePairs[j].name],
            function(next){ dishItemsRef.current = next; setDishItems(next); },
            function(next){ placementsRef.current = next; setPlacements(next); }
          );
        }
        placementsTouched = addPairs.length + removePairs.length;
      }
      if (result.added.length === 0 && result.removed.length === 0 && placementsTouched === 0 && !hadOutsourced && !hadAltGroupResolved) { alert(T2('Menu already matches the package defaults.')); return; }
      var affected = (result.added || []).map(function(a){ return a.dish_name; }).concat(result.removed || []);
      if (affected.some(isKitchenTrackedDish)) await mirrorKitchenMenu(result.nextItems);
      // A placement change can flip a dish's own kitchen-tracked status
      // (e.g. losing an extra Beverages placement) independent of
      // added/removed — deferred, not checked synchronously here, same
      // reasoning as onTogglePlacement's own deferred mirror check:
      // placementDeptsByDish only reflects these writes on the NEXT render.
      if (placementsTouched > 0) setPendingKitchenMirror({ all: true });
      clearKitchenTrackingForRemovedDishes(result.removed);
      if (result.added.length > 0 || result.removed.length > 0 || placementsTouched > 0 || hadOutsourced || hadAltGroupResolved) {
        logFpHistory(T2('Reset to package defaults') + (toRemove.length > 0 ? ' (' + T2('removed') + ' ' + toRemove.length + ')' : ''));
      }
    } catch (e) {
      console.error('[EventMenuBuilder] loadPackageDefaults failed:', e);
      alert(T2('Failed to load package defaults:') + ' ' + (e.message || e));
    } finally {
      setSeeding(false);
    }
  }

  var dietMeta = templateInfo.diet
    ? {
        color: templateInfo.diet === 'nonveg' ? '#A52828' : '#2A7A48',
        bg:    templateInfo.diet === 'nonveg' ? '#FAE5E5' : '#E5F5EA',
        label: templateInfo.diet === 'nonveg' ? '🍗 Non-Veg' : '🥬 Veg',
      }
    : null;

  if (showPreview) {
    return (
      <MenuBuilderPreview
        // MenuBuilderPreview only reads .guest_name/.id/.status off `proposal`
        // (diet comes from templateInfo, generalized for exactly this reuse —
        // see MenuBuilderPreview.jsx). status:'sent' permanently suppresses
        // its "Mark as Sent" button, which is a proposal-to-client workflow
        // that doesn't apply to an already-booked event.
        proposal={{ id: event.id, guest_name: event.guest, status: 'sent' }}
        dishItems={dishItems}
        salesMeta={salesMeta}
        templateInfo={templateInfo}
        placements={placements}
        onClose={function(){ setShowPreview(false); }}
        lang={lang}
        currentUser={currentUser}
      />
    );
  }

  if (showFPPrint) {
    return (
      <FunctionPlanPrintView
        event={event}
        fp={fp}
        itemsByDept={itemsByDept}
        dishSectionOrder={dishSectionOrder}
        dishSectionName={dishSectionName}
        dishSectionId={effectiveSectionIdByDish}
        dishPrintPlacements={dishPrintPlacements}
        packageName={templateInfo.name}
        menuDiffByDept={menuDiffByDept}
        configsByDept={printConfigs}
        outsourcedSet={outsourcedSet}
        currentUser={currentUser}
        onAckChef={ackFpChef}
        onClose={function(){
          // Jumped straight here from the Build Menu list (autoOpenPrint) —
          // closing should return to that list, not fall back to the full
          // item-builder underneath, which the user never asked to see.
          if (autoOpenPrint && onClose) onClose(); else setShowFPPrint(false);
        }}
        T2={T2}
      />
    );
  }

  if (showMenuPrint) {
    return (
      <MenuPrintView
        event={event}
        dishItems={dishItems}
        onClose={function(){
          // Jumped straight here via the list's "🖨 Menu" button — same
          // reasoning as showFPPrint's onClose above: go back to the list,
          // not the full item-builder the user never asked to see.
          if (autoOpenMenuPrint && onClose) onClose(); else setShowMenuPrint(false);
        }}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: C.bg }}>
      {/* ── Top bar ── */}
      <div style={{ flexShrink: 0, background: C.surface, borderBottom: "1px solid " + C.border, padding: "12px 20px", display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", boxShadow: "0 1px 3px " + C.shadow }}>
        <button onClick={onClose}
          style={{ padding: "8px 14px", borderRadius: 8, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          ← {T2("Back to Booked Functions")}
        </button>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.text, fontFamily: "var(--font-display)" }}>
            🍽 {T2("Menu for")} <span style={{ color: C.gold || "#D4A843" }}>{event.guest || T2("Function")}</span>
          </div>
          <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
            {(resolveEffectiveFunctionType(event) || T2("Event")) + " · " + (event.venue || '—') + (event.date ? ' · ' + event.date : '') + (event.pax ? ' · ' + event.pax + ' pax' : '')}
            {templateInfo.name && (
              <>
                {' · '}
                {dietMeta && (
                  <span style={{ padding: "1px 6px", borderRadius: 3, background: dietMeta.bg, color: dietMeta.color, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap", marginRight: 4 }}>{dietMeta.label}</span>
                )}
                {templateInfo.name}
              </>
            )}
          </div>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          {/* A single contextual nav button instead of an Items/FP toggle pair
              — the toggle used to show the CURRENT tab's own button too,
              which was a dead click. This always points at the other tab, so
              the row stays 2 buttons wide in both tabs instead of reshuffling. */}
          {activeSubTab === 'items' ? (
            <button onClick={function(){ setActiveSubTab('fp'); }}
              style={{ padding: "8px 14px", borderRadius: 8, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
              📋 {T2("View FP")}
            </button>
          ) : (
            <button onClick={function(){ setActiveSubTab('items'); }}
              style={{ padding: "8px 14px", borderRadius: 8, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
              🍛 {T2("View Items")}
            </button>
          )}
          <button onClick={function(){ setShowPreview(true); }} disabled={dishItems.length === 0}
            title={dishItems.length === 0 ? T2("Add items first before previewing") : T2("Open a printable/PDF menu preview")}
            style={{ padding: "8px 14px", borderRadius: 8, background: C.wine, border: "1px solid " + C.wine, color: "#fff", fontSize: 13, fontWeight: 700, cursor: dishItems.length === 0 ? "not-allowed" : "pointer", opacity: dishItems.length === 0 ? 0.5 : 1 }}>
            👁 {T2("Preview Menu")}
          </button>
        </div>
      </div>

      {activeSubTab === 'fp' && (
        <div style={{ flex: 1, overflowY: "auto", padding: "20px 24px" }}>
          {loading ? (
            <div style={{ padding: "60px 20px", textAlign: "center", color: C.muted }}>
              <div style={{ fontSize: 24, marginBottom: 8 }}>⏳</div>
              <div style={{ fontSize: 13 }}>{T2("Loading…")}</div>
            </div>
          ) : (
            <FunctionPlanTab T2={T2} fp={fp} event={event} onSaveField={saveFPField} onOpenPrint={openFPPrint}
              onOpenMenuPrint={function(){ setShowMenuPrint(true); }}
              locked={!!(fp && fp.locked)}
              onRequestLock={function(){ setFpLockModal('lockOnly'); }}
              onRequestMarkFinal={function(){ setFpLockModal('markFinal'); }}
              onRequestUnlock={function(){ setFpLockModal('unlock'); }} />
          )}
        </div>
      )}

      {activeSubTab === 'items' && fp && fp.locked && (
        <div style={{ margin: "0 16px", padding: "10px 16px", borderRadius: 10, background: C.warnBg || '#FFF3E0', border: "1px solid " + (C.warnBorder || '#FFD9A8'), color: C.warn || '#A15C00', fontSize: 12.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
          🔒 {T2("This Function Plan is locked — the menu can't be changed until it's unlocked.")}
          <button onClick={function(){ setActiveSubTab('fp'); }} style={{ marginLeft: "auto", background: "transparent", border: "none", color: "inherit", fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontSize: 12.5 }}>
            {T2("Go to Function Plan")}
          </button>
        </div>
      )}

      {/* ── Body: sidebar + main ── */}
      {activeSubTab === 'items' && (
      <div style={{ position: "relative", zIndex: 1, flex: 1, display: "flex", flexDirection: isMobile ? "column" : "row", overflow: "hidden", gap: isMobile ? 8 : 16, padding: isMobile ? "8px 8px 8px" : "14px 16px 16px", minHeight: 0 }}>
        {/* ── Dept picker — a vertical sidebar on desktop, a horizontally-
            scrollable chip row on mobile (switching department is a constant
            action while building a menu, so it stays a single tap away). ── */}
        {isMobile ? (
          <div style={{ flexShrink: 0, display: "flex", gap: 8, overflowX: "auto", WebkitOverflowScrolling: "touch", paddingBottom: 2 }}>
            {SALES_DEPTS.map(function(d){
              var isActive = activeDept === d.id;
              var counts = deptCounts[d.id] || { sel: 0, total: 0 };
              var deptHasItems   = ITEM_HAVING_DEPTS.indexOf(d.id) >= 0;
              var deptHasConfigs = !!(DEPT_CONFIGS[d.id] && DEPT_CONFIGS[d.id].length > 0);
              var isFunctional   = deptHasItems || deptHasConfigs;
              var tabLocked = !canSwitchToDept(d.id);
              return (
                <button key={d.id} className={"kh-btn kh-deptbtn kh-rip" + (isActive ? " is-on" : "")} onPointerDown={ripple}
                  title={tabLocked ? T2("Resolve the Options picks in Kitchen, Beverage & Bakery first") : undefined}
                  onClick={function(){ if (tabLocked) return; setActiveDept(d.id); setActiveDeptTab(deptHasItems ? 'items' : 'configs'); }}
                  style={{
                    display: "flex", alignItems: "center", gap: 7, flexShrink: 0,
                    padding: "8px 12px", borderRadius: 999,
                    background: isActive ? K.sageSel : K.cardWarm,
                    border: "1px solid " + (isActive ? K.sage : K.cardWarmLine),
                    color: isActive ? K.sageText : K.textBody,
                    fontSize: 12.5, fontWeight: isActive ? 700 : 600,
                    cursor: tabLocked ? "not-allowed" : "pointer", whiteSpace: "nowrap", fontFamily: K.fontBody,
                    opacity: tabLocked ? 0.45 : (isFunctional ? 1 : 0.6),
                  }}>
                  <Icon name={tabLocked ? "lock" : (d.glyph || "utensils")} size={14} strokeWidth={1.9} color={d.color || K.brand} />
                  {d.name}
                  {isFunctional && counts.sel > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: K.brandText }}>{counts.sel}</span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
        <div className="kh-thinscroll" style={{ position: "relative", flexShrink: 0, width: 232, borderRadius: 20,
          backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine, boxShadow: K.shadowCard,
          padding: "16px 14px", overflowY: "auto", overflowX: "hidden" }}>
          <img src={`${import.meta.env.BASE_URL}leaf-bg.webp`} alt="" aria-hidden="true" draggable="false"
            onError={function(e){ e.currentTarget.style.display = "none"; }}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
              objectPosition: "center top", opacity: .5, pointerEvents: "none", userSelect: "none", zIndex: 0 }} />
          <div style={{ position: "relative", zIndex: 1, ...type.label, fontSize: 10.5, color: K.hdrMeta, padding: "0 6px", marginBottom: 12 }}>
            {T2("Departments")}
          </div>
          {optionsGated && (
            <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 6,
              padding: "8px 10px", marginBottom: 10, borderRadius: 10,
              background: K.warnBg, border: "1px solid " + K.warnBorder, color: K.warn, fontSize: 11, fontWeight: 700 }}>
              <Icon name="alert" size={13} strokeWidth={2.1} />
              {T2("Resolve Options in Kitchen, Beverage & Bakery first")}
            </div>
          )}
          {SALES_DEPTS.map(function(d){
            var isActive = activeDept === d.id;
            var counts = deptCounts[d.id] || { sel: 0, total: 0 };
            var deptHasItems   = ITEM_HAVING_DEPTS.indexOf(d.id) >= 0;
            var deptHasConfigs = !!(DEPT_CONFIGS[d.id] && DEPT_CONFIGS[d.id].length > 0);
            var isFunctional   = deptHasItems || deptHasConfigs;
            var tabLocked = !canSwitchToDept(d.id);
            return (
              <button key={d.id} className={"kh-btn kh-deptbtn kh-rip" + (isActive ? " is-on" : "")} onPointerDown={ripple}
                title={tabLocked ? T2("Resolve the Options picks in Kitchen, Beverage & Bakery first") : undefined}
                onClick={function(){
                  if (tabLocked) return;
                  setActiveDept(d.id);
                  setActiveDeptTab(deptHasItems ? 'items' : 'configs');
                }}
                style={{
                  position: "relative", zIndex: 1,
                  display: "flex", alignItems: "center", gap: 11, width: "100%",
                  padding: "10px 12px", marginBottom: 5, borderRadius: 13,
                  background: isActive ? K.sageSel : "transparent",
                  border: "1px solid " + (isActive ? K.sage : "transparent"),
                  color: isActive ? K.sageText : K.textBody,
                  ...type.rowTitle, fontWeight: isActive ? 700 : 600,
                  cursor: tabLocked ? "not-allowed" : "pointer", textAlign: "left", fontFamily: K.fontBody,
                  opacity: tabLocked ? 0.45 : (isFunctional ? 1 : 0.6),
                }}>
                <span style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0,
                  background: (d.color || K.brand) + "1A", color: d.color || K.brand,
                  display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon name={tabLocked ? "lock" : (d.glyph || "utensils")} size={17} strokeWidth={1.9} />
                </span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
                {isFunctional && (
                  <span style={{ fontSize: 12.5, fontWeight: 700, flexShrink: 0,
                    color: counts.sel > 0 ? K.brandText : K.textFaint,
                    fontVariantNumeric: "tabular-nums" }}>{counts.sel}</span>
                )}
                {!isFunctional && (
                  <span style={{ fontSize: 11, color: K.textFaint, flexShrink: 0 }}>{T2("soon")}</span>
                )}
              </button>
            );
          })}
        </div>
        )}

        {/* ── Main area ── */}
        <div className="kh-thinscroll" style={{ flex: 1, minWidth: 0, overflowY: "auto", paddingRight: 2 }}>
          {loading && (
            <div className="kh-cardart-sm" style={{ padding: "60px 20px", textAlign: "center", color: K.hdrMeta,
              borderRadius: 20, backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine, boxShadow: K.shadowCard }}>
              <div style={{ color: K.textFaint, display: "flex", justifyContent: "center", marginBottom: 12 }}>
                <Icon name={seeding ? "layers" : "refresh"} size={28} strokeWidth={1.7} />
              </div>
              <div style={{ fontSize: 14 }}>{seeding ? T2("Loading existing menu…") : T2("Loading menu builder…")}</div>
            </div>
          )}

          {!loading && (hasItems || hasConfigs) && (
            <div>
              <SubTabStrip
                T2={T2}
                activeSubTab={activeDeptTab} setActiveSubTab={setActiveDeptTab}
                hasItems={hasItems} hasConfigs={hasConfigs}
                totalSel={(deptCounts[activeDept] || {}).sel || 0}
              />

              {hasItems && activeDeptTab === 'items' && (
                <ItemsTab
                  T2={T2}
                  currentUser={currentUser}
                  activeDept={activeDept}
                  searchQ={searchQ} setSearchQ={setSearchQ}
                  dietFilter={dietFilter} setDietFilter={setDietFilter}
                  showAddons={showAddons} setShowAddons={setShowAddons}
                  deptDishes={deptDishes}
                  visibleDishes={visibleDishes}
                  groupedByCat={groupedByPlacements || groupedByPkgSection || groupedBySection || groupedByCat}
                  onTogglePlacement={placements ? onTogglePlacement : undefined}
                  placements={placements}
                  catalogueTree={catalogueTree}
                  templateSet={templateSet}
                  selectedSet={selectedSet}
                  outsourcedSet={outsourcedSet}
                  onToggleOutsourced={toggleOutsourced}
                  salesMeta={salesMeta}
                  onToggle={toggleDish}
                  focSet={focSet}
                  onToggleFoc={toggleFoc}
                  templateInfo={templateInfo}
                  templateDishesInDept={templateDishesInDept}
                  deptCounts={deptCounts[activeDept]}
                  onLoadDefaults={loadPackageDefaults}
                  seeding={seeding}
                  onAddCustomDish={addCustomDish}
                  onAddExistingDish={addExistingDish}
                  sectionOverrides={sectionOverrides}
                  allDishes={allDishes}
                  catalogueSectionOptions={catalogueSectionOptions}
                  catalogueSectionGroups={catalogueSectionGroups}
                  onRemoveWholeSection={removeWholeSection}
                  altGroupsForDept={altGroupsByDept[activeDept] || []}
                />
              )}

              {hasConfigs && activeDeptTab === 'configs' && (
                <ConfigsPanel
                  proposal={event}
                  activeDept={activeDept}
                  lang={lang}
                  configTable="event_configs"
                  idField="event_id"
                />
              )}
            </div>
          )}

          {!loading && !hasItems && !hasConfigs && (
            <ComingSoonPlaceholder T2={T2} dept={SALES_DEPT_MAP[activeDept]} />
          )}
        </div>

        {/* ── Live totals — collapsible: a slim edge tab until opened, same as
            the Proposal builder, so it doesn't take permanent width away from
            the dish grid. ── */}
        {!isMobile && !railOpen && (
          <button onClick={function(){ setRailOpen(true); }} className="kh-btn kh-rip" onPointerDown={ripple}
            title={T2("Show live total")}
            style={{ flexShrink: 0, alignSelf: "flex-start", width: 42, padding: "14px 0 16px",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 10,
              borderRadius: 16, backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine,
              boxShadow: K.shadowCard, cursor: "pointer", fontFamily: K.fontBody }}>
            <Icon name="chevronL" size={15} strokeWidth={2.2} />
            <span style={{ writingMode: "vertical-rl", flexShrink: 0, whiteSpace: "nowrap",
              ...type.label, fontSize: 10, color: K.hdrMeta }}>
              {T2("Live total")}
            </span>
          </button>
        )}
        {!isMobile && railOpen && (
        <div style={{ flexShrink: 0, width: 232, display: "flex", flexDirection: "column", gap: 14, overflowY: "auto" }} className="kh-thinscroll">
          <div className="kh-leafwash" style={{ borderRadius: 20, backgroundColor: K.cardWarm,
            border: "1px solid " + K.cardWarmLine, boxShadow: K.shadowCard, padding: "16px 16px 12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <span style={{ color: K.sbGold, display: "flex" }}><Icon name="chart" size={18} strokeWidth={2} /></span>
              <span style={{ ...type.sectionHead, fontSize: 19, color: K.hdrTitle, flex: 1, minWidth: 0 }}>{T2("Live total")}</span>
              <button onClick={function(){ setRailOpen(false); }} className="kh-btn kh-iconbtn kh-rip" onPointerDown={ripple}
                title={T2("Hide")}
                style={{ width: 26, height: 26, borderRadius: 8, flexShrink: 0, padding: 0, cursor: "pointer",
                  background: "transparent", border: "1px solid " + K.cardWarmLine, color: K.textMuted,
                  display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Icon name="chevronR" size={14} strokeWidth={2.2} />
              </button>
            </div>
            <LiveTotalRows T2={T2} deptCounts={deptCounts} deptAddonTotal={deptAddonTotal} grandTotal={grandTotal} />
          </div>
        </div>
        )}
      </div>
      )}

      {/* ── Mobile live-total: floating pill + bottom sheet ── */}
      {activeSubTab === 'items' && isMobile && !railOpen && (
        <button onClick={function(){ setRailOpen(true); }} className="kh-rip" onPointerDown={ripple}
          style={{ position: "fixed", right: 14, bottom: 14, zIndex: 40, display: "flex", alignItems: "center", gap: 8,
            padding: "11px 16px", borderRadius: 999, backgroundColor: K.brand, color: "#FFFFFF",
            border: "none", boxShadow: K.shadowLift, cursor: "pointer", fontFamily: K.fontBody }}>
          <Icon name="chart" size={16} strokeWidth={2} />
          <span style={{ fontSize: 13, fontWeight: 700 }}>{grandTotal} {T2("items")}</span>
        </button>
      )}
      {activeSubTab === 'items' && isMobile && railOpen && (
        <div onClick={function(){ setRailOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(10,16,12,.45)", display: "flex", alignItems: "flex-end" }}>
          <div onClick={function(e){ e.stopPropagation(); }} style={{ width: "100%", maxHeight: "75vh", overflowY: "auto",
            backgroundColor: K.cardWarm, borderRadius: "20px 20px 0 0", border: "1px solid " + K.cardWarmLine,
            boxShadow: K.shadowLift, padding: "16px 16px 20px" }} className="kh-thinscroll">
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
              <span style={{ color: K.sbGold, display: "flex" }}><Icon name="chart" size={18} strokeWidth={2} /></span>
              <span style={{ ...type.sectionHead, fontSize: 19, color: K.hdrTitle, flex: 1, minWidth: 0 }}>{T2("Live total")}</span>
              <button onClick={function(){ setRailOpen(false); }} className="kh-btn kh-iconbtn kh-rip" onPointerDown={ripple}
                title={T2("Close")}
                style={{ width: 30, height: 30, borderRadius: 9, flexShrink: 0, padding: 0, cursor: "pointer",
                  background: "transparent", border: "1px solid " + K.cardWarmLine, color: K.textMuted,
                  display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Icon name="close" size={16} strokeWidth={2.2} />
              </button>
            </div>
            <LiveTotalRows T2={T2} deptCounts={deptCounts} deptAddonTotal={deptAddonTotal} grandTotal={grandTotal} />
          </div>
        </div>
      )}

      <KModal open={fpLockModal === 'lockOnly'} toneName="brand" icon="lock"
        title={T2("Lock this Function Plan?")}
        body={T2("This freezes the FP so it can't be changed by mistake while it's still being prepared. Kitchen is NOT notified — use \"Mark Final\" when it's actually ready to send.")}
        confirmLabel={T2("Lock")} confirmIcon="lock"
        onConfirm={confirmLockOnly}
        onClose={function(){ setFpLockModal(null); }} />

      <KModal open={fpLockModal === 'markFinal'} toneName="brand" icon="lock"
        title={T2("Mark Function Plan as Final?")}
        body={T2("This locks the FP (if it isn't already) and signals to Kitchen that it's ready. You'll need a reason to re-open it later if something changes last-minute.")}
        confirmLabel={T2("Mark Final & send to Kitchen")} confirmIcon="lock"
        onConfirm={confirmMarkFinal}
        onClose={function(){ setFpLockModal(null); }} />

      <KModal open={fpLockModal === 'unlock'} toneName="warn" icon="alert"
        title={T2("Re-open this Function Plan?")}
        body={<>
          <div style={{ marginBottom: 10 }}>{T2("This FP was marked final. Say why it needs to change — this is kept against the FP so there's a record of the late change.")}</div>
          <textarea autoFocus value={unlockReason} onChange={function(e){ setUnlockReason(e.target.value); }}
            placeholder={T2("Reason for re-opening…")} rows={3}
            style={{ width: "100%", padding: "9px 11px", borderRadius: 10, border: "1px solid " + C.border, fontSize: 13, fontFamily: "inherit", resize: "vertical" }} />
          {showUnlockCodeField && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 5 }}>{T2("Enter the FP re-open code (set by admin)")}</div>
              <input value={unlockCode} onChange={function(e){ setUnlockCode(e.target.value); }} type="password"
                placeholder={T2("Code")}
                style={{ width: "100%", padding: "9px 11px", borderRadius: 10, border: "1px solid " + C.border, fontSize: 13, boxSizing: "border-box" }} />
            </div>
          )}
        </>}
        confirmLabel={T2("Unlock for editing")} confirmIcon="lock"
        confirmDisabled={!unlockReason.trim() || (showUnlockCodeField && !unlockCode.trim())}
        onConfirm={confirmUnlock}
        onClose={function(){ setFpLockModal(null); setUnlockReason(''); setUnlockCode(''); }} />

      {/* A real modal, not window.confirm() — see pendingConfirm's own
          declaration comment above for why: window.confirm() is documented
          elsewhere in this codebase (MenuPackagesView.jsx's V80 note) as not
          reliably pausing for input in this app's runtime at all. */}
      <KModal open={!!pendingConfirm} toneName="warn" icon="alert"
        title={pendingConfirm ? pendingConfirm.title : ''}
        body={pendingConfirm ? pendingConfirm.message : ''}
        confirmLabel={pendingConfirm ? pendingConfirm.confirmLabel : ''}
        confirmIcon={pendingConfirm ? pendingConfirm.confirmIcon : undefined}
        onConfirm={function(){
          var fn = pendingConfirm && pendingConfirm.onConfirm;
          setPendingConfirm(null);
          if (fn) fn();
        }}
        onClose={function(){ setPendingConfirm(null); }} />
    </div>
  );
}

export default EventMenuBuilderView;
