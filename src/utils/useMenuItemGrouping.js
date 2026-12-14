// Ambria FnB — shared dish-grouping/visibility layer for the menu-builder UI
// (ItemsTab, in MenuBuilderView.jsx), used by both Proposals (MenuBuilderView.jsx)
// and Booked Functions' Items editor (EventMenuBuilderView.jsx).
//
// This used to be ~20 near-identical useMemo chains duplicated in full between
// those two files — which is why the groupedByPkgSection search bug (dishes not
// matching a search still showing up, synthesized back in by the package-dish
// fallback) had to be fixed twice, once per copy, and why EventMenuBuilderView's
// copy silently drifted from MenuBuilderView's in two other ways that nobody
// decided on purpose:
//   - its groupedByPkgSection/groupedBySection output never carried catSectionId,
//     so catalogueTree (below) could never resolve a top-level pill for it —
//     EventMenuBuilderView never computed catalogueTree at all and never passed
//     it to <ItemsTab>, so sibling catalogue sections never merged into one pill
//     there the way they already do on the Proposals screen.
//   - its deptDishes omitted sectionOverrideDept from the dept-resolution
//     precedence (MenuBuilderView's only gained that fix later, for the mirror-
//     sync correctness reasons documented in EventMenuBuilderView.jsx's own "V91"
//     comment) — a dish tagged to a specific dept section via "Add section from
//     library" could show under the wrong department tab on Proposals.
// Both are fixed here by unifying on the more-complete version, instead of
// patched twice again.
//
// outsourcedSet is deliberately NOT part of this hook — Proposals derives it
// from a per-item `.outsourced` flag on proposal_items; Events keeps a wholly
// separate events.outsourced_dishes array with no equivalent event_items column
// at all. Each caller keeps its own few-line derivation and passes the result
// straight to <ItemsTab>, exactly as both already do today.

import { useMemo, useState, useEffect, useRef } from 'react';
import { RECIPE_DB, getAllDishes, getCatIdForDish, resolveDishHindi, onDishDataChange } from '../data/recipeData.js';
import { MENU_PACKAGE_SECTIONS, getAltGroupOverride } from '../data/menuPackages.js';
import { DEFAULT_DEPT, DEFAULT_DIET, pinnedDeptForDish } from '../data/salesConfig.js';
import { resolveDeptForOverrideTarget } from '../lib/sectionDept.js';
import { normalizeOverrideIds, normalizeExcludedIds } from '../lib/catalogueSection.js';

// A dish's diet tag: explicit sales_items_meta.diet_tag wins; otherwise fall
// back to the dish library's own veg/non-veg/egg classification
// (dishes_master.diet) so an unclassified sales tag doesn't silently default
// every non-veg dish to "Veg". Only truly unclassified-everywhere dishes
// fall through to DEFAULT_DIET.
export function dietForDish(d, meta) {
  if (meta && meta.diet_tag) return meta.diet_tag;
  if (d && d.diet) return d.diet;
  return DEFAULT_DIET;
}

export function useMenuItemGrouping(params) {
  var eventId = params.eventId || null;
  // Session-only memory of every (catalogue id, dish name) pair ever seen
  // as a REAL ad hoc placement for this event — see groupedByPlacements'
  // own use of this below. Never written to the DB, gone on reload; reset
  // the moment the caller's own eventId changes.
  var seenAdHocPlacementsRef = useRef({ eventId: null, pairs: {} });
  var dishItems = params.dishItems || [];
  var templateInfo = params.templateInfo || { name: null, dishes: [], diet: null };
  var sections = params.sections || [];
  var sectionOverrides = params.sectionOverrides || {};
  var activeDept = params.activeDept;
  var dietFilter = params.dietFilter || 'all';
  var searchQ = params.searchQ || '';
  var showAddons = !!params.showAddons;
  var salesMeta = params.salesMeta || {};
  var dishLibBump = params.dishLibBump;
  var pax = Number(params.pax) || 0;
  var noPackage = !!params.noPackage;
  var T2 = params.T2 || function(s){ return s; };
  // { [alt_group tag]: true } for a group the team has ALREADY deliberately
  // resolved at least once (persisted on the event, EventMenuBuilderView.jsx
  // only -- see altGroupsByDept below). Proposals (MenuBuilderView.jsx) never
  // passes this, so its gate stays exactly as before: live-selection-only,
  // resetting every visit.
  var altGroupResolvedMap = params.altGroupResolved || {};

  // A dish genuinely shown under 2+ pills (its own native placement, a
  // DIFFERENT catalogue section it's linked to, or an additive tag) can be
  // unchecked from just one of them — the deselect handler (MenuBuilderView
  // .jsx/EventMenuBuilderView.jsx) records that as a per-event exclusion
  // marker (catalogueSection.js's excludeMarkerFor) instead of deselecting
  // the dish outright, keyed to the specific section id it was unchecked
  // from. Shared by groupedByPkgSection AND groupedBySection — it used to
  // live only inside groupedByPkgSection's own closure, so groupedBySection
  // (the no-package fallback view) had no way to honor a marker at all:
  // every pool there stayed a plain on/off list, so unchecking a dish newly
  // pooled into 2+ sections (once section_ids multi-pooling shipped) wrote
  // a marker nothing ever read — the checkbox looked stuck.
  function isExcludedFromSection(name, sectionId) {
    return normalizeExcludedIds(sectionOverrides && sectionOverrides[name]).indexOf(sectionId) !== -1;
  }

  var templateSet = useMemo(function(){
    var s = {}; templateInfo.dishes.forEach(function(d){ s[d] = true; }); return s;
  }, [templateInfo.dishes]);

  // dishLibBump forces a re-read after addDishItem's custom-dish path adds a
  // brand-new dish — getAllDishes() reads DISH_MASTER, a plain in-memory
  // object the library-creation helper mutates directly (not React state), so
  // without this the empty dep array would keep serving the mount-time
  // snapshot forever: the new dish would get selected but never appear in any
  // section group, since the grouped-by-section views look it up by name here.
  //
  // dishLibBump alone only covers THIS tab's own addCustomDish path, though.
  // recipeData.js's subscribeRecipeRealtime/subscribeDishMetaRealtime already
  // keep DISH_MASTER/RECIPE_DB/DISH_CAT_MAP/DISH_NAME_MAP/DISH_HINDI_MAP
  // themselves live app-wide (boot-time, global), but mutating a plain
  // object doesn't trigger a React re-render/re-memo on its own — so a dish
  // re-sectioned, re-activated, re-categorized, Hindi-retagged, mapped to a
  // different SOP recipe, or given a brand-new recipe FROM ELSEWHERE (Dish
  // Library, another tablet) stayed invisible here, with stale placement/
  // price/recipe-status, until something else happened to bump dishLibBump
  // or this tab was reopened.
  //
  // catalogueBump re-reads on any such change, wherever it came from — via
  // recipeData.js's own onDishDataChange, NOT a separate realtime
  // subscription opened here. A first version of this fix opened its own
  // dbSubscribe('dishes_master'/'recipes', ...) channels directly, but
  // adversarial review found that unsafe: realtime-js gives no ordering
  // guarantee between two independent channels receiving the same
  // underlying row change, so this hook's own channel could fire and
  // re-read BEFORE recipeData.js's OWN separate channel had actually
  // patched the map yet, leaving this tab stuck one change stale until an
  // unrelated later change came along — and it only covered 2 of the 5
  // tables that actually feed allDishes below (missing dish_categories/
  // dish_name_map/dish_hindi_map). onDishDataChange is called from INSIDE
  // each of recipeData.js's own handlers, after the map is already patched,
  // which removes the race by construction and covers every table that
  // handler maintains for free.
  //
  // Debounced (150ms): a bulk write (a section drag-reorder, a dish merge,
  // a recipe import) fires one postgres_changes event PER ROW, each its own
  // realtime frame — without this, every open Items tab would re-run this
  // whole map (which itself does per-dish category/Hindi lookups) once per
  // row instead of once per batch.
  var [catalogueBump, setCatalogueBump] = useState(0);
  useEffect(function(){
    var timer = null;
    var unsub = onDishDataChange(function(){
      if (timer) clearTimeout(timer);
      timer = setTimeout(function(){ setCatalogueBump(function(n){ return n + 1; }); }, 150);
    });
    return function(){ if (timer) clearTimeout(timer); unsub(); };
  }, []);
  var allDishes = useMemo(function(){
    var raw = getAllDishes ? getAllDishes({ includeInactive: false }) : [];
    return raw.map(function(d){
      var catId = getCatIdForDish(d.dish_name) || 'other';
      var catObj = (RECIPE_DB.cats || []).find(function(c){ return c.id === catId; });
      return {
        name:            d.dish_name,
        hindi:           resolveDishHindi ? resolveDishHindi(d.dish_name) : '',
        catId:           catId,
        catName:         catObj ? catObj.name : 'Other',
        catIcon:         catObj ? (catObj.icon || '🍽') : '🍽',
        image:           d.image_url || '',
        notes:           d.notes || '',
        section_id:      d.section_id || null,
        // The dish's FULL catalogue membership (dish_section_links), not
        // just section_id's single primary tie-break — getAllDishes() always
        // carries this, but it used to get dropped here, so a dish tagged
        // into 2+ catalogue sections (via the Dish Library's multi-select
        // section picker, or the Sections tab) only ever browse-pooled under
        // its primary: its OTHER tagged section(s) showed correctly in the
        // Dish Library table and its own edit modal, but never had a card at
        // all in Build Menu. Falls back to [section_id] so a dish whose
        // section_ids somehow came back empty (shouldn't happen, but section_id
        // is still set) isn't silently un-pooled everywhere.
        section_ids:     (d.section_ids && d.section_ids.length > 0) ? d.section_ids : (d.section_id ? [d.section_id] : []),
        sort_in_section: (d.sort_in_section == null ? null : d.sort_in_section),
        section_sort:    d.section_sort || {},
        diet:            d.diet || null,
        hasRecipe:       !!d.hasRecipe,
        // Catalogue-wide default either-or tag (dishes_master.alt_group) —
        // package-specific overrides win via getAltGroupOverride, this is
        // only the fallback when no override exists for the active package.
        // Was missing from this remap entirely before altGroupsByDept below
        // needed it, which meant every either-or group computed from THIS
        // hook's dept-scoped lists (as ItemsTab's own picker already did)
        // could only ever see a package override, never the catalogue
        // default — a latent gap, fixed here since it's now load-bearing.
        alt_group:       d.alt_group || null,
      };
    });
  // eslint-disable-next-line
  }, [dishLibBump, catalogueBump]);
  var allDishesByName = useMemo(function(){
    var m = {}; allDishes.forEach(function(d){ m[d.name] = d; }); return m;
  }, [allDishes]);

  // section_id -> its add-on price/pax (set in Menu > Pricing).
  var sectionAddonPriceMap = useMemo(function(){
    var m = {};
    sections.forEach(function(s){ m[s.id] = Number(s.addon_price_per_pax) || 0; });
    return m;
  }, [sections]);

  // sectionId -> effective sales_dept (override or 'kit' default)
  var sectionSalesDeptMap = useMemo(function(){
    var m = {};
    sections.forEach(function(s){ m[s.id] = s.sales_dept || 'kit'; });
    return m;
  }, [sections]);

  // Catalogue sections can have one level of subsections (Dish Library →
  // Sections). parentId → its subsection rows, for groupedByPkgSection to pool
  // a linked section's FULL catalogue (parent + subsections), not just
  // whatever's directly on the parent row itself.
  var catSubsByParent = useMemo(function(){
    var m = {};
    sections.forEach(function(s){
      if (s.parent_section_id) { (m[s.parent_section_id] = m[s.parent_section_id] || []).push(s); }
    });
    return m;
  }, [sections]);

  // "Add section from library" picker: every top-level catalogue section
  // routed to the active dept tab, with its subsections listed right after
  // (indented). Dish counts come from allDishes (already loaded).
  var catalogueSectionOptions = useMemo(function(){
    var countFor = function(id){ return allDishes.filter(function(d){ return (d.section_ids || []).indexOf(id) !== -1; }).length; };
    var deptTop = sections.filter(function(s){ return !s.parent_section_id && (s.sales_dept || 'kit') === activeDept; });
    var out = [];
    deptTop.forEach(function(s){
      out.push({ id: s.id, label: s.name, count: countFor(s.id) });
      (catSubsByParent[s.id] || []).forEach(function(sub){ out.push({ id: sub.id, label: '— ' + sub.name, count: countFor(sub.id) }); });
    });
    return out;
  }, [sections, activeDept, catSubsByParent, allDishes]);

  // Same picker, but as a two-level tree (top-level section, then its
  // subsections) for SectionPillPicker — a dept can route dozens of
  // subsections and the old flat "— Name" list read as one long, confusing
  // row. Kept separate from catalogueSectionOptions above since that flat
  // shape is still used for id/label lookups elsewhere.
  var catalogueSectionGroups = useMemo(function(){
    var countFor = function(id){ return allDishes.filter(function(d){ return (d.section_ids || []).indexOf(id) !== -1; }).length; };
    var deptTop = sections.filter(function(s){ return !s.parent_section_id && (s.sales_dept || 'kit') === activeDept; });
    return deptTop.map(function(s){
      return {
        id: s.id, name: s.name, count: countFor(s.id),
        subs: (catSubsByParent[s.id] || []).map(function(sub){ return { id: sub.id, name: sub.name, count: countFor(sub.id) }; }),
      };
    });
  }, [sections, activeDept, catSubsByParent, allDishes]);

  // Template dishes AND actually-selected dishes NOT present in dishes_master.
  // Render in Extras with ⚠ so sales/kitchen can see catalogue mismatches
  // without losing the item. The selected-dishes half matters on its own: a
  // dish seeded straight from a raw LMS events.menu snapshot (which can name
  // a dish slightly differently than our own catalogue/package definition,
  // e.g. "Yellow Dal Tadka & Tawa Phulka-Live" for what the catalogue simply
  // calls "Dal Tadka") can be a real, selected event_items row — counted in
  // totals, showing up in the FP's diff as an unexplained "+ addition" — while
  // being in NEITHER allDishes NOR templateInfo.dishes, so it rendered
  // nowhere in this screen at all. Nobody could see it to review or remove.
  var phantomDishes = useMemo(function(){
    var nameSet = {};
    allDishes.forEach(function(d){ nameSet[d.name] = true; });
    var seen = {};
    var out = [];
    (templateInfo.dishes || []).forEach(function(name){
      if (nameSet[name] || seen[name]) return;
      seen[name] = true;
      out.push(name);
    });
    dishItems.forEach(function(x){
      var name = x.dish_name;
      if (nameSet[name] || seen[name]) return;
      seen[name] = true;
      out.push(name);
    });
    return out.map(function(name){
      return {
        name: name, hindi: '', catId: 'other', catName: 'Extras', catIcon: '⚠',
        image: '', notes: '', section_id: null, sort_in_section: null, isPhantom: true,
      };
    });
  }, [allDishes, templateInfo.dishes, dishItems]);

  var selectedSet = useMemo(function(){
    var s = {}; dishItems.forEach(function(x){ s[x.dish_name] = true; }); return s;
  }, [dishItems]);

  var focSet = useMemo(function(){
    var s = {}; dishItems.forEach(function(x){ if (x.foc) s[x.dish_name] = true; }); return s;
  }, [dishItems]);

  // dish name → its PACKAGE section's own sales_dept, for the currently
  // selected package. groupedByPkgSection already treats a package section's
  // sales_dept as the authoritative dept for its dishes (not the shared
  // catalogue section, which is just a quick-fill convenience) — counting has
  // to agree with that or the sidebar/live-total numbers won't match what's
  // actually shown under each dept tab.
  var dishNameToPkgDept = useMemo(function(){
    var pkgSecs = templateInfo.name ? MENU_PACKAGE_SECTIONS[templateInfo.name] : null;
    var m = {};
    if (pkgSecs) {
      pkgSecs.forEach(function(sec){
        var dept = sec.sales_dept || 'kit';
        (sec.dishes || []).forEach(function(name){ if (name) m[name] = dept; });
        // A subsection can carry its own sales_dept (e.g. "Aerated Drinks"
        // routed to bev under a kit-dept "Beverages" parent) — fall back to
        // the parent's when it doesn't, so mapping only the subsection still
        // routes its dishes correctly.
        (sec.subsections || []).forEach(function(sub){
          var subDept = sub.sales_dept || dept;
          (sub.dishes || []).forEach(function(name){ if (name) m[name] = subDept; });
        });
      });
    }
    return m;
  }, [templateInfo.name]);

  // A dish tagged via sectionOverrides to a section (e.g. a custom dish placed
  // under a Fruits-dept pill) isn't in dishNameToPkgDept at all — that map
  // only knows the package's OWN static dish list, not per-item ad-hoc tags.
  // Without this, the sidebar/live-total counts (and, for Events, the kitchen
  // mirror sync) silently attribute such a dish to its native/default dept
  // even though groupedByPkgSection already renders it correctly under its
  // tagged dept.
  var sectionOverrideDept = useMemo(function(){
    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    var m = {};
    Object.keys(sectionOverrides || {}).forEach(function(name){
      // Reads through normalizeOverrideIds (not the raw value) so a per-event
      // exclusion marker (see catalogueSection.js's excludeMarkerFor) mixed
      // into the same array — e.g. ['realTag', '__excl__xyz'] — doesn't get
      // mistaken for a genuine 2+-id additive array and skipped outright; the
      // array-vs-scalar distinction below is about genuine tag COUNT, which
      // normalizing first recovers correctly either way.
      var tagIds = normalizeOverrideIds(sectionOverrides[name]);
      // A 2+-id array is the newer, purely ADDITIVE multi-section shape
      // (groupedByPkgSection/newSectionsByDept show the dish under an extra
      // pill, display-only) — it must never reroute a dish's real department
      // (Store ordering, kitchen tracking, the mirror sync), so it's skipped
      // here entirely; only a single real tag (a genuine placement, same as
      // always) affects dept resolution.
      if (tagIds.length !== 1) return;
      var dept = resolveDeptForOverrideTarget(tagIds[0], pkgSecs, sections);
      if (dept) m[name] = dept;
    });
    return m;
  }, [sectionOverrides, templateInfo.name, sections]);

  // Every dish's effective dept, independent of activeDept -- same
  // precedence deptCounts/deptDishes already use, just exposed as a plain
  // name -> dept map so a caller can ask "what dept is dish X in" for a dept
  // OTHER than the one currently open (altGroupsByDept below needs exactly
  // this: Kitchen/Beverage/Bakery's pending either-or picks must be knowable
  // while the user is looking at a different tab, or not looking at any of
  // the three yet at all).
  var dishDeptMap = useMemo(function(){
    var m = {};
    allDishes.forEach(function(d){
      var override = d.section_id ? sectionSalesDeptMap[d.section_id] : null;
      var meta = salesMeta[d.name];
      m[d.name] = pinnedDeptForDish(d.name) || sectionOverrideDept[d.name] || dishNameToPkgDept[d.name] || override || (meta && meta.sales_dept) || DEFAULT_DEPT;
    });
    return m;
  }, [allDishes, salesMeta, sectionSalesDeptMap, dishNameToPkgDept, sectionOverrideDept]);

  // MENU_PACKAGE_ALT_GROUP_OVERRIDES is a mutable module-level object (see
  // menuPackages.js), so a live edit from DishMappingModal needs this bump to
  // be picked up without a reload — same pattern MenuBuilderView.jsx's own
  // (now-removed) per-dept copy of this used.
  var [altGroupVer, setAltGroupVer] = useState(0);
  useEffect(function(){
    function onRefresh(){ setAltGroupVer(function(v){ return v + 1; }); }
    window.addEventListener('ambria:menu-packages-refreshed', onRefresh);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', onRefresh); };
  }, []);

  // Either-or ("alternative group") pairs — dishes_master.alt_group,
  // per-package overridable via DishMappingModal's "Alternative group" field
  // — mark dishes that are really ONE choice, not two separate add-ons.
  // Computed for EVERY dept at once (not just activeDept), so a cross-dept
  // caller (the Kitchen → Beverage → Bakery pick-these-first gate in
  // MenuBuilderView.jsx/EventMenuBuilderView.jsx) can tell whether a dept
  // OTHER than the one currently open still has an unresolved pick. Built
  // from allDishes (every dept, no diet/search narrowing) rather than the
  // active dept's own diet/search-filtered visibleDishes — a mandatory
  // either-or decision isn't something a diet filter or a search query
  // should be able to hide, in whichever dept a caller happens to be gating.
  // Scoped to dishes genuinely part of THIS menu build (the package's own
  // list, something already picked, or something already section-tagged) —
  // NOT the full catalogue, which on a no-package event shows the whole
  // Dish Library for browsing. Without this narrowing, a from-scratch event
  // would be gated on every either-or pair that exists anywhere in the
  // catalogue, most of which nobody was ever going to touch.
  var altGroupsByDept = useMemo(function(){
    var pkgName = templateInfo.name || '';
    var byDeptTag = {};
    allDishes.forEach(function(d){
      var isCandidate = !!templateSet[d.name] || !!selectedSet[d.name] || normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]).length > 0;
      if (!isCandidate) return;
      var ov = pkgName ? getAltGroupOverride(pkgName, d.name) : undefined;
      var tag = ov === undefined ? (d.alt_group || '') : ov;
      if (!tag) return;
      var dept = dishDeptMap[d.name] || DEFAULT_DEPT;
      var byTag = byDeptTag[dept] || (byDeptTag[dept] = {});
      (byTag[tag] = byTag[tag] || []).push(d);
    });
    var out = {};
    Object.keys(byDeptTag).forEach(function(dept){
      var groups = [];
      Object.keys(byDeptTag[dept]).sort().forEach(function(tag){
        var dishes = byDeptTag[dept][tag];
        if (dishes.length < 2) return; // nobody else shares the tag — not a real either-or
        // Once persisted (altGroupResolvedMap[tag], set the first time this
        // group was ever resolved — see EventMenuBuilderView.jsx's own
        // persist effect), `resolved` stays true for good even after every
        // dish in the group is later deselected: a deliberate "neither of
        // these, remove it from the menu" is not the same thing as "never
        // decided," and must not re-open the mandatory gate. Per explicit
        // request — forcing a pick again on a dish the team already
        // consciously removed was the exact friction this exists to avoid.
        groups.push({
          id: 'altgrp:' + dept + ':' + tag,
          tag: tag,
          name: dishes.map(function(d){ return d.name; }).slice().sort().join(' / '),
          dishes: dishes,
          resolved: dishes.some(function(d){ return !!selectedSet[d.name]; }) || !!altGroupResolvedMap[tag],
        });
      });
      out[dept] = groups;
    });
    return out;
  // eslint-disable-next-line
  }, [allDishes, dishDeptMap, templateSet, selectedSet, sectionOverrides, templateInfo.name, altGroupVer, altGroupResolvedMap]);

  var deptCounts = useMemo(function(){
    var counts = {};
    var counted = {};
    allDishes.forEach(function(d){
      var meta = salesMeta[d.name];
      var dept = pinnedDeptForDish(d.name) || sectionOverrideDept[d.name] || dishNameToPkgDept[d.name] || (meta && meta.sales_dept) || DEFAULT_DEPT;
      if (!counts[dept]) counts[dept] = { sel: 0, total: 0 };
      counts[dept].total += 1;
      if (selectedSet[d.name]) counts[dept].sel += 1;
      counted[d.name] = true;
    });
    // Phantoms: selected dishes not present in the catalogue (retired, renamed,
    // or template-only names never added to dishes_master). Attribute them to
    // their package section's dept, saved dept, or DEFAULT_DEPT so the sidebar
    // sel badge is honest.
    Object.keys(selectedSet).forEach(function(name){
      if (counted[name]) return;
      var meta = salesMeta[name];
      var dept = pinnedDeptForDish(name) || sectionOverrideDept[name] || dishNameToPkgDept[name] || (meta && meta.sales_dept) || DEFAULT_DEPT;
      if (!counts[dept]) counts[dept] = { sel: 0, total: 0 };
      counts[dept].sel += 1;
    });
    return counts;
  }, [allDishes, salesMeta, selectedSet, dishNameToPkgDept, sectionOverrideDept]);

  // Per-dept add-on ₹ total: only dishes picked beyond the package (is_addon)
  // and not marked FOC, priced via their catalogue section's add-on price/pax
  // (set in Menu > Pricing) × this proposal/event's pax.
  var deptAddonTotal = useMemo(function(){
    var totals = {};
    dishItems.forEach(function(row){
      if (!row.is_addon || row.foc) return;
      var d = allDishesByName[row.dish_name];
      var price = d && d.section_id ? (sectionAddonPriceMap[d.section_id] || 0) : 0;
      if (price <= 0) return;
      var meta = salesMeta[row.dish_name];
      var dept = pinnedDeptForDish(row.dish_name) || sectionOverrideDept[row.dish_name] || dishNameToPkgDept[row.dish_name] || (meta && meta.sales_dept) || DEFAULT_DEPT;
      totals[dept] = (totals[dept] || 0) + price * pax;
    });
    return totals;
  }, [dishItems, allDishesByName, sectionAddonPriceMap, salesMeta, sectionOverrideDept, dishNameToPkgDept, pax]);

  // Resolves any catalogue section to the top-level ancestor the Dish Library
  // actually files it under, so sibling sections (e.g. "Chatori Chaat" and
  // "Awadh-E-Khaas", both really Chaat Station) merge into one pill instead of
  // each getting its own. Read the link id-first and name-second, then walk it
  // up — every section resolves the same way, rather than the grouping only
  // working for whichever names happen to agree between package and catalogue.
  var catalogueTree = useMemo(function(){
    var byId = {}, byName = {};
    sections.forEach(function(s){
      byId[s.id] = s;
      var n = (s.name || '').toLowerCase().trim();
      if (n && !byName[n]) byName[n] = s;
    });
    // The depth guard is not paranoia — parent_section_id is a plain
    // self-referencing column with nothing stopping a row from being dragged
    // under its own descendant, and a cycle here would hang the render.
    function topOf(row) {
      var cur = row, hops = 0;
      while (cur && cur.parent_section_id && hops++ < 12) {
        var next = byId[cur.parent_section_id];
        if (!next || next.id === cur.id) break;
        cur = next;
      }
      return cur || null;
    }
    return {
      resolveTop: function(catSectionId, name) {
        var row = (catSectionId && byId[catSectionId]) || byName[(name || '').toLowerCase().trim()];
        return row ? topOf(row) : null;
      },
    };
  }, [sections]);

  var grandTotal = useMemo(function(){
    var sum = 0;
    Object.keys(deptCounts).forEach(function(id){ sum += (deptCounts[id] || {}).sel || 0; });
    return sum;
  }, [deptCounts]);

  // Effective dept = section's sales_dept override (if the dish is in a
  // routed section) else the package section's own dept else a per-item
  // section-override tag else the dish's own sales-meta dept else DEFAULT_DEPT.
  // This precedence must match whatever a caller's own kitchen-mirror sync (if
  // any) uses — EventMenuBuilderView's mirrorKitchenMenu consults
  // sectionOverrideDept first for exactly this reason: a dish tagged via a
  // per-event section pill to e.g. a Fruits-dept section must resolve the same
  // way here (so it's checkable under the right tab) as it does there (so it
  // actually reaches the right department's production list).
  var deptDishes = useMemo(function(){
    var base = allDishes.filter(function(d){
      var override = d.section_id ? sectionSalesDeptMap[d.section_id] : null;
      var meta = salesMeta[d.name];
      var dept = pinnedDeptForDish(d.name) || sectionOverrideDept[d.name] || dishNameToPkgDept[d.name] || override || (meta && meta.sales_dept) || DEFAULT_DEPT;
      return dept === activeDept;
    });
    var phantomsForDept = phantomDishes.filter(function(p){ return (pinnedDeptForDish(p.name) || sectionOverrideDept[p.name] || dishNameToPkgDept[p.name] || DEFAULT_DEPT) === activeDept; });
    if (phantomsForDept.length > 0) return base.concat(phantomsForDept);
    return base;
  }, [allDishes, salesMeta, activeDept, phantomDishes, sectionSalesDeptMap, dishNameToPkgDept, sectionOverrideDept]);

  var templateDishesInDept = useMemo(function(){
    return templateInfo.dishes.filter(function(name){
      var meta = salesMeta[name];
      var dept = pinnedDeptForDish(name) || dishNameToPkgDept[name] || (meta && meta.sales_dept) || DEFAULT_DEPT;
      return dept === activeDept;
    });
  }, [templateInfo.dishes, salesMeta, activeDept, dishNameToPkgDept]);

  // Diet-annotated + filtered + searched, scoped to the active dept.
  var visibleDishes = useMemo(function(){
    var q = (searchQ || '').trim().toLowerCase();
    return deptDishes.filter(function(d){
      var inT = !!templateSet[d.name];
      var isSel = !!selectedSet[d.name];
      // "Add section from library" tags a whole section's dishes as
      // browsable-but-unselected — keep them visible regardless of showAddons.
      var hasOverride = normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]).length > 0;
      // Already-selected/overridden dishes bypass the diet filter — a
      // brand-new custom dish has no sales_meta yet, so dietForDish falls back
      // to the app default; on a non-veg menu that would otherwise silently
      // hide it from this exact list, which the section-grouping lookup
      // reads, vanishing the dish from every section even though it saved.
      var meta = salesMeta[d.name];
      var diet = dietForDish(d, meta);
      if (dietFilter !== 'all' && diet !== dietFilter && !isSel && !hasOverride) return false;
      if (q && !d.name.toLowerCase().includes(q) && !(d.hindi || '').toLowerCase().includes(q)) return false;
      // noPackage: an LMS/custom event with no package at all has nothing to
      // distinguish "template" from "add-on" — show the full catalogue by
      // default instead of hiding everything behind showAddons.
      if (!noPackage && !inT && !isSel && !showAddons && !hasOverride) return false;
      return true;
    });
  }, [deptDishes, salesMeta, dietFilter, searchQ, templateSet, selectedSet, showAddons, noPackage, sectionOverrides]);

  var groupedByCat = useMemo(function(){
    var groups = {};
    visibleDishes.forEach(function(d){
      if (!groups[d.catId]) groups[d.catId] = { name: d.catName, icon: d.catIcon, dishes: [] };
      groups[d.catId].dishes.push(d);
    });
    var order = (RECIPE_DB.cats || []).map(function(c){ return c.id; });
    var sorted = order.filter(function(id){ return !!groups[id]; }).map(function(id){ return { id: id, ...groups[id] }; });
    Object.keys(groups).forEach(function(id){ if (order.indexOf(id) < 0) sorted.push({ id: id, ...groups[id] }); });
    return sorted;
  }, [visibleDishes]);

  // Group visible dishes by dish_catalogue_sections directly (no package).
  // Returns null when not applicable — caller falls back to groupedByCat.
  // Within each section: pinned block (template dishes in package order)
  // first, then rest sorted by sort_in_section (nullish last), then alpha.
  // Unassigned + phantom + orphaned dishes fall into an Extras bucket at the
  // bottom. Only top-level sections get their own pill; subsections pool into
  // it as subGroups (a parent's sort_order routinely lands numerically before
  // its own children's, so listing every row flat interleaved them wrongly).
  var groupedBySection = useMemo(function(){
    if (!sections || sections.length === 0) return null;
    var topSections = sections.filter(function(s){ return !s.parent_section_id && (s.sales_dept || 'kit') === activeDept; });
    if (topSections.length === 0) return null;

    var pkgOrder = {};
    (templateInfo.dishes || []).forEach(function(d, i){ pkgOrder[d] = i; });

    // A subsection counts here purely via its PARENT's dept, not its own
    // (usually unset) sales_dept.
    var validSectionIds = {};
    topSections.forEach(function(s){
      validSectionIds[s.id] = true;
      (catSubsByParent[s.id] || []).forEach(function(sub){ validSectionIds[sub.id] = true; });
    });

    // A dish carrying a sectionOverrides tag for THIS event shows ONLY under
    // its tagged section(s) here, not also under wherever it natively lives
    // in the catalogue — that native placement was never chosen for this
    // specific menu, and showing it anyway reads as "this dish is also in
    // Haldi for this event" when it isn't (reported: confusing to users
    // browsing the grid). Native pooling is skipped entirely for an
    // overridden dish; the override pass below is its only placement.
    var overriddenNames = {};
    Object.keys(sectionOverrides || {}).forEach(function(name){
      if (normalizeOverrideIds(sectionOverrides[name]).length > 0) overriddenNames[name] = true;
    });

    var bySection = {};
    var extras = [];
    visibleDishes.forEach(function(d){
      if (overriddenNames[d.name]) return; // placed entirely by the override pass below instead
      // Pools a dish under EVERY one of its real catalogue sections that
      // belongs to THIS dept tab (section_ids, not just section_id's one
      // primary tie-break) — a dish tagged into 2+ catalogue sections (via
      // the Dish Library's multi-select section picker, or the Sections
      // tab) must be a browsable/selectable card under all of them here
      // too, same as groupedByPkgSection's own byCatSectionId already does
      // for package events. Falls to Extras only if NONE of its sections
      // belong to this dept tab — same fallback the override pass below
      // already uses for an unplaceable tagged dish.
      var ids = (d.section_ids || []).filter(function(sid){ return validSectionIds[sid]; });
      if (ids.length === 0) { extras.push(d); return; }
      ids.forEach(function(sid){
        if (!bySection[sid]) bySection[sid] = [];
        // Flagged excludedFromThis (not dropped) when this dish was
        // deselected from THIS one placement while staying selected via
        // another — same convention groupedByPkgSection's resolveOwnDishes
        // uses (see isExcludedFromSection above), now shared so a dish newly
        // poolable into 2+ real catalogue sections here can actually be
        // unchecked from just one of them instead of the checkbox silently
        // doing nothing.
        bySection[sid].push(isExcludedFromSection(d.name, sid) ? { ...d, excludedFromThis: true } : d);
      });
    });
    // Places an overridden dish under every one of its tagged pills (one
    // dish, 2+ tags, shows under all of them — mirrors groupedByPkgSection's
    // own override pass below), merged in BEFORE the empty-section skip
    // further down so a section with nothing native but an override-only
    // dish still gets its own pill. Falls back to Extras only if NONE of a
    // dish's tags resolve to a section of THIS dept (e.g. every tag belongs
    // to a different department tab) — same fallback an unplaceable native
    // dish gets above, so an overridden dish is never silently dropped.
    var byNameVisible = {};
    visibleDishes.forEach(function(d){ byNameVisible[d.name] = d; });
    Object.keys(sectionOverrides || {}).forEach(function(name){
      var d = byNameVisible[name];
      if (!d) return; // not visible in this dept/filter right now
      var placedAny = false;
      normalizeOverrideIds(sectionOverrides[name]).forEach(function(targetId){
        if (!validSectionIds[targetId]) return; // not a section of THIS dept — the dept this tag's own section belongs to renders it via its own call to this same hook
        if (!bySection[targetId]) bySection[targetId] = [];
        if (bySection[targetId].indexOf(d) === -1) bySection[targetId].push(d);
        placedAny = true;
      });
      if (!placedAny) extras.push(d);
    });

    // A dish's position within ONE section (dish_section_links.sort_order,
    // reorderable per-membership via the Sections tab's own drag-reorder) —
    // falls back to the legacy sort_in_section scalar only for a dish with
    // no section_sort entry at all (a phantom/synthesized dish with no real
    // catalogue link). sectionId is the bucket actually being sorted; when
    // omitted (a pooled, multi-section list — see groupedBySection's own
    // `pooled` below) each dish falls back to its OWN primary section's order
    // instead, since there's no one catalogue position shared across sections.
    function sortOrderFor(d, sectionId) {
      var key = sectionId != null ? sectionId : d.section_id;
      if (d.section_sort && key != null && d.section_sort[key] != null) return d.section_sort[key];
      return d.sort_in_section == null ? 999999 : d.sort_in_section;
    }
    function sortWithin(list, sectionId) {
      var pinned = [];
      var rest = [];
      list.forEach(function(d){
        if (d.name in pkgOrder) pinned.push(d);
        else rest.push(d);
      });
      pinned.sort(function(a, b){ return pkgOrder[a.name] - pkgOrder[b.name]; });
      rest.sort(function(a, b){
        var sa = sortOrderFor(a, sectionId);
        var sb = sortOrderFor(b, sectionId);
        if (sa !== sb) return sa - sb;
        return a.name.localeCompare(b.name);
      });
      return pinned.concat(rest);
    }

    function iconFor(s) {
      if (!s.sop_category_hint) return '🍽';
      var cat = (RECIPE_DB.cats || []).find(function(c){
        return c.name === s.sop_category_hint || c.id === s.sop_category_hint;
      });
      return (cat && cat.icon) ? cat.icon : '🍽';
    }

    var out = [];
    topSections.forEach(function(s){
      var subs = catSubsByParent[s.id] || [];
      var direct = bySection[s.id] || [];
      var pooled = direct.slice();
      var subGroups = null;
      if (subs.length > 0) {
        subGroups = [];
        if (direct.length > 0) subGroups.push({ id: s.id, name: s.name, dishes: sortWithin(direct, s.id) });
        subs.forEach(function(sub){
          var subList = bySection[sub.id] || [];
          if (subList.length === 0) return;
          pooled = pooled.concat(subList);
          subGroups.push({ id: sub.id, name: sub.name, dishes: sortWithin(subList, sub.id) });
        });
        if (subGroups.length === 0) subGroups = null;
      }
      if (pooled.length === 0) return; // skip empty sections
      out.push({ id: s.id, name: s.name, icon: iconFor(s), catSectionId: s.id, dishes: sortWithin(pooled, subs.length > 0 ? undefined : s.id), subGroups: subGroups });
    });
    if (extras.length > 0) {
      out.push({ id: '__extras__', name: 'Extras', icon: '✨', dishes: sortWithin(extras) });
    }
    return out;
  }, [activeDept, sections, visibleDishes, templateInfo.dishes, catSubsByParent, sectionOverrides]);

  // Same visibility rules as visibleDishes (diet filter, search, template/
  // selected/add-on visibility) but WITHOUT the per-dept restriction — needed
  // so a package section can be matched against its dishes regardless of
  // which dept TAB those dishes' own catalogue rows happen to route to. Which
  // dept tab a package section shows up under is a single explicit choice
  // (sec.sales_dept, set in the Packages tab) — not re-derived from the
  // catalogue here.
  var visibleDishesAnyDept = useMemo(function(){
    var q = (searchQ || '').trim().toLowerCase();
    return allDishes.concat(phantomDishes).filter(function(d){
      var inT = !!templateSet[d.name];
      var isSel = !!selectedSet[d.name];
      var hasOverride = normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]).length > 0;
      var meta = salesMeta[d.name];
      var diet = dietForDish(d, meta);
      if (dietFilter !== 'all' && diet !== dietFilter && !isSel && !hasOverride) return false;
      if (q && !d.name.toLowerCase().includes(q) && !(d.hindi || '').toLowerCase().includes(q)) return false;
      if (!inT && !isSel && !showAddons && !hasOverride) return false;
      return true;
    });
  }, [allDishes, phantomDishes, salesMeta, dietFilter, searchQ, templateSet, selectedSet, showAddons, sectionOverrides]);

  // Every catalogue dish (diet filter + search still apply, since those are
  // explicit choices) with NO template/selected/showAddons gate — a package-
  // linked section's browse list must show every alternative in that
  // catalogue section regardless of "Show add-ons", since browsing IS the
  // point of linking a section to the catalogue. "Show add-ons" still gates
  // truly unrelated catalogue dishes (the Extras bucket, via visibleDishes/
  // visibleDishesAnyDept above).
  var catalogueBrowsePool = useMemo(function(){
    var q = (searchQ || '').trim().toLowerCase();
    return allDishes.filter(function(d){
      var meta = salesMeta[d.name];
      var diet = dietForDish(d, meta);
      if (dietFilter !== 'all' && diet !== dietFilter) return false;
      if (q && !d.name.toLowerCase().includes(q) && !(d.hindi || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allDishes, salesMeta, dietFilter, searchQ]);

  // Group by the SELECTED PACKAGE's own sections (as configured in the
  // Packages tab) instead of the shared catalogue taxonomy directly — so
  // section NAMES, ORDER and dept routing (sec.sales_dept) always follow the
  // package, not the shared catalogue. But membership is browse-friendly:
  // when a section was built "From catalogue" (sec.catalogue_section_id set),
  // this shows the FULL catalogue section with the package's own subset
  // pinned first and already selected — so a package dish can be swapped for
  // any catalogue alternative without leaving the section. A section with no
  // catalogue link just shows its own dish list, same as before.
  // Returns null when the package has no sections overlay yet (legacy
  // packages), so the caller falls back to groupedBySection / groupedByCat.
  var groupedByPkgSection = useMemo(function(){
    var pkgSecs = templateInfo.name ? MENU_PACKAGE_SECTIONS[templateInfo.name] : null;
    if (!pkgSecs || pkgSecs.length === 0) return null;
    var qLower = (searchQ || '').trim().toLowerCase();

    var byExact = {};
    var byLoose = {};
    visibleDishesAnyDept.forEach(function(d){
      byExact[d.name] = d;
      var k = (d.name || '').toLowerCase().trim();
      if (!byLoose[k]) byLoose[k] = d;
    });
    // Pools a dish under EVERY catalogue section it's really tagged into
    // (section_ids), not just its one primary (section_id) — a dish tagged
    // to 2 real catalogue sections (e.g. via the Dish Library's multi-select
    // section picker) must be a browsable/selectable card in BOTH of their
    // pills, same as it's a real member of both in the catalogue itself.
    var byCatSectionId = {};
    catalogueBrowsePool.forEach(function(d){
      (d.section_ids || []).forEach(function(sid){
        if (!sid) return;
        if (!byCatSectionId[sid]) byCatSectionId[sid] = [];
        byCatSectionId[sid].push(d);
      });
    });
    var consumed = {};

    // A dish tagged (sectionOverrides) for THIS event shows ONLY under its
    // tagged pill(s) below, not ALSO here via incidental catalogue-section
    // pooling — UNLESS it's a genuine PACKAGE DEFAULT (pkgDishNameSet inside
    // resolveOwnDishes), which stays visible in its home section regardless
    // (same "Steam Rice stays in Rice Factory, tag is purely additive"
    // precedent the override pass below already documents — this mirrors
    // that exact distinction for the catalogue-browse pool: a deliberate
    // package placement always stays, an incidental "also browsable from the
    // full linked catalogue section" one doesn't once the dish has its own
    // event-specific placement). Matches groupedBySection's identical fix —
    // reported there first: a dish tagged elsewhere kept also showing under
    // wherever it natively lives in the catalogue, confusing to browse.
    var overriddenNames = {};
    Object.keys(sectionOverrides || {}).forEach(function(name){
      if (normalizeOverrideIds(sectionOverrides[name]).length > 0) overriddenNames[name] = true;
    });
    // A dish that's a deliberate own-dish-list member of one top-level package
    // section (e.g. "Assorted Soft Drinks" hand-listed under the ad-hoc
    // "Assembly Menu"/"Phera Menu" sections) must not ALSO surface as a
    // browsable/checked catalogue alternative under some UNRELATED top-level
    // section that merely happens to link to a shared catalogue (sub)section
    // the dish is also tagged into via dish_section_links (e.g. a "Beverages"
    // section linked to the catalogue, pooling its "Aerated Soft Drinks"
    // subsection). Reported: the dish showed up checked under Beverages even
    // though the package never placed it there — confusing, and risky, since
    // unchecking it from there would delete the ONE global event_items row
    // and silently remove it from Assembly Menu/Phera Menu too.
    // Recorded at the TOP-LEVEL section's id (not a subsection's own id) so
    // pooling a dish across SIBLING subsections of the SAME top section (e.g.
    // "Tea" and "Coffee" both under "Beverages") is still allowed — only
    // cross-TOP-SECTION leakage is suppressed.
    var dishOwnedBySections = {};
    pkgSecs.forEach(function(topSec){
      (topSec.dishes || []).forEach(function(n){ if (n) (dishOwnedBySections[n] = dishOwnedBySections[n] || {})[topSec.id] = true; });
      (topSec.subsections || []).forEach(function(sub){
        (sub.dishes || []).forEach(function(n){ if (n) (dishOwnedBySections[n] = dishOwnedBySections[n] || {})[topSec.id] = true; });
      });
    });
    // isExcludedFromSection is now shared (hoisted above, near the hook's
    // own params) — this is the single check every pooling path below
    // filters through before pinning/pooling a dish into a given id's list.

    function iconFor(sopCat) {
      if (!sopCat) return '🍽';
      var cat = (RECIPE_DB.cats || []).find(function(c){ return c.name === sopCat || c.id === sopCat; });
      return (cat && cat.icon) ? cat.icon : '🍽';
    }
    function resolveOrSynth(name, sec) {
      var match = byExact[name] || byLoose[(name || '').toLowerCase().trim()];
      if (match) {
        // Clear any stale phantom flag from the old catalogue-diff check —
        // this dish's identity is the package's own name, shown normally here.
        return match.isPhantom ? { ...match, catName: sec.name, catIcon: iconFor(sec.sop_category), isPhantom: false } : match;
      }
      return { name: name, hindi: '', catId: 'other', catName: sec.name, catIcon: iconFor(sec.sop_category),
        image: '', notes: '', section_id: null, sort_in_section: null };
    }

    // Same per-section lookup as groupedBySection's own sortOrderFor — see
    // its comment for why this isn't just a.sort_in_section anymore.
    function sortOrderFor(d, sectionId) {
      var key = sectionId != null ? sectionId : d.section_id;
      if (d.section_sort && key != null && d.section_sort[key] != null) return d.section_sort[key];
      return d.sort_in_section == null ? 999999 : d.sort_in_section;
    }
    function pinnedRest(dishList, pkgDishNames, sectionId) {
      var pinned = [], rest = [];
      dishList.forEach(function(d){ (pkgDishNames.indexOf(d.name) >= 0 ? pinned : rest).push(d); });
      pinned.sort(function(a, b){ return pkgDishNames.indexOf(a.name) - pkgDishNames.indexOf(b.name); });
      rest.sort(function(a, b){
        var sa = sortOrderFor(a, sectionId);
        var sb = sortOrderFor(b, sectionId);
        if (sa !== sb) return sa - sb;
        return a.name.localeCompare(b.name);
      });
      return pinned.concat(rest);
    }

    // Resolves one section-LIKE object's own dish list — shared by a
    // top-level package section and a package subsection (see "subsections"
    // below), since either can independently link to a catalogue section and
    // pool its full catalogue (package dishes pinned first), or just fall
    // back to its own package dish list. `labelSec` only supplies name/
    // sop_category for display/synthesis — never read for dept routing.
    function resolveOwnDishes(ownDishes, catalogueSectionId, labelSec, excludeSubIds, currentTopSecId) {
      var pkgDishNames = (ownDishes || []).filter(Boolean);
      var pkgDishNameSet = {};
      pkgDishNames.forEach(function(n){ pkgDishNameSet[n] = true; });
      function notRedundantlyOverridden(d) { return !overriddenNames[d.name] || pkgDishNameSet[d.name]; }
      // A catalogue-pooled "browse alternative" dish that's a deliberate own-
      // dish-list member of some OTHER top-level package section is dropped
      // here (see dishOwnedBySections above) — it already has its real home,
      // and pooling it in here too makes it show checked under a section the
      // package never actually placed it in. currentTopSecId is omitted (null)
      // for the catalogue-only pass (no package section owns this pill at
      // all), so there a package-owned dish is always excluded.
      function notOwnedByOtherSection(d) {
        var owners = dishOwnedBySections[d.name];
        if (!owners) return true;
        return !!(currentTopSecId && owners[currentTopSecId]);
      }
      // A dish deselected from THIS specific id's pill (see isExcludedFromSection
      // above) stays in whichever bucket actually renders under that id —
      // which id that is depends on the shape below: the catalogue section's
      // own id when it's pooled as a nested subGroup (the `catSubs.length > 0`
      // branch), or `labelSec.id` (the package section's own id) when this
      // whole list renders flat under one pill instead — but flagged
      // excludedFromThis rather than dropped, so there's still a card to tap
      // back on (see the ad-hoc branch below for why a dropped card is a dead
      // end: previously this filtered the dish OUT of the pool instead, which
      // is fine when the dish is also browsable as a catalogue alternative
      // elsewhere, but every one of these pools can ALSO be a dish's only
      // remaining rendered placement — e.g. a package dish with no real
      // catalogue counterpart, resynthesized into the "Other" bucket below —
      // so dropping it here can reproduce the exact same vanished-card bug
      // this round is fixing, just one level deeper).
      function markExcluded(d, sectionId) {
        return isExcludedFromSection(d.name, sectionId) ? { ...d, excludedFromThis: true } : d;
      }
      var directCatDishesRaw = catalogueSectionId ? byCatSectionId[catalogueSectionId] : null;
      var directCatDishes = directCatDishesRaw ? directCatDishesRaw.filter(notRedundantlyOverridden).filter(notOwnedByOtherSection) : directCatDishesRaw;
      // The linked catalogue section may itself have subsections (Dish
      // Library → Sections), each holding its own slice of the full catalogue
      // list. Pool ALL of them, grouped by subsection, instead of only
      // whatever's directly on the parent row — otherwise a fully-
      // subsectioned catalogue section (0 dishes of its own) resolves to
      // nothing to browse at all.
      //
      // `excludeSubIds`, when given, skips a subsection a DIFFERENT pill
      // already owns — passed by the catOnlyTop pass (a package section
      // linked directly to catalogue SUBSECTION X: X is excluded from the
      // parent's own catalogue-only pooling here, not just from the
      // `matchingSubs` loop below that builds its own separate subGroup
      // entries) AND by a top-level package section's own call for its OWN
      // sibling package subsections that carry a real catalogue link (a
      // catalogue CHILD the package explicitly breaks out as its own
      // subsection must not ALSO get auto-pooled a second time through this
      // same traversal when the top section links to that child's catalogue
      // PARENT — reported: "Tandoori Snacks" rendered twice, once as the
      // package's own explicit subsection and again via this auto-pooling).
      // Without this, a covered subsection's dishes were still being pooled
      // a second time through THIS traversal even after the narrower
      // catOnlyTop-only fix — caught by adversarial review (confirmed
      // empirically, not just by inspection: the first fix only looked
      // correct in the narrow case where an unrelated downstream dedup in
      // MenuBuilderView.jsx happened to mask the duplicate; real package/
      // catalogue drift exposed it). This is a DIFFERENT mechanism than
      // notExcludedFrom above: excludeSubIds skips a whole subsection
      // unconditionally (coverage), notExcludedFrom drops one specific DISH
      // from one specific id's pool (per-event deselect).
      var catSubs = catalogueSectionId ? (catSubsByParent[catalogueSectionId] || []) : [];
      if (excludeSubIds) catSubs = catSubs.filter(function(sub){ return !excludeSubIds[sub.id]; });
      var list, subGroups = null;
      if (catSubs.length > 0) {
        var directCatDishesMarked = directCatDishes ? directCatDishes.map(function(d){ return markExcluded(d, catalogueSectionId); }) : directCatDishes;
        subGroups = [];
        var allCatDishes = (directCatDishesMarked || []).slice();
        if (directCatDishesMarked && directCatDishesMarked.length > 0) {
          subGroups.push({ id: catalogueSectionId, name: labelSec.name, dishes: pinnedRest(directCatDishesMarked, pkgDishNames, catalogueSectionId) });
        }
        catSubs.forEach(function(sub){
          var subDishes = (byCatSectionId[sub.id] || []).filter(notRedundantlyOverridden).filter(notOwnedByOtherSection).map(function(d){ return markExcluded(d, sub.id); });
          if (subDishes.length === 0) return;
          allCatDishes = allCatDishes.concat(subDishes);
          subGroups.push({ id: sub.id, name: sub.name, dishes: pinnedRest(subDishes, pkgDishNames, sub.id) });
        });
        var foundInSubs = {};
        allCatDishes.forEach(function(d){ foundInSubs[d.name] = true; });
        // Every genuine catalogue member is in allCatDishes/foundInSubs now
        // (marked, not dropped, when excluded) — so a name only lands here
        // when it's a true name-mismatch/no-catalogue-counterpart package
        // dish, which can only ever have been excluded via labelSec.id (the
        // id this "Other" bucket itself resolves back to through
        // stripUnplacedSuffix) — never via catalogueSectionId or a catSub's
        // own id, since a dish actually found there is already marked above.
        var missingFromSubs = pkgDishNames.filter(function(n){ return !foundInSubs[n]; }).map(function(n){
          return markExcluded(resolveOrSynth(n, labelSec), labelSec.id);
        });
        if (missingFromSubs.length > 0) subGroups.unshift({ id: labelSec.id + '__unplaced', name: T2('Other'), dishes: missingFromSubs });
        if (subGroups.length === 0) subGroups = null;
        list = missingFromSubs.concat(allCatDishes);
      } else if (directCatDishes && directCatDishes.length > 0) {
        // Flat rendering (no catalogue subsectioning): this whole list ends
        // up under labelSec.id (the pkgSecs.forEach/catOnlyTop.forEach
        // caller's own `own.list`/`subResolved.list` fallback below), so
        // exclusion here is checked against labelSec.id, same as the missing-
        // dish synthesis just below.
        var directCatDishesMarked2 = directCatDishes.map(function(d){ return markExcluded(d, labelSec.id); });
        // Package dish names that don't exist among this catalogue section's
        // own dishes (name mismatch, or added to the package from elsewhere)
        // — resolve or synthesize them too, so the package's own count is
        // never short.
        var foundNames = {};
        directCatDishesMarked2.forEach(function(d){ foundNames[d.name] = true; });
        var missing = pkgDishNames.filter(function(n){ return !foundNames[n]; }).map(function(n){
          return markExcluded(resolveOrSynth(n, labelSec), labelSec.id);
        });
        list = missing.concat(pinnedRest(directCatDishesMarked2, pkgDishNames, catalogueSectionId));
      } else {
        // No catalogue link at all (an ad-hoc package section, e.g. "Assembly
        // Menu") — there's no alternate catalogue pool a deselected dish could
        // still browse from, so unlike the catalogue-linked branches above
        // (which drop an excluded dish from THIS pool because it's still
        // reachable as a browsable alternative elsewhere in the catalogue),
        // dropping it here would leave no card at all to re-select it from —
        // reported: unchecking "Assorted Soft Drinks" from "Assembly Menu"
        // made its card disappear from that section entirely, with no way to
        // turn it back on there. Keep the card, flagged excludedFromThis so
        // ItemsTab's DishCard renders it unchecked (regardless of selectedSet,
        // since the dish is very likely still selected via another native
        // placement) and wires its click to restore this one placement
        // instead of the normal toggle/remove paths.
        list = pkgDishNames.map(function(name){ return markExcluded(resolveOrSynth(name, labelSec), labelSec.id); });
      }
      return { list: list, subGroups: subGroups };
    }

    // id-first, name-second: a package subsection without its own real
    // catalogue link (e.g. built before the Sections tab existed, or just
    // never explicitly linked) can still be the SAME catalogue child a top
    // section's own linked-parent auto-pools by id alone — same tie-break
    // order pkgCatalogueSectionIds (EventMenuBuilderView.jsx) already uses
    // for its own id-first/name-second seeding.
    var catByName = {};
    (sections || []).forEach(function(s){
      var n = (s.name || '').toLowerCase().trim();
      if (n && !catByName[n]) catByName[n] = s.id;
    });
    function catalogueIdFor(secLike) {
      return secLike.catalogue_section_id || catByName[(secLike.name || '').toLowerCase().trim()] || null;
    }

    var out = [];
    // Which catalogue ids are already shown via one of THIS dept tab's own
    // package-section pills, built incrementally below (not from the
    // package's full, all-department section list) — a package section
    // linked from a DIFFERENT dept doesn't render here at all, so it must
    // never suppress that same catalogue section from showing up as its own
    // catalogue-only pill on THIS tab (caught by adversarial review: a
    // catalogue section's own subsection can carry a dept different from
    // whatever package section links to its parent, and that subsection's
    // dishes were going invisible on its own correct tab because the
    // coverage check didn't know which dept actually covered it).
    var coveredCatIds = {};
    pkgSecs.forEach(function(sec){
      // A package subsection (Packages tab's own "one level of subsections",
      // e.g. "Refreshing Station"/"Fresh Juice" under "Pour Atelier") can
      // carry its OWN sales_dept, independent of its parent's — e.g. a
      // beverage subsection nested under an otherwise-Kitchen section. Each
      // one has to be checked against activeDept on its own: gating on only
      // the PARENT's dept here (as this used to) skipped the whole section,
      // subsections included, the moment the parent itself wasn't routed to
      // this tab — so every dish that only lived inside a dept-routed
      // subsection never got resolved/consumed by any package-section group
      // and fell through to Extras instead, however the section tree looked
      // in the Packages tab. dishNameToPkgDept (above) already got this
      // right for COUNTING; this is the matching display-grouping fix.
      var secDept = sec.sales_dept || 'kit';
      var subs = sec.subsections || [];
      var matchingSubs = subs.filter(function(sub){ return (sub.sales_dept || secDept) === activeDept; });
      var ownMatches = secDept === activeDept;
      if (!ownMatches && matchingSubs.length === 0) return; // nothing of this section belongs on this tab at all

      // Mark coverage for exactly the catalogue ids THIS pass actually
      // renders — a subsection not in matchingSubs (wrong dept, or simply
      // not linked) is never marked, so it stays eligible to surface under
      // its own catalogue-only pill (possibly nested under a DIFFERENT
      // top-level catalogue section than this package section's own).
      if (ownMatches && sec.catalogue_section_id) coveredCatIds[sec.catalogue_section_id] = true;
      matchingSubs.forEach(function(sub){ if (sub.catalogue_section_id) coveredCatIds[sub.catalogue_section_id] = true; });

      var pooled = [];
      var subGroups = null;

      if (ownMatches) {
        // When this package section's OWN link (sec.catalogue_section_id)
        // points at a catalogue PARENT, resolveOwnDishes's own internal
        // catSubs traversal (below) walks every one of that parent's
        // catalogue CHILDREN and pools each one's full membership —
        // including a child the package ALSO explicitly breaks out as its
        // own subsection (matchingSubs, just below). Without excluding those
        // here, the same catalogue subsection rendered TWICE: once as part
        // of sec's own auto-pooled catalogue subtree (the full catalogue
        // pool, e.g. "Tandoori Snacks · 8/21"), and again as its own
        // explicit package subsection right after (just the package's own
        // picks, e.g. "Tandoori Snacks · 8/8") — reported: "why show me the
        // same dishes twice". Mirrors excludeSubIds's existing job of
        // keeping the catOnlyTop pass from re-pooling a subsection a
        // DIFFERENT pill already owns — this is that same kind of
        // double-pooling, just between a top section and its OWN sibling
        // subsections instead of between two different top-level pills.
        // catalogueIdFor (id-first, name-second) matters here specifically:
        // the real package subsection that triggered this report had NO
        // catalogue_section_id of its own at all — only an exact-name match
        // against the live catalogue tree identifies it as the SAME child
        // sec's own link auto-pools, so an id-only check here silently
        // excluded nothing and the duplicate kept rendering regardless.
        var ownSubCatIds = {};
        matchingSubs.forEach(function(sub){
          var catId = catalogueIdFor(sub);
          if (catId) ownSubCatIds[catId] = true;
        });
        // Filtered against sec.id — the id a dish deselected from THIS
        // package section's own (flat, no-catalogue-subsectioning) pill
        // would have been excluded from; resolveOwnDishes's own internal
        // filtering handles every OTHER id shape (a linked catalogue
        // section/subsection) on its own.
        var ownDishNames = (sec.dishes || []).filter(Boolean);
        var own = resolveOwnDishes(ownDishNames, sec.catalogue_section_id, sec, ownSubCatIds, sec.id);
        pooled = pooled.concat(own.list);
        if (own.subGroups) {
          subGroups = (subGroups || []).concat(own.subGroups);
        } else if (own.list.length > 0 && matchingSubs.length > 0) {
          // Own direct dishes, no catalogue subsectioning of their own — keep
          // them as one labeled chunk only once a sibling subsection is also
          // about to be appended below (otherwise this renders exactly as
          // before: one flat list, no subGroup headers).
          subGroups = (subGroups || []).concat([{ id: sec.id, name: sec.name, dishes: own.list }]);
        }
      }

      matchingSubs.forEach(function(sub){
        var subDishNames = (sub.dishes || []).filter(Boolean);
        // catalogueIdFor (id-first, name-second — same resolution ownSubCatIds
        // above uses) instead of the raw sub.catalogue_section_id: a package
        // subsection with no real catalogue link of its own, but whose name
        // exactly matches a real catalogue child, still deserves the SAME
        // "package picks pinned first, then every other catalogue
        // alternative" rendering that a genuinely-linked subsection gets —
        // not just its own bare 8-dish list with no browsing at all. Without
        // this, excluding that catalogue child from the TOP section's own
        // auto-pool (ownSubCatIds, just above) only deleted the one rendering
        // that COULD browse the catalogue, leaving just the narrow one behind
        // — the opposite of what was asked for ("show package dishes
        // pre-selected, then other catalogue dishes", not "show only the
        // package's own picks with no browsing").
        var subResolved = resolveOwnDishes(subDishNames, catalogueIdFor(sub), sub, null, sec.id);
        if (subResolved.list.length === 0) return;
        pooled = pooled.concat(subResolved.list);
        subGroups = (subGroups || []).concat(subResolved.subGroups || [{ id: sub.id, name: sub.name, dishes: subResolved.list }]);
      });

      var list = pooled;

      // resolveOrSynth fills in any package dish name missing from the
      // (already search-filtered) catalogue pool by SYNTHESIZING a phantom
      // entry for it — right for a genuinely uncatalogued dish, wrong when
      // the real reason it's missing is that the search query filtered it
      // out. Without this, searching narrowed nothing within a section: none
      // of its OTHER dishes matched the catalogue pool either, and all got
      // synthesized back in regardless of the query.
      if (qLower) {
        var matchesQ = function(d){ return d.name.toLowerCase().includes(qLower) || (d.hindi || '').toLowerCase().includes(qLower); };
        list = list.filter(matchesQ);
        if (subGroups) {
          subGroups = subGroups.map(function(sg){ return { ...sg, dishes: sg.dishes.filter(matchesQ) }; }).filter(function(sg){ return sg.dishes.length > 0; });
          if (subGroups.length === 0) subGroups = null;
        }
      }

      if (list.length === 0) return;
      list.forEach(function(d){ consumed[d.name] = true; });
      // The package section's own id is meaningless to the catalogue; this is
      // the link the pill grouping (catalogueTree) reads.
      out.push({ id: sec.id, name: sec.name, icon: iconFor(sec.sop_category), catSectionId: (ownMatches && sec.catalogue_section_id) || null, dishes: list, subGroups: subGroups });
    });

    // Append every OTHER catalogue section — one not already shown via one of
    // THIS dept tab's own package-section pills above — as its own pill,
    // after the package's own pills, so the whole Dish Library catalogue is
    // always browsable here, not just via the separate catalogue-wide text
    // search. Reuses resolveOwnDishes with an empty `ownDishes` list (there's
    // no package-default dish list to pin or enforce here, just the catalogue
    // section's own real membership), so this is the exact same pooling/
    // subsectioning/search-filtering logic the package's own catalogue-linked
    // sections above already use — nothing new to get right twice. Placed
    // BEFORE the `out.length === 0` check below (not after) so a package with
    // literally zero sections for THIS dept tab still gets every catalogue
    // section that DOES belong to this dept, not a silent empty view just
    // because the package itself has nothing here.
    var catOnlyTop = (sections || []).filter(function(s){ return !s.parent_section_id && !coveredCatIds[s.id]; });
    catOnlyTop.sort(function(a, b){ return (a.sort_order || 0) - (b.sort_order || 0) || (a.name || '').localeCompare(b.name || ''); });
    catOnlyTop.forEach(function(s){
      var secDept = sectionSalesDeptMap[s.id] || 'kit';
      var subs = catSubsByParent[s.id] || [];
      // A subsection already covered by a package section's own direct link
      // (e.g. a package section linking straight to "Tandoori Snacks" rather
      // than its parent "Pass Around Snacks") must not be pooled a SECOND
      // time here under its parent's catalogue-only pill — caught by
      // adversarial review (the parent itself still correctly gets its own
      // pill for its OTHER, uncovered subsections/direct dishes).
      var matchingSubs = subs.filter(function(sub){ return (sub.sales_dept || secDept) === activeDept && !coveredCatIds[sub.id]; });
      var ownMatches = secDept === activeDept;
      if (!ownMatches && matchingSubs.length === 0) return;

      var pooled = [];
      var subGroupsForS = null;
      if (ownMatches) {
        // coveredCatIds here doubles as the "skip this subsection, a
        // different pill already owns it" set — see resolveOwnDishes's own
        // comment above for why its internal catSubs traversal needs this
        // too, not just the matchingSubs loop below.
        var own = resolveOwnDishes([], s.id, s, coveredCatIds);
        pooled = pooled.concat(own.list);
        if (own.subGroups) subGroupsForS = (subGroupsForS || []).concat(own.subGroups);
      }
      matchingSubs.forEach(function(sub){
        var subResolved = resolveOwnDishes([], sub.id, sub, coveredCatIds);
        if (subResolved.list.length === 0) return;
        pooled = pooled.concat(subResolved.list);
        subGroupsForS = (subGroupsForS || []).concat(subResolved.subGroups || [{ id: sub.id, name: sub.name, dishes: subResolved.list }]);
      });

      var listForS = pooled;
      if (qLower) {
        var matchesQ2 = function(d){ return d.name.toLowerCase().includes(qLower) || (d.hindi || '').toLowerCase().includes(qLower); };
        listForS = listForS.filter(matchesQ2);
        if (subGroupsForS) {
          subGroupsForS = subGroupsForS.map(function(sg){ return { ...sg, dishes: sg.dishes.filter(matchesQ2) }; }).filter(function(sg){ return sg.dishes.length > 0; });
          if (subGroupsForS.length === 0) subGroupsForS = null;
        }
      }
      if (listForS.length === 0) return;
      listForS.forEach(function(d){ consumed[d.name] = true; });
      out.push({ id: s.id, name: s.name, icon: iconFor(s.sop_category_hint), catSectionId: (ownMatches && s.id) || null, dishes: listForS, subGroups: subGroupsForS, isCatalogueOnly: true });
    });

    if (out.length === 0) return null;

    // "Extras" is itself a selectable placement pill (so a custom dish can be
    // explicitly tagged there instead of a real section), but it used to only
    // get built at the very end from whatever's left unconsumed. An override
    // tagged to '__extras__' ran BEFORE that existed, so it fell through to
    // newGroups and spawned a SECOND, colliding "Extras" pill (duplicate id —
    // one hid the other). Build it once, up front, so the override pass below
    // places straight into the same bucket leftovers use.
    var extrasGroup = { id: '__extras__', name: 'Extras', icon: '✨', dishes: [] };
    out.push(extrasGroup);

    // A custom dish (or a whole library section added ad hoc), tagged
    // per-proposal/per-event via sectionOverrides, points at a group/subGroup
    // id that may already exist above — place it there instead of leaving it
    // for Extras. A tag pointing at neither (a whole catalogue section added
    // ad hoc that isn't part of this package) gets its OWN new pill named
    // after that catalogue section, rather than silently falling into Extras.
    // A tag's target can be a package-section id, a catalogue section id, or
    // a catalogue subsection id — all three carry (or inherit) a sales_dept,
    // and a tag whose dept doesn't match the tab being viewed must be fully
    // skipped here (not just left unplaced), or it leaks into every OTHER
    // dept tab too as a stray pill labelled with its raw id.
    function deptForTargetId(rawId) {
      return resolveDeptForOverrideTarget(rawId, pkgSecs, sections);
    }

    // '__extras__' (an explicit "place in Extras" choice) and any other
    // target with no dept of its own carry no department info at all — fall
    // back to the dish's OWN native dept (visibleDishes is already scoped to
    // activeDept) so it only ever shows under the one tab it actually
    // belongs to, not every tab.
    var visibleDeptSet = {};
    visibleDishes.forEach(function(d){ visibleDeptSet[d.name] = true; });

    var newGroups = {}; // targetId -> group, built once, appended after
    // A dish can be natively pooled by its own package section (already
    // `consumed`) AND separately tagged, via sectionOverrides, to show under
    // one or more OTHER pills too (e.g. Steam Rice stays in Rice Factory —
    // that pooling above is untouched — but is ALSO tagged to an ad hoc
    // "Driver Food" pill). A tag is therefore purely ADDITIVE: it never
    // removes a dish from wherever it was naturally placed, it only ever
    // places it into MORE pills. This loop used to bail out immediately on
    // `consumed[name]` and so silently ignored a tag on any already-placed
    // dish — fixed by dropping that early return and instead letting each
    // of a (possibly multi-valued) tag's target ids add the dish into its
    // own pill, independently of whatever already-natural placement exists.
    Object.keys(sectionOverrides || {}).forEach(function(name){
      var targetIds = normalizeOverrideIds(sectionOverrides[name]);
      if (targetIds.length === 0) return;
      var d = byExact[name] || byLoose[(name || '').toLowerCase().trim()];
      if (!d) return; // not currently visible (filtered by search/diet/showAddons)
      var placedAny = false;
      targetIds.forEach(function(targetId){
        var targetDept = deptForTargetId(targetId);
        if (targetDept) {
          if (targetDept !== activeDept) return; // this tag belongs to a different department tab entirely
        } else if (!visibleDeptSet[name]) {
          return; // no dept info from the target itself — dish isn't native to this tab
        }
        var placed = out.some(function(g){
          if (g.subGroups) {
            var sg = g.subGroups.find(function(x){ return x.id === targetId; });
            if (sg) { if (sg.dishes.indexOf(d) === -1) sg.dishes = sg.dishes.concat([d]); return true; }
            if (g.id === targetId) {
              // Target IS this group, but it renders via subGroups only (a flat
              // g.dishes push would be invisible) — give it a shared "Other"
              // bucket, same id convention the pooling above already uses.
              var other = g.subGroups.find(function(x){ return x.id === g.id + '__unplaced'; });
              if (!other) { other = { id: g.id + '__unplaced', name: T2('Other'), dishes: [] }; g.subGroups.push(other); }
              if (other.dishes.indexOf(d) === -1) other.dishes = other.dishes.concat([d]);
              return true;
            }
            return false;
          }
          if (g.id === targetId) { if (g.dishes.indexOf(d) === -1) g.dishes = g.dishes.concat([d]); return true; }
          return false;
        });
        if (placed) { placedAny = true; return; }
        if (!newGroups[targetId]) {
          var opt = (catalogueSectionOptions || []).find(function(o){ return o.id === targetId; });
          // A whole catalogue section added ad hoc can itself have subsections;
          // pool the same subGroups shape the main package-section loop above
          // builds, bucketing each tagged dish by its own catalogue section_id,
          // instead of one flat unlabeled list.
          var subs = catSubsByParent[targetId] || [];
          var subGroupsNew = subs.length > 0
            ? subs.map(function(sub){ return { id: sub.id, name: sub.name, dishes: [] }; }).concat([{ id: targetId + '__unplaced', name: T2('Other'), dishes: [] }])
            : null;
          // targetId IS a catalogue section id here, so an ad-hoc section nests
          // under its library parent like any other.
          newGroups[targetId] = { id: targetId, name: opt ? opt.label.replace(/^—\s*/, '') : targetId, icon: '📚', catSectionId: targetId, dishes: [], subGroups: subGroupsNew, isAdHoc: true };
        }
        var ng = newGroups[targetId];
        if (ng.dishes.indexOf(d) === -1) ng.dishes.push(d);
        if (ng.subGroups) {
          var destSg = ng.subGroups.find(function(sg2){ return sg2.id === d.section_id; }) || ng.subGroups[ng.subGroups.length - 1];
          if (destSg.dishes.indexOf(d) === -1) destSg.dishes.push(d);
        }
        placedAny = true;
      });
      if (placedAny) consumed[name] = true;
    });
    Object.keys(newGroups).forEach(function(id){
      var g = newGroups[id];
      if (g.subGroups) { g.subGroups = g.subGroups.filter(function(sg){ return sg.dishes.length > 0; }); if (g.subGroups.length === 0) g.subGroups = null; }
      out.push(g);
    });

    // A dish tagged to a section in a DIFFERENT department (e.g. an
    // unclassified custom dish, natively visible here by default, but tagged
    // to a Fruits-dept section) already renders correctly under its tag's own
    // dept tab — it must not also leak into THIS dept's Extras just because
    // its fallback native dept happens to be the one showing.
    var leftover = visibleDishes.filter(function(d){
      if (consumed[d.name]) return false;
      var ovIds = normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]);
      var belongsElsewhere = ovIds.some(function(ovId){
        var ovDept = deptForTargetId(ovId);
        return ovDept && ovDept !== activeDept;
      });
      if (belongsElsewhere) return false;
      return true;
    });
    extrasGroup.dishes = extrasGroup.dishes.concat(leftover);
    if (extrasGroup.dishes.length === 0) out.splice(out.indexOf(extrasGroup), 1);
    return out;
  }, [templateInfo.name, visibleDishesAnyDept, catalogueBrowsePool, visibleDishes, activeDept, catSubsByParent, T2, sectionOverrides, catalogueSectionOptions, sections, searchQ, sectionSalesDeptMap]);

  // ── groupedByPlacements — the menu-placement rebuild's own grouping,
  // used ONLY when a caller passes real event_item_placements rows
  // (`params.placements`; Proposals never does, so its path above stays
  // completely untouched by everything below — see the session's plan
  // file, §4, for why this is a branch inside the one shared hook rather
  // than a second forked copy).
  //
  // Replaces groupedByPkgSection/groupedBySection's own pooling entirely:
  // a dish's checked state per pill is now a direct fact (does a placement
  // row exist for [dish, this exact catalogue section id]?), not a guess
  // re-derived from a package list + a JSON blob of tags/markers — so
  // there is no exclusion-marker convention here at all, no
  // dishOwnedBySections suppression (a package-owned dish is now always
  // ALSO browsable, unchecked, under any other real catalogue section it
  // belongs to — see this file's own dishOwnedBySections comment above for
  // the OLD behavior this replaces), and no "__unplaced"/"__extras__" id
  // shapes (a dish with zero placement rows is simply Extras).
  //
  // Every catalogue section tagged to the active dept renders as a pill —
  // not just ones the package happens to cover — ordered by the package's
  // own arrangement first, with any catalogue-only sections the package
  // doesn't use appended after in the catalogue's own sort order. A
  // catalogue subsection always renders nested inside its parent's pill,
  // never as its own standalone pill.
  var groupedByPlacements = useMemo(function(){
    var placements = params.placements;
    if (!placements) return null;

    // Reset the ad hoc "seen this session" memory whenever the event
    // itself changes — it must never leak from one event's builder into
    // another's.
    if (seenAdHocPlacementsRef.current.eventId !== eventId) {
      seenAdHocPlacementsRef.current = { eventId: eventId, pairs: {} };
    }
    var seenAdHocPairs = seenAdHocPlacementsRef.current.pairs;

    var placedIdsByDish = {};
    var placedNamesByCatId = {};
    placements.forEach(function(p){
      if (!p || !p.dish_name || !p.catalogue_section_id) return;
      (placedIdsByDish[p.dish_name] = placedIdsByDish[p.dish_name] || {})[p.catalogue_section_id] = true;
      (placedNamesByCatId[p.catalogue_section_id] = placedNamesByCatId[p.catalogue_section_id] || {})[p.dish_name] = true;
    });
    function isPlacedAt(dishName, catalogueSectionId) {
      var set = placedIdsByDish[dishName];
      return !!(set && set[catalogueSectionId]);
    }
    function anyPlacement(dishName) { return !!placedIdsByDish[dishName]; }

    var catByIdLocal = {};
    sections.forEach(function(s){ catByIdLocal[s.id] = s; });
    function catDeptFor(sectionId) {
      var s = catByIdLocal[sectionId];
      if (!s) return 'kit';
      if (s.sales_dept) return s.sales_dept;
      var parent = s.parent_section_id && catByIdLocal[s.parent_section_id];
      return (parent && parent.sales_dept) || 'kit';
    }
    var catByNameLocal = {};
    sections.forEach(function(s){
      var n = (s.name || '').toLowerCase().trim();
      if (n && !catByNameLocal[n]) catByNameLocal[n] = s.id;
    });
    function catalogueIdFor(secLike) {
      if (secLike.catalogue_section_id && catByIdLocal[secLike.catalogue_section_id]) return secLike.catalogue_section_id;
      return catByNameLocal[(secLike.name || '').toLowerCase().trim()] || null;
    }

    var pkgSecs = templateInfo.name ? (MENU_PACKAGE_SECTIONS[templateInfo.name] || []) : [];
    // catalogue id -> { name (the PACKAGE's own section/subsection name,
    // preferred over the catalogue's raw name — same precedent the FP
    // print uses, so the builder and the print never show two different
    // vocabularies for the same section), pkgOrder (this id's position in
    // the package's own arrangement), dishNames (its own native picks, for
    // pinning only — never a membership gate; see decision 5 above) }.
    var pkgInfoByCatId = {};
    var pkgTopOrder = []; // top-level catalogue ids, in the package's own order
    // Merges dishNames when 2+ package sections map to the SAME catalogue
    // id, rather than first-section-wins — matches EventMenuBuilderView.jsx's
    // own pkgCatalogueInfoByCatId `record()`, the print's own baseline. A
    // first-wins read here silently dropped a dish from this builder's own
    // "package-native, always pinned/not-ad-hoc" set whenever its OWN
    // native section was listed a second time under this id (e.g. two
    // differently-named package sections both resolving to one real
    // catalogue row).
    function recordPkgInfo(catId, name, dishes, order) {
      if (!catId) return;
      if (!pkgInfoByCatId[catId]) pkgInfoByCatId[catId] = { name: name, pkgOrder: order, dishNames: [] };
      (dishes || []).forEach(function(n){ if (n && pkgInfoByCatId[catId].dishNames.indexOf(n) === -1) pkgInfoByCatId[catId].dishNames.push(n); });
    }
    pkgSecs.forEach(function(sec, i){
      var topCatId = catalogueIdFor(sec);
      if (topCatId) {
        var isNewTop = !pkgInfoByCatId[topCatId];
        recordPkgInfo(topCatId, sec.name, sec.dishes, i);
        if (isNewTop) pkgTopOrder.push(topCatId);
      }
      (sec.subsections || []).forEach(function(sub, j){
        var subCatId = catalogueIdFor(sub);
        if (!subCatId) return;
        recordPkgInfo(subCatId, sub.name, sub.dishes, i * 1000 + j);
      });
    });

    var byExact = {}, byLoose = {};
    catalogueBrowsePool.forEach(function(d){
      byExact[d.name] = d;
      var k = (d.name || '').toLowerCase().trim();
      if (!byLoose[k]) byLoose[k] = d;
    });
    var byCatSectionIdLocal = {};
    catalogueBrowsePool.forEach(function(d){
      (d.section_ids || []).forEach(function(sid){
        if (!sid) return;
        if (!byCatSectionIdLocal[sid]) byCatSectionIdLocal[sid] = [];
        byCatSectionIdLocal[sid].push(d);
      });
    });

    function iconFor(sopCat) {
      if (!sopCat) return '🍽';
      var cat = (RECIPE_DB.cats || []).find(function(c){ return c.name === sopCat || c.id === sopCat; });
      return (cat && cat.icon) ? cat.icon : '🍽';
    }
    function sortOrderFor(d, sectionId) {
      if (d.section_sort && sectionId != null && d.section_sort[sectionId] != null) return d.section_sort[sectionId];
      return d.sort_in_section == null ? 999999 : d.sort_in_section;
    }
    // Diet filter / search query — reproduced here since groupedByPlacements
    // pools straight off catalogueBrowsePool, not off visibleDishes (whose
    // own dept-scoping comes from a dish's generic pinned/package dept, not
    // from the catalogue SECTION's own dept — the two can legitimately
    // disagree, decision 4, so intersecting with visibleDishes directly
    // would wrongly hide a dish this pill is correctly showing). A selected
    // dish (isSel) or one genuinely placed at THIS exact id (placedHere)
    // always bypasses the diet gate, same as visibleDishes' own isSel/
    // hasOverride bypass — but NOT the search query, matching visibleDishes
    // exactly: searching narrows even an already-selected dish out of view
    // if its name doesn't match.
    //
    // Deliberately NO "show add-ons only" gate here, unlike visibleDishes —
    // decisions 5 and 10 of this rebuild are that EVERY real catalogue dish
    // in this section is always browsable as a card here, checked or not,
    // full stop; "show add-ons only" narrowing a pill's own dish list down
    // to just its template/selected ones was the OLD model's way of hiding
    // the rest of the catalogue by default, which is exactly the gap this
    // rebuild exists to remove. A first version of this fix ported that
    // gate over unchanged — reported immediately: a catalogue-only section
    // with nothing yet selected in it vanished from the pill strip
    // entirely, and a mixed section (some dishes selected, most not) shrank
    // down to just its selected ones, both regressions from the pre-
    // placements behavior this same pill was already showing correctly.
    function passesFilters(d, isPlacedHere) {
      var isSel = !!selectedSet[d.name];
      var meta = salesMeta[d.name];
      var diet = dietForDish(d, meta);
      if (dietFilter !== 'all' && diet !== dietFilter && !isSel && !isPlacedHere) return false;
      var q = (searchQ || '').trim().toLowerCase();
      if (q && !d.name.toLowerCase().includes(q) && !(d.hindi || '').toLowerCase().includes(q)) return false;
      return true;
    }
    // Resolves ONE catalogue (sub)section's own dish list: every real
    // catalogue member (browsable regardless of placement — the whole
    // point of full-catalogue browsing), plus any package-native dish name
    // with no real catalogue counterpart at all (name mismatch, or a
    // custom dish never added to the library), synthesized the same way
    // groupedByPkgSection's own resolveOrSynth always has. Marks each dish
    // placedHere per THIS id specifically — a dish can be placedHere under
    // one pill and not another, independently.
    function dishesFor(catalogueSectionId, labelSec) {
      var real = (byCatSectionIdLocal[catalogueSectionId] || []).slice();
      var foundNames = {};
      real.forEach(function(d){ foundNames[d.name] = true; });
      var pkgNames = (pkgInfoByCatId[catalogueSectionId] && pkgInfoByCatId[catalogueSectionId].dishNames) || [];
      var synthesized = pkgNames.filter(function(n){ return n && !foundNames[n]; }).map(function(n){
        var match = byExact[n] || byLoose[(n || '').toLowerCase().trim()];
        if (match) return match;
        return { name: n, hindi: '', catId: 'other', catName: labelSec.name, catIcon: iconFor(labelSec.sop_category),
          image: '', notes: '', section_id: null, section_ids: [], sort_in_section: null };
      });
      // Ad hoc: a dish manually placed here (the "Add to section" picker)
      // with NO catalogue link ("real") and no package-native membership
      // ("pkgNames") for THIS specific id — e.g. a Chaat Station dish
      // manually also tagged into Phera Menu. Without this, the placement
      // row is real and the FP print already shows it correctly, but no
      // card ever rendered here to manage it, forcing a round trip back to
      // the dish's NATIVE section's own picker just to untick it. Reported
      // live: "Matra Kulcha (Purani Dilli)" (native to Chaat Station,
      // manually added to Phera Menu) never showed a card under Phera Menu
      // at all. Remembered in seenAdHocPairs (session-only, reset per
      // event, never written to the DB — see useMenuItemGrouping's own
      // top-level comment) so the card stays visible, unchecked, even
      // after its placement here is later removed: the user's own explicit
      // call was that "unselecting" it must read as unselecting, not as
      // the card vanishing.
      var pkgNameSet = {};
      pkgNames.forEach(function(n){ if (n) pkgNameSet[n] = true; });
      var adHocNameSet = {};
      Object.keys(placedNamesByCatId[catalogueSectionId] || {}).forEach(function(n){
        if (!foundNames[n] && !pkgNameSet[n]) adHocNameSet[n] = true;
      });
      var seenPrefix = catalogueSectionId + '::';
      Object.keys(seenAdHocPairs).forEach(function(key){
        if (key.indexOf(seenPrefix) !== 0) return;
        var n = key.slice(seenPrefix.length);
        if (!foundNames[n] && !pkgNameSet[n]) adHocNameSet[n] = true;
      });
      Object.keys(adHocNameSet).forEach(function(n){ seenAdHocPairs[seenPrefix + n] = true; });
      var adHoc = Object.keys(adHocNameSet).map(function(n){
        var match = allDishesByName[n] || byExact[n] || byLoose[(n || '').toLowerCase().trim()];
        var base = match || { name: n, hindi: '', catId: 'other', catName: labelSec.name, catIcon: iconFor(labelSec.sop_category),
          image: '', notes: '', section_id: null, section_ids: [], sort_in_section: null };
        return Object.assign({}, base, { adHoc: true });
      });
      var all = synthesized.concat(real).concat(adHoc).filter(function(d){
        return passesFilters(d, isPlacedAt(d.name, catalogueSectionId));
      });
      var pkgOrderIdx = {};
      pkgNames.forEach(function(n, i){ pkgOrderIdx[n] = i; });
      var pinned = [], rest = [];
      all.forEach(function(d){ (Object.prototype.hasOwnProperty.call(pkgOrderIdx, d.name) ? pinned : rest).push(d); });
      pinned.sort(function(a, b){ return pkgOrderIdx[a.name] - pkgOrderIdx[b.name]; });
      rest.sort(function(a, b){
        var sa = sortOrderFor(a, catalogueSectionId), sb = sortOrderFor(b, catalogueSectionId);
        if (sa !== sb) return sa - sb;
        return a.name.localeCompare(b.name);
      });
      return pinned.concat(rest).map(function(d){
        return Object.assign({}, d, {
          placedHere: isPlacedAt(d.name, catalogueSectionId),
          // True only when THIS section is the dish's real package home —
          // not just whether it's a package dish anywhere. Lets DishCard
          // (MenuBuilderView.jsx) show "Add-on" instead of "Included" for a
          // package dish checked under a section it doesn't natively
          // belong to (the print already calls this a "+" addition; the
          // card used to just say "Included" regardless, reading as if it
          // were always part of the package here).
          inPkgHere: Object.prototype.hasOwnProperty.call(pkgOrderIdx, d.name)
        });
      });
    }

    var topSections = sections.filter(function(s){ return !s.parent_section_id && catDeptFor(s.id) === activeDept; });
    var topIds = [];
    var seenTop = {};
    pkgTopOrder.forEach(function(id){
      if (seenTop[id]) return;
      if (catDeptFor(id) !== activeDept) return; // this package section belongs to a different dept tab
      seenTop[id] = true;
      topIds.push(id);
    });
    topSections.slice().sort(function(a, b){ return (a.sort_order || 0) - (b.sort_order || 0) || (a.name || '').localeCompare(b.name || ''); })
      .forEach(function(s){ if (!seenTop[s.id]) { seenTop[s.id] = true; topIds.push(s.id); } });

    var out = [];
    topIds.forEach(function(topId){
      var topRow = catByIdLocal[topId];
      if (!topRow) return; // a package-only id that never resolved to a real catalogue row — nothing to render
      var label = pkgInfoByCatId[topId] || { name: topRow.name };
      var subs = (catSubsByParent[topId] || []).filter(function(sub){ return catDeptFor(sub.id) === activeDept; });

      var ownDishes = dishesFor(topId, topRow);
      var subGroups = null;
      var pooled = ownDishes.slice();
      if (subs.length > 0) {
        subGroups = [];
        if (ownDishes.length > 0) subGroups.push({ id: topId, name: label.name, dishes: ownDishes });
        subs.forEach(function(sub){
          var subLabel = pkgInfoByCatId[sub.id] || { name: sub.name };
          var subDishes = dishesFor(sub.id, sub);
          if (subDishes.length === 0) return;
          pooled = pooled.concat(subDishes);
          subGroups.push({ id: sub.id, name: subLabel.name, dishes: subDishes });
        });
        if (subGroups.length === 0) subGroups = null;
      }
      if (pooled.length === 0) return;
      out.push({ id: topId, name: label.name, icon: iconFor(topRow.sop_category_hint), catSectionId: topId, dishes: pooled, subGroups: subGroups });
    });

    // Extras: a selected dish with NO real placement anywhere (not just
    // none in this dept — a dish fully placed under a DIFFERENT dept's
    // section already renders correctly there and must not also leak into
    // this dept's Extras), whose own fallback dept resolves to this tab.
    //
    // `anyPlacement` alone is the right and sufficient guard here —
    // deliberately NOT also skipping a dish merely because it happens to
    // appear (unchecked, placedHere:false) as a browsable card in some
    // pill above. An earlier version of this function tracked a `consumed`
    // set for every dish rendered in ANY pill, checked/unchecked alike, and
    // used that (instead of anyPlacement) to gate Extras — caught by
    // adversarial review before this was ever wired to a real event: a
    // dish seeded through loadPackageDefaultItems/computePackageSwitchDiff
    // (neither of which creates a placement row) would silently vanish
    // from Extras and show ONLY as an unchecked browsable card elsewhere,
    // even though it's genuinely on the menu. A dish that DOES have a real
    // placement is still correctly excluded here, since anyPlacement(name)
    // is true for it and it already renders correctly (checked) in
    // whichever pill that placement belongs to.
    var extrasSearchQ = (searchQ || '').trim().toLowerCase();
    var extras = [];
    dishItems.forEach(function(item){
      var name = item.dish_name;
      if (anyPlacement(name)) return; // placed, just under a different dept's section (or this one, already rendered)
      var d = allDishesByName[name];
      var meta = salesMeta[name];
      var dept = pinnedDeptForDish(name) || (meta && meta.sales_dept) || DEFAULT_DEPT;
      if (dept !== activeDept) return;
      // The diet filter never hides Extras — every Extras card is already
      // genuinely selected, same bypass passesFilters gives any other
      // selected card above. The search box, though, narrows Extras too,
      // matching passesFilters' own search check having no such bypass —
      // searching is "find one specific dish," not "diet browsing," so an
      // unrelated selected dish correctly drops out of view.
      if (extrasSearchQ && !name.toLowerCase().includes(extrasSearchQ) && !((d && d.hindi) || '').toLowerCase().includes(extrasSearchQ)) return;
      extras.push(d || { name: name, hindi: '', catId: 'other', catName: 'Extras', catIcon: '⚠',
        image: '', notes: '', section_id: null, section_ids: [], sort_in_section: null, isPhantom: true });
    });
    if (extras.length > 0) {
      // placedHere: true here specifically means "checked" (this dish is
      // genuinely selected, event_items row and all) — there's no real
      // catalogue_section_id backing an Extras card, so toggling one off
      // means a full removal (toggleDishItem), never a scoped placement
      // delete; the UI wiring that calls toggleDishPlacement only ever
      // does so for a real pill's own catalogue section id, never '__extras__'.
      out.push({ id: '__extras__', name: 'Extras', icon: '✨', dishes: extras.map(function(d){ return Object.assign({}, d, { placedHere: true }); }) });
    }

    return out;
  // eslint-disable-next-line
  }, [params.placements, eventId, templateInfo.name, sections, catalogueBrowsePool, catSubsByParent, activeDept, dishItems, allDishesByName, salesMeta, dietFilter, searchQ, selectedSet]);

  var resolvedGrouping = groupedByPlacements || groupedByPkgSection || groupedBySection || groupedByCat;

  return {
    allDishes: allDishes,
    allDishesByName: allDishesByName,
    templateSet: templateSet,
    selectedSet: selectedSet,
    focSet: focSet,
    phantomDishes: phantomDishes,
    sectionSalesDeptMap: sectionSalesDeptMap,
    sectionAddonPriceMap: sectionAddonPriceMap,
    dishDeptMap: dishDeptMap,
    altGroupsByDept: altGroupsByDept,
    catSubsByParent: catSubsByParent,
    catalogueSectionOptions: catalogueSectionOptions,
    catalogueSectionGroups: catalogueSectionGroups,
    dishNameToPkgDept: dishNameToPkgDept,
    sectionOverrideDept: sectionOverrideDept,
    deptCounts: deptCounts,
    deptAddonTotal: deptAddonTotal,
    grandTotal: grandTotal,
    deptDishes: deptDishes,
    templateDishesInDept: templateDishesInDept,
    visibleDishes: visibleDishes,
    visibleDishesAnyDept: visibleDishesAnyDept,
    catalogueBrowsePool: catalogueBrowsePool,
    groupedByCat: groupedByCat,
    groupedBySection: groupedBySection,
    groupedByPkgSection: groupedByPkgSection,
    groupedByPlacements: groupedByPlacements,
    catalogueTree: catalogueTree,
    resolvedGrouping: resolvedGrouping,
  };
}
