// Ambria FnB — Menu Builder View (Sales)
// V70 Phase 3: Kitchen dept Items tab fully functional; other 6 depts placeholders.
// Place in: src/components/MenuBuilderView.jsx

import React, { useState, useEffect, useMemo } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS } from '../data/menuPackages.js';
import { detectPackageDiet } from '../utils/helpers.js';
import { RECIPE_DB, createCustomDishInLibrary, findRecipeForDish, isDishNoSopMarked } from '../data/recipeData.js';
import { resolveOverrideToCatalogueSectionId, normalizeOverrideIds, excludeMarkerFor } from '../lib/catalogueSection.js';
import { SALES_DEPTS, SALES_DEPT_MAP, ITEM_HAVING_DEPTS, DIET_TAGS, DEFAULT_DIET, DEFAULT_DEPT, DEPT_CONFIGS } from '../data/salesConfig.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import * as menuItemOps from '../lib/menuItemOps.js';
import { useMenuItemGrouping, dietForDish } from '../utils/useMenuItemGrouping.js';
import ConfigsPanel from './ConfigsPanel.jsx';
import MenuBuilderPreview from './MenuBuilderPreview.jsx';
import { K, type } from '../utils/theme.js';
import { ripple } from '../utils/ripple.js';
import { Icon } from './Icons.jsx';
import { KButton, KToast } from './KitchenUI.jsx';
import { SectionPillPicker } from './SectionPillPicker.jsx';
import { useIsMobile } from '../utils/useIsMobile.js';

export function MenuBuilderView({ proposal, onClose, lang = "en", currentUser = null }) {
  var T2 = function(s) { return T(s, lang); };
  var isMobile = useIsMobile();

  var [activeDept, setActiveDept]   = useState('kit');
  var [activeSubTab, setActiveSubTab] = useState('items'); // 'items' | 'configs' | 'total'
  var [showPreview, setShowPreview] = useState(false);
  // The live-total rail starts closed on every visit. It is a reference the
  // user reaches for now and then, not something they read while picking
  // dishes, and open by default it takes 232px off the grid permanently.
  var [railOpen, setRailOpen] = useState(false);
  var [dishItems, setDishItems]     = useState([]);        // proposal_items rows
  var [salesMeta, setSalesMeta]     = useState({});        // { [dish_name]: {diet_tag, sales_dept, sales_description, hero_image_url} }
  var [loading, setLoading]         = useState(true);
  var [seeding, setSeeding]         = useState(false);
  var [searchQ, setSearchQ]         = useState('');
  var [dietFilter, setDietFilter]   = useState('all');
  var [showAddons, setShowAddons]   = useState(false);
  // V87 — per-proposal { dish_name: sectionOrSubsectionId } tag, for a custom
  // dish added here to show up under a specific section/subsection pill
  // instead of just landing in Extras. Mirrors events.menu_section_overrides
  // (Build Menu) — carried over to the new event's own copy on conversion
  // (see ProposalsView.jsx convertToBooking).
  var [sectionOverrides, setSectionOverrides] = useState(proposal && proposal.menu_section_overrides || {});
  // One-time snapshot with nothing keyed on proposal.id to refresh it — see
  // the identical fix/comment in EventMenuBuilderView.jsx.
  useEffect(function(){
    setSectionOverrides((proposal && proposal.menu_section_overrides) || {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal && proposal.id]);

  // ── Per-active-dept capability flags ──
  var hasItems   = ITEM_HAVING_DEPTS.indexOf(activeDept) >= 0;
  // V77 — Kitchen never shows a Configs sub-tab, whatever sales_config_defs has for 'kit'.
  var hasConfigs = activeDept !== 'kit' && !!(DEPT_CONFIGS[activeDept] && DEPT_CONFIGS[activeDept].length > 0);

  // ── Template dishes: resolved from proposal.tier_package_id via live pkg id→name map ──
  // V71 — tier concept removed; diet is auto-detected from package name.
  // V74 — pkgVer bump forces re-fetch of id→name map and re-eval of templateInfo
  // whenever the Packages tab writes (fires 'ambria:menu-packages-refreshed').
  var [pkgIdToName, setPkgIdToName] = useState({});
  var [pkgVer, setPkgVer] = useState(0);
  // V76: whether the id→name map has resolved at least once. The seed-on-open
  // effect below MUST wait for this — otherwise it reads templateInfo.dishes on
  // the very first render (before this fetch resolves), sees an empty list, and
  // permanently marks the proposal as "initialized" with zero items seeded.
  var [pkgMapLoaded, setPkgMapLoaded] = useState(false);
  useEffect(function(){
    var h = function(){ setPkgVer(function(v){ return v + 1; }); };
    window.addEventListener('ambria:menu-packages-refreshed', h);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', h); };
  }, []);
  useEffect(function(){
    (async function(){
      try {
        var res = await supabase.from('menu_packages').select('id,name').eq('is_active', true);
        if (res.error) { console.warn('[MenuBuilder] pkg id map load failed:', res.error); return; }
        var m = {};
        (res.data || []).forEach(function(r){ m[r.id] = r.name; });
        setPkgIdToName(m);
      } catch(e){ console.warn('[MenuBuilder] pkg id map err:', e); }
      finally { setPkgMapLoaded(true); }
    })();
  }, [pkgVer]);
  var templateInfo = useMemo(function(){
    if (!proposal || !proposal.tier_package_id) return { name: null, dishes: [], diet: null };
    var name = pkgIdToName[proposal.tier_package_id] || null;
    if (!name) return { name: null, dishes: [], diet: null };
    return { name: name, dishes: MENU_PACKAGES[name] || [], diet: detectPackageDiet(name) };
  }, [proposal, pkgIdToName, pkgVer]);

  // A veg-base proposal has no business surfacing non-veg add-ons by default —
  // default the diet filter to 'veg' for one (still overridable via the
  // filter chips, e.g. to add a paid non-veg live counter to a veg wedding).
  // A non-veg proposal is NOT the mirror case — see the identical comment in
  // EventMenuBuilderView.jsx. Worse here specifically: this screen's diet
  // chips are currently commented out (see the "Diet chips — hidden, not
  // deleted" block below), so a non-veg package used to silently filter the
  // whole catalogue-linked browse pool down to just its non-veg dishes with
  // NO visible control left to switch it back to All.
  useEffect(function(){
    if (templateInfo.diet === 'veg') {
      setDietFilter('veg');
    }
  // eslint-disable-next-line
  }, [templateInfo.name]);

  // dishLibBump forces a re-read after addCustomDish adds a brand-new dish —
  // getAllDishes() reads DISH_MASTER, a plain in-memory object createCustomDish
  // mutates directly (not React state), so without this useMenuItemGrouping's
  // allDishes would keep serving the mount-time snapshot forever.
  var [dishLibBump, setDishLibBump] = useState(0);

  // ── V72/V73: dish_catalogue_sections (all depts) ──
  // Fetched once on mount. Each section may carry a sales_dept override that routes
  // its dishes to a specific Menu Builder sidebar tab. Null override defaults to 'kit'.
  var [sections, setSections] = useState([]);
  useEffect(function(){
    var cancelled = false;
    (async function(){
      try {
        var rows = await fetchAllRows(function(){
          return supabase.from('dish_catalogue_sections')
            .select('id, name, sort_order, sop_category_hint, sales_dept, dept, parent_section_id, addon_price_per_pax')
            .order('sort_order', { ascending: true });
        });
        if (!cancelled) setSections(rows || []);
      } catch (e) {
        console.warn('[MenuBuilder] sections load failed, falling back to cat grouping:', e);
      }
    })();
    return function(){ cancelled = true; };
  }, []);

  // V88 — bring in a chosen catalogue section (its own direct dishes plus, if
  // it's a parent, all of its subsections') as browsable, UNselected cards
  // under the chosen pill — the user picks which ones to actually add from
  // there, same as any other card (onToggle). Tagging alone (no proposal_items/
  // event_items insert) is what makes them show without being pre-checked —
  // see the sectionOverrides carve-out in visibleDishes/visibleDishesAnyDept.
  function addSectionFromLibrary(catSectionId, targetId) {
    var subIds = (catSubsByParent[catSectionId] || []).map(function(s){ return s.id; });
    return menuItemOps.addSectionFromLibrary(itemsOpsConfig, sectionOverrides, catSectionId, targetId, subIds, setSectionOverrides);
  }

  // Create a brand-new top-level dish_catalogue_sections row (not picked from
  // the existing list) so it also shows up in the Dish Library's own Sections
  // tab (DishSectionsEditor.jsx) going forward — not just tagged as an ad-hoc
  // pill for this one proposal the way addSectionFromLibrary's existing
  // sections are. dept:'kitchen' matches DishSectionsEditor's own section
  // inserts (the only dept its UI can browse today — others are disabled
  // stubs there); sales_dept:activeDept is what actually routes it to the
  // Menu Builder tab the admin is creating it from.
  async function createCustomSection(name) {
    var trimmed = (name || '').trim();
    if (!trimmed) throw new Error(T2('Section name is required'));
    var dupe = (sections || []).find(function(s){ return s.name && s.name.trim().toLowerCase() === trimmed.toLowerCase(); });
    if (dupe) throw new Error(T2('A section named') + ' "' + trimmed + '" ' + T2('already exists — pick it from the list above instead.'));
    var siblings = (sections || []).filter(function(s){ return !s.parent_section_id; });
    var maxSort = siblings.reduce(function(m, s){ return Math.max(m, s.sort_order || 0); }, 0);
    var res = await supabase.from('dish_catalogue_sections')
      .insert({ name: trimmed, dept: 'kitchen', sales_dept: activeDept, sort_order: maxSort + 10 })
      .select('*').single();
    if (res.error) throw res.error;
    var row = res.data;
    setSections(function(prev){ return [...(prev || []), row]; });
    return row;
  }

  // V88 — remove an ad-hoc pill (one created by "Add section from library",
  // not a real package section) from THIS proposal's menu builder: clears
  // every dish's tag pointing at it (and its subsection buckets), same
  // metadata-only operation as adding it. Nothing is deselected/deleted —
  // any dish also individually chosen keeps its proposal_items row, it just
  // falls back to wherever it naturally resolves once untagged.
  function removeAdHocSection(grp) {
    return menuItemOps.removeAdHocSection(itemsOpsConfig, sectionOverrides, grp, setSectionOverrides);
  }

  // ── Load sales_items_meta ──
  async function loadSalesMeta() {
    try {
      // fetchAllRows, not a plain .select('*') — see EventMenuBuilderView.jsx's
      // loadSalesMeta for why: this table scales with the dish catalogue and
      // would silently truncate at PostgREST's 1000-row cap otherwise.
      var rows = await fetchAllRows(function(){ return supabase.from('sales_items_meta').select('*'); });
      var m = {};
      (rows || []).forEach(function(r){
        m[r.dish_name] = {
          diet_tag:          r.diet_tag || DEFAULT_DIET,
          sales_dept:        r.sales_dept || DEFAULT_DEPT,
          sales_description: r.sales_description || '',
          hero_image_url:    r.hero_image_url || '',
        };
      });
      setSalesMeta(m);
    } catch (e) {
      console.error('[MenuBuilder] loadSalesMeta failed:', e);
      setSalesMeta({});
    }
  }

  // ── Load proposal_items ──
  async function loadItems() {
    if (!proposal || !proposal.id) return;
    try {
      var res = await supabase.from('proposal_items').select('*').eq('proposal_id', proposal.id);
      if (res.error) throw res.error;
      return res.data || [];
    } catch (e) {
      console.error('[MenuBuilder] loadItems failed:', e);
      return [];
    }
  }

  // ── First-open template seeder ──
  async function seedTemplateIfNeeded() {
    if (!proposal || !proposal.id) return [];
    // Refetch to make sure we have the current flag (proposals state can be stale)
    var propRes = await supabase.from('proposals').select('menu_initialized').eq('id', proposal.id).single();
    if (propRes.error) throw propRes.error;
    if (propRes.data.menu_initialized) return await loadItems(); // already seeded, just load

    // Load existing items to be safe
    var existing = await loadItems();
    if (existing.length > 0) {
      // Items already present — mark initialized and bail
      await supabase.from('proposals').update({ menu_initialized: true }).eq('id', proposal.id);
      return existing;
    }

    // No items yet + not initialized + template has dishes → seed
    if (templateInfo.dishes.length === 0) {
      // Nothing to seed (no template picked), still mark initialized so we don't retry
      await supabase.from('proposals').update({ menu_initialized: true }).eq('id', proposal.id);
      return [];
    }

    setSeeding(true);
    try {
      // Soup-Station-style "pick any 2-3 of these 8-10" sections never get
      // auto-seeded — see filterAutoSeedable's own comment.
      var seedDishes = await menuItemOps.filterAutoSeedable(templateInfo.dishes, templateInfo.name);
      var rows = seedDishes.map(function(d, i){
        return { proposal_id: proposal.id, dish_name: d, is_addon: false, ordering: i };
      });
      var ins = await supabase.from('proposal_items').insert(rows).select();
      if (ins.error) throw ins.error;
      await supabase.from('proposals').update({ menu_initialized: true }).eq('id', proposal.id);
      return ins.data || [];
    } finally {
      setSeeding(false);
    }
  }

  useEffect(function(){
    if (!pkgMapLoaded) return; // wait for templateInfo to reflect the real package before seeding decides there's nothing to seed
    var cancelled = false;
    async function boot(){
      setLoading(true);
      try {
        await loadSalesMeta();
        var items = await seedTemplateIfNeeded();
        if (!cancelled) setDishItems(items || []);
      } catch (e) {
        console.error('[MenuBuilder] boot failed:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    boot();
    return function(){ cancelled = true; };
  // eslint-disable-next-line
  }, [proposal && proposal.id, pkgMapLoaded]);

  // ── Realtime for proposal_items on this proposal ──
  useEffect(function(){
    if (!proposal || !proposal.id) return;
    var chan = supabase.channel('pitems_rt_' + proposal.id)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'proposal_items', filter: 'proposal_id=eq.' + proposal.id },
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
  }, [proposal && proposal.id]);

  // In-app notice instead of window.alert. The browser one is unstyled OS
  // chrome, it blocks the page until dismissed, and on a kiosk tablet it can be
  // suppressed entirely - so a failed save would vanish without a word.
  var [toast, setToast] = useState(null);
  function say(tone, title, body){ setToast({ tone: tone, title: title, body: body || '' }); }
  function sayFail(title, err){ say('danger', title, String((err && err.message) || err || '')); }

  // ── Selection lookups ──
  // Outsourced (vendor-supplied) dishes — carried into events.outsourced_dishes
  // when this proposal converts to a booking (see ProposalsView.jsx), so they
  // stay excluded from Kitchen Hub tracking and Store & Inventory ordering.
  var outsourcedSet = useMemo(function(){
    var s = {}; dishItems.forEach(function(x){ if (x.outsourced) s[x.dish_name] = true; }); return s;
  }, [dishItems]);
  async function toggleOutsourced(dishName) {
    var next = !outsourcedSet[dishName];
    setDishItems(function(prev){ return prev.map(function(x){ return x.dish_name === dishName ? { ...x, outsourced: next } : x; }); });
    try {
      var res = await supabase.from('proposal_items').update({ outsourced: next }).eq('proposal_id', proposal.id).eq('dish_name', dishName);
      if (res.error) throw res.error;
    } catch (e) {
      console.error('[MenuBuilder] toggleOutsourced failed:', e);
      setDishItems(function(prev){ return prev.map(function(x){ return x.dish_name === dishName ? { ...x, outsourced: !next } : x; }); });
      sayFail(T2('Could not update that dish'), e);
    }
  }

  // V90 — FOC (free of cost): an add-on dish a sales person waives the charge
  // on for this client. Only meaningful on add-ons — template dishes are
  // already covered by the package's own per-head budget.
  function toggleFoc(dishName) {
    return menuItemOps.toggleFocItem(itemsOpsConfig, dishItems, dishName, setDishItems);
  }

  // ── Toggle dish: insert or delete ──
  async function toggleDish(dishName) {
    try {
      await menuItemOps.toggleDishItem(itemsOpsConfig, dishItems, dishName, !!templateSet[dishName], setDishItems);
    } catch (e) {
      console.error('[MenuBuilder] toggle failed:', e);
      await loadItems().then(setDishItems);
      sayFail(T2('Could not update that dish'), e);
    }
  }

  // V87 — persist a dish's section/subsection tag for this proposal only.
  function saveSectionOverride(dishName, sectionId, clearMarkers) {
    return menuItemOps.saveSectionOverride(itemsOpsConfig, sectionOverrides, dishName, sectionId, setSectionOverrides, clearMarkers);
  }

  // V87 — add a brand-new dish: library entry + SOP stub (shared helper),
  // select it for this proposal, and tag which section/subsection pill it
  // shows under (this proposal only — never touches the shared package).
  async function addCustomDish(name, catId, sectionId, explicitCatalogueSectionId) {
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
      // addDishItem only calls its onOptimistic setter AFTER a successful
      // insert (see menuItemOps.js), so dishItems/setDishItems is never
      // touched here before a throw — nothing to revert on failure.
      await menuItemOps.addDishItem(itemsOpsConfig, dishItems, name, setDishItems);
      if (sectionId) await saveSectionOverride(name, sectionId);
      if (lib.masterError || lib.categoryError || lib.recipeError) {
        sayFail(T2('Dish added, but its library/SOP recipe entry did not fully save — check it in the Dish Library'), lib.recipeError || lib.categoryError || lib.masterError);
      }
    } catch (e) {
      console.error('[MenuBuilder] addCustomDish failed:', e);
      sayFail(T2('Could not add that dish'), e);
    }
  }

  // Same as addCustomDish, minus the library-creation step — for a dish the
  // chef picked from the existing library search instead of typing a new one.
  async function addExistingDish(name, sectionId) {
    try {
      await menuItemOps.addDishItem(itemsOpsConfig, dishItems, name, setDishItems);
      if (sectionId) await saveSectionOverride(name, sectionId);
    } catch (e) {
      console.error('[MenuBuilder] addExistingDish failed:', e);
      sayFail(T2('Could not add that dish'), e);
    }
  }

  // V76: manual re-seed — recovers proposals stuck with 0 selected because
  // seedTemplateIfNeeded's one-shot auto-seed fired before pkgMapLoaded resolved
  // (a pre-existing race, now fixed above, but already-affected proposals were
  // permanently marked menu_initialized with nothing seeded).
  //
  // RESETS the menu to exactly the package's defaults (user-requested change,
  // 2026-11-25) — removes anything selected that isn't part of that default
  // set (a custom add-on, or a dish individually picked from a no-auto-select
  // section/dish) and adds whatever's missing. Used to only ever ADD; confirms
  // first whenever anything would actually be removed (purely additive runs,
  // the common case, skip the confirm entirely, same ergonomics as before).
  async function loadPackageDefaults() {
    if (!proposal || !proposal.id || templateInfo.dishes.length === 0 || seeding) return;
    setSeeding(true);
    try {
      var seedDishes = await menuItemOps.filterAutoSeedable(templateInfo.dishes, templateInfo.name);
      var wantSet = {}; seedDishes.forEach(function(d){ wantSet[d] = true; });
      var toRemove = dishItems.filter(function(x){ return !wantSet[x.dish_name]; }).map(function(x){ return x.dish_name; });
      if (toRemove.length > 0) {
        var preview = toRemove.slice(0, 8).join(', ') + (toRemove.length > 8 ? '…' : '');
        if (!window.confirm(T2('Reset to package defaults? This removes') + ' ' + toRemove.length + ' ' + T2('dish(es) not in the package\'s default selection') + ': ' + preview)) return;
      }
      var result = await menuItemOps.loadPackageDefaultItems(itemsOpsConfig, dishItems, seedDishes, setDishItems);
      if (result.added.length === 0 && result.removed.length === 0) say('ok', T2('Nothing to load'), T2('Menu already matches the package defaults.'));
    } catch (e) {
      console.error('[MenuBuilder] loadPackageDefaults failed:', e);
      sayFail(T2('Could not load the package defaults'), e);
    } finally {
      setSeeding(false);
    }
  }

  var itemsOpsConfig = {
    itemsTable: 'proposal_items', itemsFk: 'proposal_id', itemsFkValue: proposal.id,
    parentTable: 'proposals', parentIdValue: proposal.id, initializedColumn: 'menu_initialized',
  };

  var grouping = useMenuItemGrouping({
    dishItems: dishItems, templateInfo: templateInfo, sections: sections, sectionOverrides: sectionOverrides,
    activeDept: activeDept, dietFilter: dietFilter, searchQ: searchQ, showAddons: showAddons,
    salesMeta: salesMeta, dishLibBump: dishLibBump, pax: proposal && proposal.pax, T2: T2,
  });
  var allDishes = grouping.allDishes;
  var catSubsByParent = grouping.catSubsByParent;
  var catalogueSectionOptions = grouping.catalogueSectionOptions;
  var catalogueSectionGroups = grouping.catalogueSectionGroups;
  var templateSet = grouping.templateSet;
  var selectedSet = grouping.selectedSet;
  var focSet = grouping.focSet;
  var deptCounts = grouping.deptCounts;
  var deptAddonTotal = grouping.deptAddonTotal;
  var grandTotal = grouping.grandTotal;
  var deptDishes = grouping.deptDishes;
  var templateDishesInDept = grouping.templateDishesInDept;
  var visibleDishes = grouping.visibleDishes;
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
  // their ordinary dept work, and every tab unlocks.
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

  // ── RENDER ──
  // V71 — diet chip replaces tier badge
  var dietMeta = templateInfo.diet
    ? {
        color: templateInfo.diet === 'nonveg' ? '#A52828' : '#2A7A48',
        bg:    templateInfo.diet === 'nonveg' ? '#FAE5E5' : '#E5F5EA',
        label: templateInfo.diet === 'nonveg' ? '🍗 Non-Veg' : '🥬 Veg',
      }
    : null;

  // Preview takes over the viewport when open
  if (showPreview) {
    return (
      <MenuBuilderPreview
        proposal={proposal}
        dishItems={dishItems}
        salesMeta={salesMeta}
        templateInfo={templateInfo}
        onClose={function(){ setShowPreview(false); }}
        lang={lang}
        currentUser={currentUser}
      />
    );
  }

  return (
    <div style={{ position: "relative", display: "flex", flexDirection: "column", height: "100%", background: K.shellBg, overflow: "hidden" }}>
      {/* This view takes over the whole window, so it sits outside the shell and
         gets none of its chrome - including the page artwork. Its own image, not
         the shell's: this screen is a full-bleed workspace and carries a warmer,
         larger-scale backdrop. Falls back to the shell artwork if it is missing,
         so the view never lands on a flat colour. BASE_URL, not a bare "/",
         because vite sets base:'/Fnbapp/'. */}
      <img src={`${import.meta.env.BASE_URL}menu-bg.webp`} alt="" aria-hidden="true" draggable="false"
        onError={function(e){
          var el = e.currentTarget;
          if (!el.dataset.step) { el.dataset.step = "png"; el.src = el.src.replace(/menu-bg.webp.*$/, "menu-bg.png"); return; }
          if (el.dataset.step === "png") { el.dataset.step = "shell"; el.src = el.src.replace(/menu-bg.png.*$/, "page-bg.webp"); return; }
          el.style.display = "none";
        }}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
          objectPosition: "center", opacity: K.pageBgOpacity, pointerEvents: "none", userSelect: "none", zIndex: 0 }} />
      {/* ── Top bar ──
          A plate, not a flat strip: this view takes over the whole window, so it
          has to carry its own identity the way the shell's header does. */}
      <div className="kh-plateart kh-rise" style={{ position: "relative", zIndex: 1, flexShrink: 0, margin: isMobile ? "8px 8px 0" : "12px 16px 0", padding: isMobile ? "11px 12px" : "13px 18px",
        borderRadius: 20, backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine,
        boxShadow: K.shadowCard, display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flex: 1, minWidth: isMobile ? 0 : 260 }}>
          <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, background: K.brandBg,
            border: "1px solid " + K.brandBorder, color: K.brand,
            display: isMobile ? "none" : "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="utensils" size={21} strokeWidth={1.8} />
          </span>
          <div style={{ minWidth: 0 }}>
            <button onClick={onClose} className="kh-btn kh-backbtn kh-rip" onPointerDown={ripple}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: K.rPill,
                background: "#FFFFFF", border: "1px solid " + K.cardWarmLine, color: K.textBody,
                fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: K.fontBody, whiteSpace: "nowrap" }}>
              <Icon name="chevronL" size={13} strokeWidth={2.1} />{T2("Back to proposals")}
            </button>
            {/* The "Menu for" eyebrow is gone. It worked when it sat on its own
                line directly above the name, labelling it; squeezed onto the
                back button's row to save height it stopped pointing at anything
                and just crowded the button. The name carries the plate on its
                own — the utensils tile and the meta row below already say what
                this screen is. type.pageTitle, because this IS the page title.
                700 rather than the scale value of 600: Cormorant is a light
                face, and at 600 on a plate this wide the name did not hold. */}
            <div style={{ ...type.pageTitle, fontSize: isMobile ? 19 : 28, fontWeight: 700, color: K.hdrTitle,
              marginTop: isMobile ? 2 : 8, overflowWrap: "anywhere" }}>
              {proposal.guest_name || T2("Untitled proposal")}
            </div>
            {/* Each fact is its own chip. The old line ran them together with
                dots, so the template name and the venue read as one string. */}
            <div style={{ display: "flex", alignItems: "center", gap: 11, marginTop: 7, flexWrap: "wrap", ...type.meta, color: K.hdrMeta }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Icon name="calendar" size={14} strokeWidth={1.9} />{proposal.event_type || T2("Event")}
              </span>
              <span style={{ color: K.textFaint }}>·</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Icon name="building" size={14} strokeWidth={1.9} />{proposal.venue || T2("Venue not set")}
              </span>
              {proposal.pax != null && (<>
                <span style={{ color: K.textFaint }}>·</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, color: K.hdrMetaStrong }}>
                  <Icon name="users" size={14} strokeWidth={1.9} />{proposal.pax} pax
                </span>
              </>)}
              {dietMeta && (<>
                <span style={{ color: K.textFaint }}>·</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700,
                  color: dietMeta.color || K.hdrMeta }}>
                  <Icon name="apple" size={14} strokeWidth={1.9} />{dietMeta.label}
                </span>
              </>)}
              {templateInfo.name && (<>
                <span style={{ color: K.textFaint }}>·</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Icon name="layers" size={14} strokeWidth={1.9} />{templateInfo.name}
                </span>
              </>)}
            </div>
          </div>
        </div>
        <KButton variant="brand" icon="eye" onClick={function(){ setShowPreview(true); }}
          disabled={dishItems.length === 0}
          title={dishItems.length === 0 ? T2("Add items first before previewing") : T2("Open client preview")}
          style={{ padding: "11px 20px", borderRadius: K.rPill, fontSize: 14, flexShrink: 0 }}>
          {T2("Preview Menu")}
        </KButton>
      </div>

      {/* ── Body: sidebar + main ── */}
      <div style={{ position: "relative", zIndex: 1, flex: 1, display: "flex", flexDirection: isMobile ? "column" : "row", overflow: "hidden", gap: isMobile ? 8 : 16, padding: isMobile ? "8px 8px 8px" : "14px 16px 16px", minHeight: 0 }}>
        {/* ── Dept picker — a vertical sidebar on desktop (room for the full
            label + count), a horizontally-scrollable chip row on mobile
            (switching department is a constant action while building a menu
            on-site, so this wants to stay a single tap away, not tucked
            behind a drawer the way an occasional-use nav would be). ── */}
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
                  onClick={function(){ if (tabLocked) return; setActiveDept(d.id); setActiveSubTab(deptHasItems ? 'items' : 'configs'); }}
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
        /* The artwork is a real image layer here, not the 20% wash the cards
            use. This panel is tall and narrow - the same shape the image was
            drawn for - so its leaves land in the corners where they belong
            instead of being cropped to a meaningless patch. overflow:hidden so
            the picture is clipped by the card's radius rather than squaring it. */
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
            var isFunctional   = deptHasItems || deptHasConfigs; // Phase 5A: kit/bev/bak/frt (items) + bev/svc (configs)
            var tabLocked = !canSwitchToDept(d.id);
            return (
              <button key={d.id} className={"kh-btn kh-deptbtn kh-rip" + (isActive ? " is-on" : "")} onPointerDown={ripple}
                title={tabLocked ? T2("Resolve the Options picks in Kitchen, Beverage & Bakery first") : undefined}
                onClick={function(){
                  if (tabLocked) return;
                  setActiveDept(d.id);
                  // Default to Items sub-tab if this dept has items, otherwise Configs
                  setActiveSubTab(deptHasItems ? 'items' : 'configs');
                }}
                style={{
                  position: "relative", zIndex: 1,
                  display: "flex", alignItems: "center", gap: 11, width: "100%",
                  padding: "10px 12px", marginBottom: 5, borderRadius: 13,
                  // Sage for the picked department, the same as a picked config
                  // row. The brand green is this app's chrome colour; used as a
                  // selection it reads almost black and puts a hard edge around
                  // something the user merely navigated to.
                  background: isActive ? K.sageSel : "transparent",
                  border: "1px solid " + (isActive ? K.sage : "transparent"),
                  color: isActive ? K.sageText : K.textBody,
                  ...type.rowTitle, fontWeight: isActive ? 700 : 600,
                  cursor: tabLocked ? "not-allowed" : "pointer", textAlign: "left", fontFamily: K.fontBody,
                  opacity: tabLocked ? 0.45 : (isFunctional ? 1 : 0.6),
                }}>
                {/* The department's own colour stays on the tile, where it reads
                    as a marker, rather than on the label, where it competes with
                    the text it is meant to identify. An icon, not an emoji: an
                    emoji renders differently on every OS, sits on its own
                    baseline, and cannot take the department colour. */}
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
              <div style={{ fontSize: 14 }}>{seeding ? T2("Seeding template dishes…") : T2("Loading menu builder…")}</div>
            </div>
          )}

          {!loading && (hasItems || hasConfigs) && (
            <div>
              <SubTabStrip
                T2={T2}
                activeSubTab={activeSubTab} setActiveSubTab={setActiveSubTab}
                hasItems={hasItems} hasConfigs={hasConfigs}
                totalSel={(deptCounts[activeDept] || {}).sel || 0}
              />

              {hasItems && activeSubTab === 'items' && (
                <ItemsTab
                  T2={T2}
                  currentUser={currentUser}
                  activeDept={activeDept}
                  searchQ={searchQ} setSearchQ={setSearchQ}
                  dietFilter={dietFilter} setDietFilter={setDietFilter}
                  showAddons={showAddons} setShowAddons={setShowAddons}
                  deptDishes={deptDishes}
                  visibleDishes={visibleDishes}
                  groupedByCat={groupedByPkgSection || groupedBySection || groupedByCat}
                  catalogueTree={catalogueTree}
                  templateSet={templateSet}
                  selectedSet={selectedSet}
                  outsourcedSet={outsourcedSet}
                  onToggleOutsourced={toggleOutsourced}
                  focSet={focSet}
                  onToggleFoc={toggleFoc}
                  salesMeta={salesMeta}
                  onToggle={toggleDish}
                  templateInfo={templateInfo}
                  templateDishesInDept={templateDishesInDept}
                  deptCounts={deptCounts[activeDept]}
                  onLoadDefaults={loadPackageDefaults}
                  seeding={seeding}
                  onAddCustomDish={addCustomDish}
                  onAddExistingDish={addExistingDish}
                  onRetagDish={saveSectionOverride}
                  sectionOverrides={sectionOverrides}
                  allDishes={allDishes}
                  catalogueSectionOptions={catalogueSectionOptions}
                  catalogueSectionGroups={catalogueSectionGroups}
                  onAddSectionFromLibrary={addSectionFromLibrary}
                  onCreateCustomSection={createCustomSection}
                  onRemoveSection={removeAdHocSection}
                  altGroupsForDept={altGroupsByDept[activeDept] || []}
                />
              )}

              {hasConfigs && activeSubTab === 'configs' && (
                <ConfigsPanel
                  proposal={proposal}
                  activeDept={activeDept}
                  lang={lang}
                />
              )}
            </div>
          )}

          {!loading && !hasItems && !hasConfigs && (
            <ComingSoonPlaceholder T2={T2} dept={SALES_DEPT_MAP[activeDept]} />
          )}
        </div>

        {/* ── V77: live totals — one always-visible per-dept count list (mirrors the
            left sidebar's badges), replacing the old per-tab "Total" sub-tab so
            sales don't have to click into every dept just to see what's picked.
            On mobile this collapses to a floating pill + full bottom sheet —
            the edge tab/232px rail pattern below has nowhere to go on a phone. ── */}
        {!isMobile && !railOpen && (
          // Closed: a slim tab on the right edge, label only.
          <button onClick={function(){ setRailOpen(true); }} className="kh-btn kh-rip" onPointerDown={ripple}
            title={T2("Show live total")}
            style={{ flexShrink: 0, alignSelf: "flex-start", width: 42, padding: "14px 0 16px",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 10,
              borderRadius: 16, backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine,
              boxShadow: K.shadowCard, cursor: "pointer", fontFamily: K.fontBody }}>
            <Icon name="chevronL" size={15} strokeWidth={2.2} />
            {/* Upright text in a 42px column would wrap to one letter a line.
                flexShrink 0 is load-bearing: turned on its side, the automatic
                minimum size of a flex item applies to its block axis, which is
                now horizontal — so its length is free to be squeezed, and the
                label was being clipped to "LIVE TOT". */}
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

      {/* ── Mobile live-total: floating pill + bottom sheet ── */}
      {isMobile && (
        <button onClick={function(){ setRailOpen(true); }} className="kh-rip" onPointerDown={ripple}
          style={{ position: "fixed", right: 14, bottom: 14, zIndex: 40, display: "flex", alignItems: "center", gap: 8,
            padding: "11px 16px", borderRadius: 999, backgroundColor: K.brand, color: "#FFFFFF",
            border: "none", boxShadow: K.shadowLift, cursor: "pointer", fontFamily: K.fontBody }}>
          <Icon name="chart" size={16} strokeWidth={2} />
          <span style={{ fontSize: 13, fontWeight: 700 }}>{grandTotal} {T2("items")}</span>
        </button>
      )}
      {isMobile && railOpen && (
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
      <KToast open={!!toast} toneName={toast && toast.tone} title={toast && toast.title}
        body={toast && toast.body} onClose={function(){ setToast(null); }} />
    </div>
  );
}

// Per-dept selected-count breakdown + grand total, shared by the desktop rail
// and the mobile bottom sheet so the two stay in sync with no duplicated markup.
function LiveTotalRows({ T2, deptCounts, deptAddonTotal, grandTotal }) {
  return (
    <>
      {SALES_DEPTS.map(function(d){
        var counts = deptCounts[d.id] || { sel: 0, total: 0 };
        var deptHasItems   = ITEM_HAVING_DEPTS.indexOf(d.id) >= 0;
        var deptHasConfigs = d.id !== 'kit' && !!(DEPT_CONFIGS[d.id] && DEPT_CONFIGS[d.id].length > 0);
        if (!deptHasItems && !deptHasConfigs) return null;
        var addon = deptAddonTotal[d.id] || 0;
        return (
          <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 2px" }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: d.color, flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: K.text,
              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
            {addon > 0 && <span style={{ fontSize: 11.5, fontWeight: 700, color: d.color }}>₹{addon}</span>}
            {/* A zero is deliberately faint: the eye should land on the
                departments that actually have something in them. */}
            <span style={{ fontSize: 14, fontWeight: 700, fontVariantNumeric: "tabular-nums",
              color: counts.sel > 0 ? K.hdrTitle : K.textFaint }}>{counts.sel}</span>
          </div>
        );
      })}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "13px 2px 4px", marginTop: 8,
        borderTop: "1px solid " + K.cardWarmLine }}>
        <span style={{ flex: 1, fontSize: 15, fontWeight: 700, color: K.hdrTitle }}>{T2("Total items")}</span>
        <span style={{ fontSize: 19, fontWeight: 800, color: K.hdrTitle, fontVariantNumeric: "tabular-nums" }}>
          {grandTotal}
        </span>
      </div>
      {(function(){
        var grandAddon = SALES_DEPTS.reduce(function(sum, d){ return sum + (deptAddonTotal[d.id] || 0); }, 0);
        if (grandAddon <= 0) return null;
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "2px 2px 4px" }}>
            <span style={{ flex: 1, fontSize: 12.5, fontWeight: 700, color: K.hdrMeta }}>{T2("Add-on total")}</span>
            <span style={{ fontSize: 15, fontWeight: 800, color: K.warn, fontVariantNumeric: "tabular-nums" }}>₹{grandAddon}</span>
          </div>
        );
      })()}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════
// ITEMS TAB — works for any item-having dept (kit/bev/bak/frt)
// ═══════════════════════════════════════════════════════════════
function ItemsTab({ T2, currentUser, activeDept, setActiveDept, searchQ, setSearchQ, showAddons, setShowAddons, deptDishes, visibleDishes, groupedByCat, catalogueTree, templateSet, selectedSet, outsourcedSet, onToggleOutsourced, focSet, onToggleFoc, salesMeta, onToggle, templateInfo, deptCounts, allDeptCounts, onLoadDefaults, seeding, onAddCustomDish, onAddExistingDish, onRetagDish, sectionOverrides, allDishes, catalogueSectionOptions, catalogueSectionGroups, onAddSectionFromLibrary, onCreateCustomSection, onRemoveSection, onRemoveWholeSection, altGroupsForDept, onTogglePlacement, placements }) {
  var isMobile = useIsMobile();
  // "Add dish" (free-text create) and "Add section" are the only two places
  // left that can create brand-new master catalogue data (a dish or a
  // section) by typo or near-duplicate — admin only, by request. Everyone
  // else still gets "Add to section" below, which only ever tags an EXISTING
  // catalogue dish into an extra section for this event; it can never create
  // a dish or touch the master catalogue.
  var isAdmin = !!(currentUser && currentUser.role === 'admin');
  var deptTotal = deptCounts ? deptCounts.total : 0;
  // Read only by the template summary bar, which is commented out further down.
  // Kept here rather than deleted so uncommenting that block is a single edit:
  //   var totalSel = deptCounts ? deptCounts.sel : 0;
  //   var templateCountInDept = templateDishesInDept ? templateDishesInDept.length : 0;   // also re-add the templateDishesInDept prop
  //   var addonsAvailable = Math.max(0, deptTotal - templateCountInDept);

  // V77 — section pills instead of one long stacked scroll: pick one section,
  // see only its dishes. A search query bypasses the pill filter (shows every
  // matching section) since the whole point of searching is to find something
  // regardless of where it lives.
  var [activeSectionId, setActiveSectionId] = useState(null);
  var isSearching = !!(searchQ || '').trim();

  // ── Catalogue-wide search ────────────────────────────────────────────────
  // With "Add dish" gone, searching is the only way left to find a dish that
  // isn't already part of this build — so while searching, look across the
  // WHOLE catalogue for this dept (deptDishes — every catalogue dish routed
  // here, package or no package), not just what's already selected/templated/
  // tagged (the normal grid only ever shows that narrower set). A match here
  // is, by definition, one the normal grid does NOT already show, so there's
  // no overlap to dedupe against.
  var catalogueMatches = useMemo(function(){
    if (!isSearching) return [];
    // Placements mode (decision 10): every real catalogue section already
    // renders as a pill, with every one of its own catalogue dishes
    // browsable there regardless of selection — the normal grid (now that
    // groupedByPlacements applies the same diet/search filtering
    // visibleDishes always has — NOT a showAddons gate, which this grouping
    // mode deliberately never applies at all, decisions 5/10) already
    // surfaces a search match inside its own pill. This whole panel existed
    // for the OLD model, where a section not yet explicitly "added" had no
    // pill to browse at all — that gap doesn't exist for events anymore, so
    // showing the same dish a SECOND time here would just be a confusing
    // duplicate, not a genuine "not shown anywhere else" catalogue find.
    if (onTogglePlacement) return [];
    var q = (searchQ || '').trim().toLowerCase();
    return (deptDishes || []).filter(function(d){
      if (templateSet[d.name] || selectedSet[d.name] || normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]).length > 0) return false;
      return d.name.toLowerCase().indexOf(q) !== -1 || (d.hindi || '').toLowerCase().indexOf(q) !== -1;
    });
  }, [isSearching, searchQ, deptDishes, templateSet, selectedSet, sectionOverrides, onTogglePlacement]);
  // Grouped by native catalogue section purely for a readable heading ("this
  // is where it actually lives") — these are NOT pills, nothing here is
  // clickable to open/close, just a label over a grid of cards.
  var catalogueMatchGroups = useMemo(function(){
    var bySec = {};
    catalogueMatches.forEach(function(d){
      var key = d.section_id || '__none__';
      if (!bySec[key]) bySec[key] = { id: key, dishes: [] };
      bySec[key].dishes.push(d);
    });
    return Object.keys(bySec).map(function(key){
      var grp = bySec[key];
      var opt = (catalogueSectionOptions || []).find(function(o){ return o.id === key; });
      grp.name = opt ? opt.label.replace(/^—\s*/, '') : T2('Uncategorized');
      return grp;
    });
  }, [catalogueMatches, catalogueSectionOptions]);
  // Picking a catalogue-wide match brings its real section in too (same
  // "Add section from library" action the button below triggers — idempotent,
  // so this is harmless even if that section is somehow already present),
  // THEN selects the dish — it never lands selected with no pill to show
  // under. A dish with no catalogue section at all (section_id null) just
  // gets selected straight into Extras, same as any other unsectioned dish.
  async function addFromCatalogueSearch(d){
    try {
      if (d.section_id && onAddSectionFromLibrary) {
        // EventMenuBuilderView's own addSectionFromLibrary returns
        // { blocked: true } when the Function Plan is locked (already
        // alerting the user there) — bail instead of also calling onToggle,
        // which would independently hit the same lock and alert a second
        // time for one click. Caught by adversarial review.
        var res = await onAddSectionFromLibrary(d.section_id, d.section_id);
        if (res && res.blocked) return;
      }
      onToggle(d.name);
    } catch (e) {
      sayFail(T2('Could not add that dish'), e);
    }
  }

  // ── Either-or ("alternative group") pairs ───────────────────────────────
  // dishes_master.alt_group (per-package overridable via DishMappingModal's
  // "Alternative group" field — e.g. "Steam Rice" and "Jeera Rice" both
  // tagged "rice") marks dishes that are really ONE choice, not two separate
  // add-ons. Surfaced as its own pill, ahead of the normal section pills, so
  // the team picks one before touching the rest of this dept's menu.
  // Computed once, for every dept at once, by useMenuItemGrouping.js's
  // altGroupsByDept — the parent passes down just this dept's own slice as
  // altGroupsForDept, so the cross-dept Kitchen/Beverage/Bakery gate (same
  // parent) and this dept's own picker below always agree on what's pending,
  // instead of two independent computations that could disagree (e.g. over
  // a diet filter or search query narrowing one of them but not the other).
  var altGroups = altGroupsForDept || [];
  var pendingAltGroups = useMemo(function () {
    return altGroups.filter(function (g) { return !g.resolved; });
  }, [altGroups]);
  var gated = pendingAltGroups.length > 0;
  var [activeAltGroupId, setActiveAltGroupId] = useState(null);
  var pendingAltGroupIds = pendingAltGroups.map(function (g) { return g.id; }).join(',');
  useEffect(function () {
    if (!gated) { setActiveAltGroupId(null); return; }
    var stillPending = pendingAltGroups.some(function (g) { return g.id === activeAltGroupId; });
    if (!stillPending) setActiveAltGroupId(pendingAltGroups[0].id);
  // eslint-disable-next-line
  }, [gated, pendingAltGroupIds]);
  var activeAltGroup = altGroups.find(function (g) { return g.id === activeAltGroupId; }) || null;
  // Render-time fallback, not a re-derivation of activeAltGroupId: the
  // correcting effect above only runs after commit, so a render that just
  // flipped `gated` to true (e.g. the dish that resolved a pending pair was
  // just unticked from its own native section, not from the pill itself)
  // would otherwise show the normal grid for one frame with no pills to
  // navigate away from it — caught by adversarial review. Falling back to
  // pendingAltGroups[0] directly whenever gated means the grid is always
  // correct in the SAME render gated becomes true, with no gap to self-heal.
  var displayAltGroup = gated ? pendingAltGroups[0] : activeAltGroup;

  // ── Drop a section whose dishes are all in a bigger one ──────────────
  // A package can carry both a parent section and one of its children as
  // separate rows — "Luxury Veg" lists "Pre Dining Live" AND "Labenese
  // Section", while the catalogue files Lebanses under Pre Dining Live. The
  // parent pill then pulls in the child's dishes as a subgroup and the child
  // renders its own pill beside it, showing the same six dishes twice.
  //
  // The test is "this section is already on the page as somebody's SUBSECTION",
  // not "its dishes happen to appear elsewhere". Plain set containment looked
  // right and was not: a one-dish section like Mineral Water is swallowed by
  // any larger section that happens to carry that dish, and it would have
  // vanished even though nothing lists it as a child.
  var dedupedGroups = useMemo(function(){
    var all = groupedByCat || [];
    var namesOf = function(list){
      var s = {};
      (list || []).forEach(function(d){ s[d.name] = d; }); // stores the dish object (still truthy wherever this was read as a boolean) so hasDeliberateDuplicate below can inspect it
      return s;
    };
    return all.filter(function(g, i){
      // An ad hoc pill (sectionOverrides-tagged — "Add section from library",
      // or a dish's extra multi-section tag) is a DELIBERATE duplicate: its
      // whole purpose is to also show a dish that's already reachable
      // elsewhere. The "redundant child section" test below exists for a
      // totally different, package-authoring-time case (two of the
      // PACKAGE'S OWN static sections nesting into one another) and would
      // otherwise swallow an ad hoc pill whenever its only dish happens to
      // live inside some other section's subGroup — exactly the case a
      // multi-tagged dish is meant to hit. Never drop one of these.
      if (g.isAdHoc) return true;
      var mine = namesOf(g.dishes);
      var count = Object.keys(mine).length;
      if (count === 0) return true;
      // A dish additively multi-section-tagged (sectionOverrides with 2+
      // target ids — see groupedBySection's own override merge, the fallback
      // path active whenever the package has no sections overlay) is a
      // DELIBERATE duplicate across groups, same reasoning as the isAdHoc
      // exemption above. Without this, a real catalogue section containing
      // ONLY such a dish looks "redundant" — 100% covered by whichever OTHER
      // section's subGroup the dish is also tagged into — and silently gets
      // dropped, even though it's one of the dish's genuine placements.
      // Reported: "Chaat Station" vanished entirely once its one dish was
      // ALSO tagged to "Amritsari Cuisine".
      //
      // A dish genuinely tagged into 2+ REAL catalogue sections (section_ids
      // — the Dish Library's multi-select section picker, or the Sections
      // tab, not a per-event sectionOverrides tag) is the exact same kind of
      // deliberate duplicate — useMenuItemGrouping.js's byCatSectionId/
      // groupedBySection now correctly pool it into every one of those real
      // sections, and this dedup pass has no way to tell that apart from the
      // package-authoring-mistake case it was built for. Reported: "Haldi"
      // vanished once its only 2 dishes turned out to also be linked to
      // "Signature Dishes & Curries" in the catalogue.
      var hasDeliberateDuplicate = Object.keys(mine).some(function(n){
        if (normalizeOverrideIds(sectionOverrides && sectionOverrides[n]).length > 1) return true;
        var d = mine[n];
        if (d && d.adHoc) return true; // a placements-mode "Add to section" card — see useMenuItemGrouping.js's own dishesFor comment
        return !!(d && d.section_ids && d.section_ids.length > 1);
      });
      if (hasDeliberateDuplicate) return true;
      for (var j = 0; j < all.length; j++) {
        if (j === i) continue;
        var subs = all[j].subGroups || [];
        for (var k = 0; k < subs.length; k++) {
          var sub = namesOf(subs[k].dishes);
          // Covered by that subsection, so it is already reachable there.
          var covered = Object.keys(mine).every(function(n){ return !!sub[n]; });
          if (covered) return false;
        }
      }
      return true;
    });
  }, [groupedByCat, sectionOverrides]);
  useEffect(function(){
    var stillExists = dedupedGroups.some(function(g){ return g.id === activeSectionId; });
    if (!stillExists) setActiveSectionId(dedupedGroups.length > 0 ? dedupedGroups[0].id : null);
  // eslint-disable-next-line
  }, [activeDept, dedupedGroups.map(function(g){ return g.id; }).join(',')]);
  var visibleGroups = isSearching ? dedupedGroups : dedupedGroups.filter(function(g){ return g.id === activeSectionId; });

  // ── Two-level pills ───────────────────────────────────────────────────
  // Every section is resolved to its top-level Dish Library ancestor and the
  // ones sharing an ancestor pool into a single pill, so the strip is the
  // library's own tree rather than the package's flat list. Order is taken
  // from groupedByCat rather than re-sorted, so a parent appears where its
  // first child did and the strip does not reshuffle itself.
  var pillTree = useMemo(function(){
    var out = [], byTop = {};
    dedupedGroups.forEach(function(g){
      var top = catalogueTree ? catalogueTree.resolveTop(g.catSectionId, g.name) : null;
      // Not in the library at all — a hand-built package section, Extras, a
      // custom dish's bucket. It keeps its own pill rather than being guessed
      // into somebody else's.
      if (!top) { out.push({ key: g.id, name: g.name, icon: g.icon, children: [g] }); return; }
      var bucket = byTop[top.id];
      if (!bucket) {
        // The pill takes the icon of the first section that lands in it — the
        // library parent is usually not one of the package's own sections, so
        // there is no row of its own to read one from.
        bucket = byTop[top.id] = { key: 'p:' + top.id, name: top.name, icon: g.icon, children: [] };
        out.push(bucket);
      }
      bucket.children.push(g);
    });
    // A pill that collected exactly one section grouped nothing, so it keeps
    // that section's own name: the package calls it "Chatori Chaat", and with
    // no second row to explain itself a pill reading "Chaat Station" would just
    // look like the wrong section. Once two or more land together, the library
    // name is what they have in common, so that becomes the label.
    out.forEach(function(p){
      if (p.children.length === 1) { p.name = p.children[0].name; p.icon = p.children[0].icon; }
    });
    return out;
  }, [dedupedGroups, catalogueTree]);

  var activeParent = useMemo(function(){
    return pillTree.find(function(p){
      return p.children.some(function(g){ return g.id === activeSectionId; });
    }) || null;
  }, [pillTree, activeSectionId]);

  // V87 — custom dish add, mirrors Build Menu's MenuEditor.jsx flow: pick an
  // SOP/recipe category (so it's classified from the start, not fuzzy-guessed
  // later) plus which section/subsection pill to place it in for THIS
  // proposal/event — flattened from whatever's currently grouped, so a
  // package-linked section's own subsections show up as pickable targets too.
  var [tabToast, setTabToast] = useState(null);
  function sayFail(title, err){ setTabToast({ tone: 'danger', title: title, body: String((err && err.message) || err || '') }); }
  var [pendingCustom, setPendingCustom] = useState(null); // { name, catId, sectionId } | null
  var [customSaving, setCustomSaving] = useState(false);
  // Tree form for SectionPillPicker: top-level pill first, its subsections
  // only shown once that pill is deliberately expanded. Built by merging
  // THIS menu's own active pills (groupedByCat, package-named where it has
  // one) with the FULL real catalogue tree (catalogueSectionGroups, already
  // correctly nested) for anything not active yet — never catalogueSectionOptions'
  // flat "— Name" list, which has no parent id to nest a subsection under and
  // used to surface every inactive subsection as its own same-row pill,
  // indistinguishable from a real top-level section (reported confusing).
  var placementGroups = useMemo(function(){
    var out = [];
    var topIdx = {};     // top-level id -> index in out
    var seenSubIds = {}; // subsection ids already represented somewhere
    var seenTopNames = {}; // by normalized TOP-LEVEL pill name
    function norm(s){ return (s || '').toLowerCase().trim(); }
    groupedByCat.forEach(function(g){
      var subs = (g.subGroups || []).map(function(sg){ seenSubIds[sg.id] = true; return { id: sg.id, name: sg.name }; });
      out.push({ id: g.id, name: g.name, subs: subs });
      topIdx[g.id] = out.length - 1; seenTopNames[norm(g.name)] = true;
    });
    // Merge in the rest of the real catalogue tree — every top-level section
    // this dept routes to, whether or not it already has a dish picked for
    // THIS menu. A subsection whose parent is already a pill above folds
    // into that pill's own subs (never duplicated, never flattened to a
    // same-row sibling); a section with nothing active yet is added as its
    // own new pill, carrying its real subsections nested, not flattened.
    //
    // Caught by a Fable audit ("duplicate-looking placement chips"): an
    // UNLINKED, hand-built package section sharing its NAME (not its id)
    // with a real catalogue section used to slip past the id check and get
    // offered as a SECOND, visually identical chip — picking either produced
    // the same place on the printed sheet (pkgCatalogueSectionIds' own
    // id-first/name-second seedFor already treats an unlinked top-level
    // section's name match as THE SAME catalogue section elsewhere in this
    // app), so the two chips were redundant, not a real choice. Name-fallback
    // applies ONLY to a TOP-LEVEL pill (seenTopNames) — its real subsections
    // still get folded into whichever pill already claims that name.
    (catalogueSectionGroups || []).forEach(function(cg){
      var extraSubs = (cg.subs || []).filter(function(s){ return !seenSubIds[s.id]; });
      var existingIdx = topIdx[cg.id];
      if (existingIdx == null && seenTopNames[norm(cg.name)]) {
        existingIdx = out.findIndex(function(o){ return norm(o.name) === norm(cg.name); });
      }
      if (existingIdx != null && existingIdx !== -1) {
        if (extraSubs.length > 0) {
          extraSubs.forEach(function(s){ seenSubIds[s.id] = true; });
          out[existingIdx] = { ...out[existingIdx], subs: out[existingIdx].subs.concat(extraSubs) };
        }
        return;
      }
      (cg.subs || []).forEach(function(s){ seenSubIds[s.id] = true; });
      out.push({ id: cg.id, name: cg.name, subs: cg.subs || [] });
      topIdx[cg.id] = out.length - 1; seenTopNames[norm(cg.name)] = true;
    });
    return out;
  }, [groupedByCat, catalogueSectionGroups]);
  // Search the dish library as the user types, so "add dish" reuses an
  // existing dish (and its recipe/ingredients) instead of silently creating a
  // near-duplicate — same mistake that caused the "Khao Soey"/"Khao Sucsey"
  // split earlier. An exact (case-insensitive) match switches the modal into
  // "existing dish" mode; anything else still falls through to create-new.
  var customQuery = (pendingCustom && pendingCustom.name || '').trim().toLowerCase();
  var nameSuggestions = useMemo(function(){
    if (!pendingCustom || customQuery.length < 2 || !allDishes) return [];
    return allDishes.filter(function(d){ return d.name.toLowerCase().includes(customQuery); }).slice(0, 8);
  // eslint-disable-next-line
  }, [customQuery, allDishes, !!pendingCustom]);
  var matchedExisting = useMemo(function(){
    if (!customQuery || !allDishes) return null;
    return allDishes.find(function(d){ return d.name.toLowerCase() === customQuery; }) || null;
  // eslint-disable-next-line
  }, [customQuery, allDishes]);
  // A dish can already be selected in this menu under its NATIVE catalogue
  // section (e.g. Steam Rice lives in Rice Factory) while ALSO needing to
  // show under a different pill for THIS event (e.g. Driver Food) — it's
  // still the same one dish/one prep, just tagged to show under more than
  // one pill. Searching for an already-selected dish here used to just
  // no-op (there was "nothing to add"); it now lets picking EXTRA Menu
  // sections below tag it into them too (never removes it from wherever
  // it's already naturally placed — see useMenuItemGrouping.js's
  // groupedByPkgSection for why a tag is purely additive).
  var alreadySelected = !!(matchedExisting && selectedSet[matchedExisting.name]);
  // An existing dish that already has a real catalogue section (its own
  // department, independent of whichever dept tab "Add dish" happened to be
  // opened from) must land there, full stop — "Place in this menu" below is
  // scoped to the CURRENT dept tab's own sections only (placementGroups),
  // so for a dish genuinely native to a different department (e.g. adding
  // "Assorted Pastries" — Bakery — while the Kitchen tab is open) it could
  // only ever offer a same-dept pill, silently creating a per-event section
  // override that permanently misrouted the dish to Kitchen instead of its
  // real home. Reported: a dish added "from the catalogue" kept showing
  // under the wrong department tab. A dish with no native section at all
  // (genuinely unassigned in the catalogue) still goes through the normal
  // picker below, same as a brand-new dish — there's nothing to default to.
  var matchedExistingHasNativeSection = !!(matchedExisting && matchedExisting.section_id);
  // Resets to whatever this dish is CURRENTLY extra-tagged to (if anything)
  // every time a newly-matched already-selected dish comes into view, so
  // reopening/re-searching always starts from the dish's real current state
  // — not from whatever the picker happened to show for the LAST dish typed.
  useEffect(function(){
    if (!pendingCustom || !alreadySelected || !matchedExisting) return;
    var current = onTogglePlacement
      ? visiblePlacementIdsFor(matchedExisting.name)
      : normalizeOverrideIds(sectionOverrides && sectionOverrides[matchedExisting.name]);
    setPendingCustom(function(p){ return (p && p.name.trim().toLowerCase() === customQuery) ? { ...p, extraTagIds: current, extraTagIdsInitial: current } : p; });
  // eslint-disable-next-line
  }, [matchedExisting && matchedExisting.name, alreadySelected]);
  async function confirmCustom(){
    if (!pendingCustom || !pendingCustom.name.trim() || customSaving) return;
    if (alreadySelected) {
      var nextIds = pendingCustom.extraTagIds || [];
      var hadAny = (pendingCustom.extraTagIdsInitial || []).length > 0;
      if (nextIds.length === 0 && !hadAny) { setPendingCustom(null); return; }
      if (!onTogglePlacement && !onRetagDish) { setPendingCustom(null); return; }
      setCustomSaving(true);
      try {
        if (onTogglePlacement) {
          await applyPlacementIdDiff(matchedExisting.name, nextIds, pendingCustom.extraTagIdsInitial);
        } else {
          await onRetagDish(matchedExisting.name, nextIds);
        }
        setPendingCustom(null);
      } catch (e) {
        sayFail(T2('Could not update that dish\'s sections'), e);
      } finally {
        setCustomSaving(false);
      }
      return;
    }
    setCustomSaving(true);
    try {
      if (matchedExisting && onAddExistingDish) {
        await onAddExistingDish(matchedExisting.name, matchedExistingHasNativeSection ? null : (pendingCustom.sectionId || null));
      } else {
        await onAddCustomDish(pendingCustom.name.trim(), pendingCustom.catId || null, pendingCustom.sectionId || null, pendingCustom.catalogueSectionId || null);
      }
      setPendingCustom(null);
    } catch (e) {
      sayFail(T2('Could not add that dish'), e);
    } finally {
      setCustomSaving(false);
    }
  }

  // "Add to section" — a lighter, non-admin-safe sibling of the "Add dish"
  // modal above: fixed to one EXISTING catalogue dish (no editable name
  // field, so it can never slide into create-a-new-dish), picked straight
  // off that dish's own card instead of re-typing its name into search.
  // Already selected in this menu → purely additive retag (onRetagDish),
  // same as "Also show under these sections" above. Not yet selected →
  // selects it AND tags it in one step (onAddExistingDish, which already
  // accepts an array — see saveSectionOverride's canonicalization), never
  // touching dish_section_links/the master catalogue either way.
  var [pendingTag, setPendingTag] = useState(null); // { name, ids, initialIds, isSel } | null
  var [tagSaving, setTagSaving] = useState(false);
  function openAddToSection(d){
    var isSelNow = !!selectedSet[d.name];
    var current = onTogglePlacement
      ? (isSelNow ? visiblePlacementIdsFor(d.name) : [])
      : (isSelNow ? normalizeOverrideIds(sectionOverrides && sectionOverrides[d.name]) : []);
    setPendingTag({ name: d.name, ids: current, initialIds: current, isSel: isSelNow });
  }
  async function confirmTag(){
    if (!pendingTag || tagSaving) return;
    var ids = pendingTag.ids || [];
    var hadAny = (pendingTag.initialIds || []).length > 0;
    if (ids.length === 0 && !hadAny) { setPendingTag(null); return; }
    setTagSaving(true);
    try {
      if (onTogglePlacement) {
        await applyPlacementIdDiff(pendingTag.name, ids, pendingTag.initialIds);
      } else if (pendingTag.isSel) {
        if (onRetagDish) await onRetagDish(pendingTag.name, ids);
      } else {
        if (onAddExistingDish) await onAddExistingDish(pendingTag.name, ids);
      }
      setPendingTag(null);
    } catch (e) {
      sayFail(T2('Could not update that dish\'s sections'), e);
    } finally {
      setTagSaving(false);
    }
  }

  // A tag pointing straight at a top-level package section that itself has
  // subGroups can't render as a flat dish push there (invisible once
  // subGroups exist — see the subGroups/grp.dishes JSX branch below), so
  // useMenuItemGrouping.js's groupedByPkgSection places it into a synthesized
  // "<id>__unplaced" Other bucket instead — the RENDERED section id carries
  // a suffix the STORED override value never has (it's always the bare
  // section id). Matches the same stripping convention catalogueSection.js's
  // own stripUnplaced already uses for resolving these ids elsewhere. Caught
  // by adversarial review: without this, "Remove from here" silently never
  // appeared on exactly this placement shape.
  function stripUnplacedSuffix(id) {
    var i = (id || '').indexOf('__unplaced');
    return i >= 0 ? id.slice(0, i) : id;
  }
  // Removes a dish from exactly ONE of the sections it's showing under,
  // leaving every other placement alone — the per-card counterpart to "Add
  // to section"'s multi-select. The dish's own checkbox is a single shared
  // on/off for the WHOLE dish; using it here used to deselect it everywhere
  // it was tagged or natively placed, not just the section being looked at
  // (reported).
  //
  // Two different placement shapes need two different storage moves, both
  // written to the same sectionOverrides[name] array:
  //  - an existing additive TAG (plain id in the array — "Add to section"'s
  //    doing) is simply removed; nothing else about the dish changes.
  //  - a NATIVE placement (package-default, or genuinely linked via the
  //    catalogue, now that the whole catalogue is browsable here) has no tag
  //    to remove; that's shared/permanent data, so this one event instead
  //    records a per-event EXCLUSION marker (catalogueSection.js's
  //    excludeMarkerFor) asking the grouping to stop pooling the dish there,
  //    without touching the catalogue/package or any other event.
  function removeDishFromThisSection(name, targetId) {
    var realId = stripUnplacedSuffix(targetId);
    // Placements mode: this button only ever renders when isAdHocRemovableFor
    // has already confirmed 2+ real placements exist, so this is always a
    // scoped delete of just this one — the same toggleDishPlacement every
    // pill click already uses, no marker, no merge-on-write.
    if (onTogglePlacement) { onTogglePlacement(name, realId); return; }
    var raw = sectionOverrides && sectionOverrides[name];
    var rawArr = Array.isArray(raw) ? raw.slice() : (raw ? [raw] : []);
    var next;
    if (rawArr.indexOf(realId) !== -1) {
      next = rawArr.filter(function(id){ return id !== realId; });
    } else {
      var marker = excludeMarkerFor(realId);
      next = rawArr.indexOf(marker) !== -1 ? rawArr : rawArr.concat([marker]);
    }
    if (onRetagDish) onRetagDish(name, next).catch(function(e){ sayFail(T2('Could not update that dish\'s sections'), e); });
  }
  // True only when this dish is showing under sectionId BECAUSE of an
  // explicit tag — never for its one native placement (which has nothing to
  // "remove from" without removing the dish outright). A single tag is
  // enough to qualify: a package-default dish natively pooled in one section
  // PLUS tagged to just one more (the common case — e.g. Golden Coin native
  // to Pass Around Snacks, additionally tagged to Assembly Menu) stores that
  // as a lone scalar override (saveSectionOverride collapses a 1-item array
  // down to one), not a 2+-element array — requiring 2+ targets here would
  // have missed exactly this case. Still gates the EXISTING, separate "✕
  // Remove from here" badge only — unrelated to smartToggle below, which
  // handles the generalized (native-or-tagged, any pill) case via the dish's
  // own checkbox instead.
  function isAdHocRemovableFor(name, sectionId) {
    if (onTogglePlacement) {
      var placedIds = visiblePlacementIdsFor(name);
      return placedIds.length > 1 && placedIds.indexOf(stripUnplacedSuffix(sectionId)) !== -1;
    }
    var ids = normalizeOverrideIds(sectionOverrides && sectionOverrides[name]);
    return ids.indexOf(stripUnplacedSuffix(sectionId)) !== -1;
  }

  // Every real (non-Extras) section/subGroup id this dish currently renders
  // under, in the ACTIVE department tab — the ids a DishCard is actually
  // keyed by in the JSX below (sub.id when nested, grp.id when flat), so
  // this lines up exactly with what removeDishFromThisSection expects.
  // Deliberately scoped to the current dept tab only, not a dish's
  // placements in OTHER departments (reachable only via an explicit
  // cross-dept "Add to section" tag) — unchecking such a dish still fully
  // removes it today, same as before this feature; a known, documented
  // narrowing, not a regression (baseline behavior for that case already
  // was a full removal regardless of other placements).
  // A placements-mode dish entry always carries a real placedHere boolean
  // (useMenuItemGrouping.js's groupedByPlacements), including for a merely
  // browsable, unchecked card — only placedHere===true is a genuine
  // placement there. The older, marker-based shape has no placedHere at
  // all; a card kept visible-but-excluded (excludedFromThis) isn't a real
  // placement there either, for the same reason the comment below explains.
  function isVisiblyPlacedCard(d) {
    return d.placedHere !== undefined ? !!d.placedHere : !d.excludedFromThis;
  }
  // Real, authoritative current placements — dish name -> array of
  // catalogue_section_id, straight off the live event_item_placements rows
  // (placements mode only; undefined otherwise). The grid (groupedByCat)
  // SHOULD always agree with this, but visiblePlacementIdsFor used to be
  // the ONLY signal available at all, computed purely from which cards
  // happened to be on screen — a dish placed at a catalogue id with no
  // card there (today fixed in useMenuItemGrouping.js's own dishesFor, but
  // worth not re-depending on grid completeness for correctness) was
  // invisible to it, silently seeding a picker/diff with the WRONG current
  // state. Since onTogglePlacement/toggleDishPlacement is a bare TOGGLE
  // (not an idempotent "set to this state"), any such mismatch doesn't
  // no-op — it inverts: a believed-missing id that's actually already
  // placed gets DELETED instead of added, and vice versa. Reading the real
  // rows here removes that entire class of risk at its root.
  var placementIdsByDishName = useMemo(function(){
    if (!placements) return null;
    var out = {};
    placements.forEach(function(p){
      if (!p || !p.dish_name || !p.catalogue_section_id) return;
      (out[p.dish_name] = out[p.dish_name] || []).push(p.catalogue_section_id);
    });
    return out;
  }, [placements]);
  function visiblePlacementIdsFor(name) {
    if (placementIdsByDishName) return (placementIdsByDishName[name] || []).slice();
    var ids = [];
    // A card kept visible-but-excluded (useMenuItemGrouping.js's
    // resolveOwnDishes, excludedFromThis) isn't a real placement — it's a
    // deliberately-unchecked "tap to restore" card for a placement already
    // excluded, not a second live spot the dish is showing selected under.
    // Counting it here would make removeDishFromThisSection think the dish
    // still has 2+ genuine placements after this was its last one.
    (groupedByCat || []).forEach(function(g){
      if (g.id === '__extras__') return;
      if (g.subGroups && g.subGroups.length > 0) {
        g.subGroups.forEach(function(sg){
          if ((sg.dishes || []).some(function(d){ return d.name === name && isVisiblyPlacedCard(d); })) ids.push(sg.id);
        });
      } else if ((g.dishes || []).some(function(d){ return d.name === name && isVisiblyPlacedCard(d); })) {
        ids.push(g.id);
      }
    });
    return ids;
  }
  // The menu-placement rebuild's own replacement for onRetagDish's multi-id
  // write: diffs a picker's before/after id sets and calls onTogglePlacement
  // once per CHANGED id — toggleDishPlacement itself already decides add /
  // scoped-remove / full-remove per id, so there's nothing left to resolve
  // here beyond which ids actually changed. Sequential, not parallel: each
  // call reads/writes the same dishItems/placements state the next one's
  // own stale-closure guard depends on.
  async function applyPlacementIdDiff(name, nextIds, initialIds) {
    var before = initialIds || [];
    var after = nextIds || [];
    var toAdd = after.filter(function(id){ return before.indexOf(id) === -1; });
    var toRemove = before.filter(function(id){ return after.indexOf(id) === -1; });
    // Re-checked against the REAL current placements (when available) right
    // before writing — toggleDishPlacement is a bare toggle, not an
    // idempotent "set to this state", so a toAdd id that's already placed
    // (or a toRemove id that's already gone) would silently do the OPPOSITE
    // of what this diff intends rather than a harmless no-op. `initialIds`
    // normally already reflects reality (visiblePlacementIdsFor), but this
    // is cheap insurance against it having gone stale between the picker
    // opening and this confirm.
    var realIds = placementIdsByDishName ? (placementIdsByDishName[name] || []) : null;
    if (realIds) {
      toAdd = toAdd.filter(function(id){ return realIds.indexOf(id) === -1; });
      toRemove = toRemove.filter(function(id){ return realIds.indexOf(id) !== -1; });
    }
    var changed = toAdd.concat(toRemove);
    for (var i = 0; i < changed.length; i++) { await onTogglePlacement(name, changed[i]); }
  }
  // Un-does removeDishFromThisSection's marker for exactly this one id —
  // tapping a card that's showing visible-but-excluded (see resolveOwnDishes's
  // excludedFromThis) re-includes the dish in THIS placement without
  // disturbing its other placement(s) or its selection anywhere else.
  function restoreDishToThisSection(name, targetId) {
    var realId = stripUnplacedSuffix(targetId);
    var raw = sectionOverrides && sectionOverrides[name];
    var rawArr = Array.isArray(raw) ? raw.slice() : (raw ? [raw] : []);
    var marker = excludeMarkerFor(realId);
    var next = rawArr.filter(function(id){ return id !== marker; });
    // saveSectionOverride's own merge always re-derives a dish's markers from
    // whatever's still live in storage (so an unrelated retag never loses one
    // another tab just set) — which means simply omitting the marker from
    // `next` isn't enough to actually clear it, since that same merge would
    // just read it back from the live row and re-write it unchanged. Pass
    // realId explicitly as the one marker allowed to drop this write.
    if (onRetagDish) onRetagDish(name, next, [realId]).catch(function(e){ sayFail(T2('Could not update that dish\'s sections'), e); });
  }
  // The actual deselect wiring: unchecking a dish that's visible under 2+
  // placements excludes it from just the one pill being looked at, leaving
  // it selected under the rest; unchecking its one and only placement (or
  // checking it on in the first place) behaves exactly as before. A card kept
  // visible-but-excluded (d.excludedFromThis) takes neither path — tapping it
  // restores this one placement instead.
  function smartToggle(d, sectionId) {
    var name = d.name;
    // Placements mode (Events, once wired) — d.placedHere is a direct,
    // per-card fact backed by a real event_item_placements row, not a
    // guess; a single call does everything the whole exclusion-marker
    // apparatus below exists to approximate (scoped removal, restoring an
    // unchecked-but-browsable card, adding a brand-new placement), with no
    // marker, no merge-on-write. '__extras__' has no real catalogue id to
    // scope by, so an Extras card always does a full toggle instead —
    // same `onToggle` every OTHER mode already falls through to.
    if (onTogglePlacement) {
      // No real catalogue id to scope by (an Extras card, or a caller like
      // the either-or picker below passing a dish's own, possibly-absent
      // d.section_id) — same full-dish toggle every other falsy-section
      // case already falls through to.
      if (!sectionId || sectionId === '__extras__') { onToggle(name); return; }
      onTogglePlacement(name, sectionId);
      return;
    }
    if (d.excludedFromThis) {
      restoreDishToThisSection(name, sectionId);
      return;
    }
    if (selectedSet[name] && visiblePlacementIdsFor(name).length > 1) {
      removeDishFromThisSection(name, sectionId);
      return;
    }
    onToggle(name);
  }

  // V87 — add a whole catalogue section (with its subsections) at once,
  // placed under whichever pill the user picks.
  var [pendingSection, setPendingSection] = useState(null); // { catSectionId, targetId, customName } | null
  var [sectionSaving, setSectionSaving] = useState(false);
  function openSectionModal(){
    setPendingSection({ catSectionId: '', targetId: '', customName: '' });
  }
  async function confirmAddSection(){
    if (!pendingSection || !pendingSection.catSectionId || !pendingSection.targetId || sectionSaving) return;
    setSectionSaving(true);
    try {
      await onAddSectionFromLibrary(pendingSection.catSectionId, pendingSection.targetId || null);
      setPendingSection(null);
    } catch (e) {
      sayFail(T2('Could not add that section'), e);
    } finally {
      setSectionSaving(false);
    }
  }

  // A brand-new section is always empty, so finishing here and leaving the
  // admin looking at a pill with nothing in it would just be a second click
  // away from the obvious next step — open "Add dish" pre-targeted at it.
  async function confirmCreateSection(){
    if (!pendingSection || !pendingSection.customName || !pendingSection.customName.trim() || sectionSaving || !onCreateCustomSection) return;
    setSectionSaving(true);
    try {
      var row = await onCreateCustomSection(pendingSection.customName.trim());
      // A null row means the caller already handled (and alerted on) a
      // reason not to proceed -- e.g. EventMenuBuilderView's locked-menu
      // guard, which shows its own message. Just close quietly, no second
      // error on top of that.
      if (!row) { setPendingSection(null); return; }
      await onAddSectionFromLibrary(row.id, row.id);
      setPendingSection(null);
      setPendingCustom({ name: '', catId: '', sectionId: row.id, catalogueSectionId: '' });
    } catch (e) {
      sayFail(T2('Could not create that section'), e);
    } finally {
      setSectionSaving(false);
    }
  }

  var deptMeta = SALES_DEPT_MAP[activeDept] || {};
  return (
    <div className="kh-leafwash" style={{ borderRadius: 20, backgroundColor: K.cardWarm,
      border: "1px solid " + K.cardWarmLine, boxShadow: K.shadowCard, padding: isMobile ? "14px 12px 14px" : "18px 20px 20px" }}>
      {/* Department header — says which department you are in and how much of it
          is picked, so the left rail is not the only place that answers it. */}
      <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 10 : 14, flexWrap: "wrap", marginBottom: isMobile ? 10 : 16 }}>
        {!isMobile && (
          <span style={{ color: K.sbGold, display: "flex", flexShrink: 0 }}>
            <Icon name="chefHat" size={26} strokeWidth={1.7} />
          </span>
        )}
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ ...type.sectionHead, fontSize: isMobile ? 17 : 21, color: K.hdrTitle }}>{deptMeta.name || T2("Department")}</span>
            <span style={{ fontSize: 12.5, fontWeight: 700, padding: "4px 11px", borderRadius: K.rPill,
              background: K.brandBg, border: "1px solid " + K.brandBorder, color: K.brandText, whiteSpace: "nowrap" }}>
              {deptTotal} {T2("items")}
            </span>
          </span>
          {!isMobile && (
            <span style={{ display: "block", fontSize: 13.5, color: K.hdrMeta, marginTop: 2 }}>
              {T2("Explore and select dishes for this department")}
            </span>
          )}
        </span>
        {/* Carries the marginLeft:auto that used to sit on the search field, so
            this whole group still pushes right as one block. Guarded on the
            template as well as the handler — without a package there are no
            defaults to load, and it used to live inside the package strip where
            that check was implicit. */}
        {!gated && templateInfo.name && onLoadDefaults && (
          <KButton size="sm" icon="refresh" onClick={onLoadDefaults} disabled={!!seeding}
            title={T2("Add any package dish not already selected — never removes or duplicates existing selections")}
            style={{ padding: "10px 15px", borderRadius: K.rPill, fontSize: 13, flexShrink: 0, marginLeft: isMobile ? 0 : "auto",
              background: "#FFFFFF", borderColor: K.sageBorder, color: K.sageText }}>
            {seeding ? T2("Loading…") : T2("Load defaults")}
          </KButton>
        )}
        {/* Sized to what a dish name needs, not to whatever is left over: at
            flex 1 it stretched across half the page for a field that takes a
            word or two. Full-width on mobile instead — one clear row, rather
            than wrapping mid-way between the buttons either side of it. */}
        {!gated && (
        <div style={{ position: "relative", flex: isMobile ? "1 1 100%" : "0 1 320px", minWidth: isMobile ? 0 : 190 }}>
          <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)",
            color: K.textFaint, display: "flex", pointerEvents: "none" }}>
            <Icon name="search" size={16} strokeWidth={1.9} />
          </span>
          <input value={searchQ} onChange={function(e){ setSearchQ(e.target.value); }}
            placeholder={T2("Search dishes…")}
            style={{ width: "100%", padding: "10px 14px 10px 40px", borderRadius: K.rPill,
              border: "1px solid " + K.cardWarmLine, fontSize: 13.5, color: K.text, background: "#FFFFFF",
              boxSizing: "border-box", fontFamily: K.fontBody, outline: "none" }} />
        </div>
        )}
        {/* "Add dish" was removed for a while (free-text create was how a
            typo or near-match silently became a brand-new catalogue entry
            instead of reusing the real one) in favor of the catalogue-wide
            search below the grid — but that only ever surfaces an EXISTING
            dish, and tucking a genuinely new one behind "Add section"'s own
            "create a section → opens Add Dish" side-effect left no direct,
            discoverable way to add one. Restored as its own button: opens
            the same pendingCustom modal directly (search-the-library-first,
            fall through to create-new), pre-targeted at whichever pill is
            active so a brand-new dish lands somewhere sensible by default.
            Hidden while an either-or pick is pending — "changing the menu
            further" is exactly what this does. */}
        {!gated && isAdmin && (
          <KButton size="sm" icon="plus" onClick={function(){ setPendingCustom({ name: '', catId: '', sectionId: activeSectionId || '', catalogueSectionId: '' }); }}
            style={{ padding: "10px 15px", borderRadius: K.rPill, fontSize: 13, flexShrink: 0, background: "#FFFFFF", borderColor: K.cardWarmLine }}>
            {T2("Add dish")}
          </KButton>
        )}
        {!gated && isAdmin && onAddSectionFromLibrary && (
          <KButton size="sm" icon="layers" onClick={openSectionModal}
            style={{ padding: "10px 15px", borderRadius: K.rPill, fontSize: 13, flexShrink: 0, background: "#FFFFFF", borderColor: K.cardWarmLine }}>
            {T2("Add section")}
          </KButton>
        )}

        {/* A switch, not a checkbox: it turns a view mode on and off, and the
            old bare checkbox read as one more filter to tick.
            It sits on this row now too — the filter bar it used to live on had
            nothing else left in it once the diet chips were hidden, so keeping
            it was a whole row of page height for one toggle.
            Hidden in placements mode (onTogglePlacement present) — decisions
            5/10 of the menu-placement rebuild make every catalogue dish in a
            section always browsable there regardless of this toggle, so it
            has nothing left to do for events; showing it anyway would just
            be a dead control that looks like it should narrow the grid and
            silently doesn't. */}
        {!gated && !onTogglePlacement && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: 9, cursor: "pointer", flexShrink: 0,
          fontSize: 13, fontWeight: 600, color: K.textBody }}>
          <input type="checkbox" checked={showAddons} onChange={function(e){ setShowAddons(e.target.checked); }}
            style={{ position: "absolute", opacity: 0, width: 0, height: 0 }} />
          <span style={{ width: 38, height: 22, borderRadius: K.rPill, flexShrink: 0, position: "relative",
            background: showAddons ? K.brand : K.lineStrong, transition: "background .16s ease" }}>
            <span style={{ position: "absolute", top: 3, left: showAddons ? 19 : 3, width: 16, height: 16,
              borderRadius: "50%", background: "#FFFFFF", transition: "left .16s ease",
              boxShadow: "0 1px 3px rgba(17,28,51,.28)" }} />
          </span>
          {T2("Show add-ons only")}
        </label>
        )}
      </div>

      {/* Diet chips — hidden, not deleted. The parent still owns dietFilter and
          it stays at 'all', so every dish keeps showing and the filtering code
          there is untouched. To bring these back, uncomment this block, wrap it
          in a row of its own, AND put `dietFilter, setDietFilter` back in the
          props above — they came out of the signature only because nothing
          reads them while the chips are hidden.
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <DietChip active={dietFilter === 'all'} onClick={function(){ setDietFilter('all'); }} color={K.brand} label={T2("All")} />
        {DIET_TAGS.map(function(dt){
          return <DietChip key={dt.id} active={dietFilter === dt.id} onClick={function(){ setDietFilter(dietFilter === dt.id ? 'all' : dt.id); }} color={dt.color} label={dt.label} />;
        })}
      </div>
      */}

      {/* Template summary bar (per-dept scoped counts) — hidden, not deleted.
          Three of the five things it showed are on the page already: the
          package name is in the header plate's meta row, the dept total is in
          the heading pill beside "Kitchen", and the selected count is in both
          the left rail and the Live total rail. Only "N template dishes" and
          "N add-ons available" were unique to it, and they did not justify the
          80px. Uncomment to bring it back — the three vars it reads are kept
          below for exactly that.
      {templateInfo.name && (
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "14px 16px", marginBottom: 16,
          borderRadius: 16, background: K.sageBg, border: "1px solid " + K.sageBorder, flexWrap: "wrap" }}>
          <span style={{ width: 52, height: 52, borderRadius: 14, flexShrink: 0, background: "#FFFFFF",
            border: "1px solid " + K.sageBorder, color: K.sage,
            display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="layers" size={23} strokeWidth={1.8} />
          </span>
          <span style={{ minWidth: 0, flex: "1 1 220px" }}>
            <span style={{ display: "block", fontSize: 15.5, fontWeight: 700, letterSpacing: "-0.2px", color: K.sageText }}>
              {templateInfo.name}
            </span>
            <span style={{ display: "block", fontSize: 13, color: K.sage, marginTop: 2 }}>
              {templateCountInDept} {T2("template dishes in this dept")} ({deptTotal} {T2("total")})
            </span>
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginLeft: "auto" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13.5, fontWeight: 600, color: K.ok }}>
              <Icon name="check" size={15} strokeWidth={2.2} />{totalSel} {T2("selected")}
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13.5, fontWeight: 600, color: K.sage }}>
              <Icon name="layers" size={15} strokeWidth={2} />{addonsAvailable} {T2("add-ons available")}
            </span>
          </span>
        </div>
      )}
      */}

      {/* Either-or pills — always first, ahead of the normal section pills.
          While any are unresolved, every other control in this dept is
          hidden (see the !gated guards above and below) so the team has to
          land on one of these before they can touch anything else. */}
      {altGroups.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          {gated && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", marginBottom: 10,
              borderRadius: 12, background: K.warnBg, border: "1px solid " + K.warnBorder, color: K.warn, fontSize: 13, fontWeight: 700 }}>
              <Icon name="alert" size={16} strokeWidth={2.1} />
              {pendingAltGroups.length === 1
                ? T2("Pick one before continuing:") + ' ' + pendingAltGroups[0].name
                : T2("Pick one for each of these before continuing")}
            </div>
          )}
          <div className="kh-thinscroll" style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
            {altGroups.map(function (g) {
              var isActive = activeAltGroupId === g.id;
              var isPending = !g.resolved;
              return (
                <button key={g.id} type="button"
                  onClick={function () { setActiveAltGroupId(isActive && !gated ? null : g.id); }}
                  className={"kh-secpill" + (isActive ? " is-on" : "")}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 7, whiteSpace: "nowrap", flexShrink: 0, fontFamily: K.fontBody,
                    padding: "11px 18px", borderRadius: 999, fontSize: 13, fontWeight: isActive ? 700 : 600,
                    background: isActive ? (isPending ? K.warn : K.brand) : "#FFFFFF",
                    color: isActive ? "#FFFFFF" : (isPending ? K.warn : K.textBody),
                    border: "1px solid " + (isActive ? (isPending ? K.warn : K.brand) : (isPending ? K.warnBorder : K.cardWarmLine)),
                    cursor: "pointer",
                  }}>
                  <Icon name={isPending ? "alert" : "check"} size={14} strokeWidth={2.2} />
                  {g.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Category groups */}
      {!gated && groupedByCat.length === 0 && (function(){
        // V74 — If empty on this dept but the user has selections elsewhere,
        // send them to the busiest dept so they don't feel lost. Otherwise
        // fall back to the standard filter / add-on hint.
        var elsewhere = (allDeptCounts ? SALES_DEPTS : []).filter(function(d){
          return d.id !== activeDept && ITEM_HAVING_DEPTS.indexOf(d.id) >= 0 && (allDeptCounts[d.id] || {}).sel > 0;
        }).sort(function(a, b){ return (allDeptCounts[b.id].sel || 0) - (allDeptCounts[a.id].sel || 0); });
        var top = elsewhere[0];
        var elsewhereTotal = elsewhere.reduce(function(n, d){ return n + (allDeptCounts[d.id].sel || 0); }, 0);
        return (
          // The old panel was built from the C palette - cool grey on a wine
          // accent - which is why an empty result looked like it belonged to a
          // different application than the cards it replaces.
          <div className="kh-cardart-sm" style={{ padding: "56px 24px", textAlign: "center",
            background: K.cardWarm, borderRadius: 20, border: "1px dashed " + K.cardWarmLine, boxShadow: K.shadowCard }}>
            <span style={{ width: 56, height: 56, borderRadius: 18, margin: "0 auto 14px",
              background: K.brandBg, border: "1px solid " + K.brandBorder, color: K.brand,
              display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name={top ? "layers" : "search"} size={24} strokeWidth={1.7} />
            </span>
            <div style={{ ...type.cardTitle, fontSize: 16, color: K.hdrTitle, marginBottom: 5 }}>
              {top ? T2("Nothing selected in this department") : T2("No dishes match")}
            </div>
            <div style={{ ...type.meta, color: K.hdrMeta }}>
              {top
                ? (elsewhereTotal + ' ' + T2("selected in") + ' ' + top.label + (elsewhere.length > 1 ? ' ' + T2("and others") : ''))
                : (!onTogglePlacement && !showAddons && templateInfo.name
                    ? T2("Enable Show add-ons to browse the full catalogue.")
                    : T2("Try clearing filters or search."))}
            </div>
            {top && setActiveDept && (
              <button onClick={function(){ setActiveDept(top.id); }} className="kh-btn kh-backbtn kh-rip" onPointerDown={ripple}
                style={{ display: "inline-flex", alignItems: "center", gap: 7, marginTop: 16, padding: "10px 18px",
                  borderRadius: K.rPill, background: "#FFFFFF", border: "1px solid " + K.cardWarmLine,
                  color: K.brandText, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: K.fontBody }}>
                {T2("Go to")} {top.label}<Icon name="chevronR" size={14} strokeWidth={2.2} />
              </button>
            )}
          </div>
        );
      })()}

      {/* Section pills — pick one section instead of scrolling through all of them.
          Hidden while searching, since search already spans every section.
          Hidden entirely while an either-or pick is pending (gated). */}
      {!gated && !isSearching && pillTree.length > 1 && (
        <div className="kh-thinscroll" style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4, marginBottom: 8 }}>
          {pillTree.map(function(p){
            var isActive = activeParent === p;
            var dishCount = p.children.reduce(function(n, g){ return n + g.dishes.length; }, 0);
            // isVisiblyPlacedCard, not a bare selectedSet lookup — selectedSet is
            // global (is this dish selected ANYWHERE on the event), so a dish
            // placed in a DIFFERENT section but merely browsable (unchecked)
            // here inflated this pill's own count.
            var selCount = p.children.reduce(function(n, g){
              return n + g.dishes.filter(isVisiblyPlacedCard).length;
            }, 0);
            // A pill with a single child IS that package-default section — it
            // never gets a second row to remove it from (second row only
            // renders when children.length > 1), so the removal affordance has
            // to live here instead for this, the common, case. A sole-child ad
            // hoc pill (a brand-new section with no subsections of its own, or
            // a dish's only extra multi-section tag) hits this exact same gap —
            // it never reaches the second row's own ad hoc removal button
            // either, so it needs the matching affordance here too.
            var soleGroup = p.children.length === 1 ? p.children[0] : null;
            var canRemoveWhole = !!(soleGroup && !soleGroup.isAdHoc && soleGroup.id !== '__extras__' && onRemoveWholeSection && selCount > 0);
            var canRemoveAdHoc = !!(soleGroup && soleGroup.isAdHoc && onRemoveSection);
            var hasRemoveBtn = canRemoveWhole || canRemoveAdHoc;
            return (
              <span key={p.key} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <button onClick={function(){ setActiveAltGroupId(null); setActiveSectionId(p.children[0].id); }}
                  className={"kh-secpill" + (isActive ? " is-on" : "")}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap", flexShrink: 0, fontFamily: K.fontBody,
                    padding: "11px 18px", borderRadius: hasRemoveBtn ? "999px 0 0 999px" : 999, fontSize: 13, fontWeight: isActive ? 700 : 600,
                    background: isActive ? K.brand : "#FFFFFF", color: isActive ? "#FFFFFF" : K.textBody,
                    border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderRight: hasRemoveBtn ? "none" : undefined, cursor: "pointer",
                  }}>
                  <span style={{ fontSize: 15, lineHeight: 1 }}>{p.icon}</span>{p.name}
                  <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", color: isActive ? "rgba(255,255,255,.85)" : K.textFaint }}>
                    {selCount > 0 ? selCount + "/" : ""}{dishCount}
                  </span>
                  {/* Says the pill opens into more without spelling out how many
                      — the second row answers that the moment it is clicked. */}
                  {p.children.length > 1 && (
                    <span style={{ fontSize: 11, opacity: .75 }}>▾</span>
                  )}
                </button>
                {canRemoveWhole && (
                  <button onClick={function(){ onRemoveWholeSection(soleGroup); }}
                    className="kh-secx"
                    title={T2("Remove this whole section's dishes from the menu")}
                    style={{
                      display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                      padding: "11px 12px", borderRadius: "0 999px 999px 0", fontSize: 12, fontWeight: 700, lineHeight: 1,
                      background: isActive ? K.brand : "#FFFFFF", color: isActive ? "rgba(255,255,255,.8)" : K.textFaint,
                      border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderLeft: "1px solid " + (isActive ? "rgba(255,255,255,0.4)" : C.border), cursor: "pointer",
                    }}>
                    ✕
                  </button>
                )}
                {canRemoveAdHoc && (
                  <button onClick={function(){ onRemoveSection(soleGroup); if (activeSectionId === soleGroup.id) setActiveSectionId(null); }}
                    className="kh-secx"
                    title={T2("Remove this ad-hoc section from this menu")}
                    style={{
                      display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                      padding: "11px 12px", borderRadius: "0 999px 999px 0", fontSize: 12, fontWeight: 700, lineHeight: 1,
                      background: isActive ? K.brand : "#FFFFFF", color: isActive ? "rgba(255,255,255,.8)" : K.textFaint,
                      border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderLeft: "1px solid " + (isActive ? "rgba(255,255,255,0.4)" : C.border), cursor: "pointer",
                    }}>
                    ✕
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Second row: the active parent's subsections. Only when there is more
          than one — a parent with a single child is already the pill above. */}
      {!gated && !isSearching && activeParent && activeParent.children.length > 1 && (
        <div className="kh-thinscroll" style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4, marginBottom: 16, paddingLeft: 14 }}>
          {activeParent.children.map(function(g){
            var isActive = g.id === activeSectionId;
            var selInSec = g.dishes.filter(isVisiblyPlacedCard).length; // see selCount's own comment above
            var isAdHocRemovable = g.isAdHoc && onRemoveSection;
            var isWholeRemovable = !g.isAdHoc && onRemoveWholeSection && g.id !== '__extras__' && selInSec > 0;
            var hasRemoveBtn = isAdHocRemovable || isWholeRemovable;
            return (
              <span key={g.id} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <button onClick={function(){ setActiveAltGroupId(null); setActiveSectionId(g.id); }}
                  className={"kh-secpill" + (isActive ? " is-on" : "")}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 8, whiteSpace: "nowrap", flexShrink: 0, fontFamily: K.fontBody,
                    padding: "11px 18px", borderRadius: hasRemoveBtn ? "999px 0 0 999px" : 999, fontSize: 13, fontWeight: isActive ? 700 : 600,
                    background: isActive ? K.brand : "#FFFFFF", color: isActive ? "#FFFFFF" : K.textBody,
                    border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderRight: hasRemoveBtn ? "none" : undefined, cursor: "pointer",
                  }}>
                  <span style={{ fontSize: 15, lineHeight: 1 }}>{g.icon}</span>{g.name} <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums", color: isActive ? "rgba(255,255,255,.85)" : K.textFaint }}>{selInSec > 0 ? selInSec + "/" : ""}{g.dishes.length}</span>
                </button>
                {isAdHocRemovable && (
                  <button onClick={function(){ onRemoveSection(g); if (activeSectionId === g.id) setActiveSectionId(null); }}
                    className="kh-secx"
                    title={T2("Remove this ad-hoc section from this menu")}
                    style={{
                      display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                      padding: "11px 12px", borderRadius: "0 999px 999px 0", fontSize: 12, fontWeight: 700, lineHeight: 1,
                      background: isActive ? K.brand : "#FFFFFF", color: isActive ? "rgba(255,255,255,.8)" : K.textFaint,
                      border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderLeft: "1px solid " + (isActive ? "rgba(255,255,255,0.4)" : C.border), cursor: "pointer",
                    }}>
                    ✕
                  </button>
                )}
                {isWholeRemovable && (
                  <button onClick={function(){ onRemoveWholeSection(g); if (activeSectionId === g.id) setActiveSectionId(null); }}
                    className="kh-secx"
                    title={T2("Remove this whole section's dishes from the menu")}
                    style={{
                      display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                      padding: "11px 12px", borderRadius: "0 999px 999px 0", fontSize: 12, fontWeight: 700, lineHeight: 1,
                      background: isActive ? K.brand : "#FFFFFF", color: isActive ? "rgba(255,255,255,.8)" : K.textFaint,
                      border: "1px solid " + (isActive ? K.brand : K.cardWarmLine), borderLeft: "1px solid " + (isActive ? "rgba(255,255,255,0.4)" : C.border), cursor: "pointer",
                    }}>
                    ✕
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
      {!gated && isSearching && groupedByCat.length > 1 && (
        <div style={{ fontSize: 11, color: C.muted, marginBottom: 10, fontStyle: "italic" }}>{T2("Showing matches across all sections")}</div>
      )}

      {/* An either-or pill (gated or voluntarily opened) replaces the normal
          grid with just its own dishes — same DishCard, same onToggle, so
          picking one is exactly like ticking any other dish. */}
      {displayAltGroup ? (
        <div style={{ marginBottom: 24 }}>
          <div style={{ ...type.label, fontSize: 11, color: K.hdrMeta, letterSpacing: 0.6, marginBottom: 10, padding: "0 2px" }}>
            {displayAltGroup.name} <span style={{ color: C.muted, fontWeight: 500, textTransform: "none", letterSpacing: 0 }}>· {displayAltGroup.dishes.length}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
            {displayAltGroup.dishes.map(function(d){
              // Placements mode: an either-or pick is just a selection like
              // any other — route it through smartToggle so it also gets a
              // real placement row at the dish's own native catalogue
              // section (d.section_id), same as picking it from its normal
              // pill would. Without this, a dish picked only from here kept
              // showing unchecked in its own catalogue pill, and printed as
              // "removed" against the package baseline (zero placements,
              // despite being genuinely selected) — reported against a real
              // test event. onTogglePlacement absent (Proposals) falls
              // through to the exact same onToggle this always called.
              return <DishCard key={d.name} d={d} templateSet={templateSet} selectedSet={selectedSet} outsourcedSet={outsourcedSet} onToggleOutsourced={onToggleOutsourced} focSet={focSet} onToggleFoc={onToggleFoc} salesMeta={salesMeta} onAddToSection={currentUser ? openAddToSection : undefined} onToggle={function(){ smartToggle(d, d.section_id); }} />;
            })}
          </div>
        </div>
      ) : visibleGroups.map(function(grp){
        // V86 — a package section linked to a catalogue section that itself has
        // subsections (e.g. Pass Around Snacks > Tandoori/Pan Asian/Continental)
        // renders each subsection as its own labeled cluster instead of one
        // flat grid, so sales can still tell what's what while browsing the
        // full pooled catalogue.
        if (grp.subGroups) {
          return (
            <div key={grp.id} style={{ marginBottom: 24 }}>
              <div style={{ ...type.label, fontSize: 11, color: K.hdrMeta, letterSpacing: 0.6, marginBottom: 10, padding: "0 2px" }}>
                {grp.icon} {grp.name} <span style={{ color: C.muted, fontWeight: 500, textTransform: "none", letterSpacing: 0 }}>· {grp.dishes.length}</span>
              </div>
              {grp.subGroups.map(function(sub){
                // isVisiblyPlacedCard, not a bare selectedSet lookup — selectedSet
                // is global (is this dish selected ANYWHERE on the event), so a
                // dish placed in a DIFFERENT section but merely browsable
                // (unchecked) here counted as "selected in this subsection" too.
                var selInSub = sub.dishes.filter(isVisiblyPlacedCard).length;
                return (
                  <div key={sub.id} style={{ marginBottom: 16, marginLeft: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: C.text, marginBottom: 8, padding: "0 2px" }}>
                      ↳ {sub.name} <span style={{ color: C.muted, fontWeight: 500 }}>· {selInSub > 0 ? selInSub + "/" : ""}{sub.dishes.length}</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
                      {sub.dishes.map(function(d){
                        return <DishCard key={d.name} d={d} templateSet={templateSet} selectedSet={selectedSet} outsourcedSet={outsourcedSet} onToggleOutsourced={onToggleOutsourced} focSet={focSet} onToggleFoc={onToggleFoc} salesMeta={salesMeta} onAddToSection={currentUser ? openAddToSection : undefined} onRemoveFromSection={isAdHocRemovableFor(d.name, sub.id) ? function(){ removeDishFromThisSection(d.name, sub.id); } : undefined} onToggle={function(){ smartToggle(d, sub.id); }} />;
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        }
        return (
          <div key={grp.id} style={{ marginBottom: 24 }}>
            <div style={{ ...type.label, fontSize: 11, color: K.hdrMeta, letterSpacing: 0.6, marginBottom: 10, padding: "0 2px" }}>
              {grp.icon} {grp.name} <span style={{ color: C.muted, fontWeight: 500, textTransform: "none", letterSpacing: 0 }}>· {grp.dishes.length}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
              {grp.dishes.map(function(d){
                return <DishCard key={d.name} d={d} templateSet={templateSet} selectedSet={selectedSet} outsourcedSet={outsourcedSet} onToggleOutsourced={onToggleOutsourced} focSet={focSet} onToggleFoc={onToggleFoc} salesMeta={salesMeta} onAddToSection={currentUser ? openAddToSection : undefined} onRemoveFromSection={isAdHocRemovableFor(d.name, grp.id) ? function(){ removeDishFromThisSection(d.name, grp.id); } : undefined} onToggle={function(){ smartToggle(d, grp.id); }} />;
              })}
            </div>
          </div>
        );
      })}

      {/* Whole-catalogue search results — only while actually searching, and
          only dishes not already shown above (anything already in this build
          shows via the normal grid, which already covers every search match
          within it). Not pills: just a label naming where each group really
          lives in the catalogue. Picking a card brings that whole section in
          (see addFromCatalogueSearch) rather than selecting an orphan with
          nowhere to show up afterward. */}
      {!gated && isSearching && catalogueMatchGroups.length > 0 && (
        <div style={{ marginTop: 4 }}>
          <div style={{ fontSize: 11, color: C.muted, marginBottom: 14, fontStyle: "italic" }}>
            {T2('Also in the catalogue — picking one brings its section into this menu too')}
          </div>
          {catalogueMatchGroups.map(function(grp){
            return (
              <div key={grp.id} style={{ marginBottom: 24 }}>
                <div style={{ ...type.label, fontSize: 11, color: K.hdrMeta, letterSpacing: 0.6, marginBottom: 10, padding: "0 2px" }}>
                  {grp.name} <span style={{ color: C.muted, fontWeight: 500, textTransform: "none", letterSpacing: 0 }}>· {grp.dishes.length}</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
                  {grp.dishes.map(function(d){
                    return <DishCard key={d.name} d={d} templateSet={templateSet} selectedSet={selectedSet} outsourcedSet={outsourcedSet} onToggleOutsourced={onToggleOutsourced} focSet={focSet} onToggleFoc={onToggleFoc} salesMeta={salesMeta} onAddToSection={currentUser ? openAddToSection : undefined} onToggle={function(){ addFromCatalogueSearch(d); }} />;
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* V87 — custom dish: confirm its SOP/recipe category + which section/
          subsection pill to place it in, before adding it (mirrors Build
          Menu's MenuEditor.jsx custom-dish modal). */}
      {pendingCustom && (
        <div onClick={function(){ if (!customSaving) setPendingCustom(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e){ e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 460, width: "100%", maxHeight: "80vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 14 }}>{T2("Add a dish")}</div>

            <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("Dish name")}</div>
            <div style={{ position: "relative", marginBottom: matchedExisting ? 6 : 16 }}>
              <input value={pendingCustom.name} autoFocus
                onChange={function(e){ setPendingCustom(function(p){ return { ...p, name: e.target.value }; }); }}
                placeholder={T2("Search the library, or type a new name…")}
                style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid " + C.border, background: C.bg, fontSize: 13, color: C.text, boxSizing: "border-box" }} />
              {/* Search the existing library first — picking a suggestion
                  reuses that dish (its recipe/ingredients included) instead of
                  creating a near-duplicate under a slightly different name. */}
              {!matchedExisting && nameSuggestions.length > 0 && (
                <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, zIndex: 10, maxHeight: 200, overflowY: "auto", background: C.surface, border: "1px solid " + C.border, borderRadius: 8, boxShadow: "0 6px 20px rgba(0,0,0,.15)" }}>
                  {nameSuggestions.map(function(d){
                    return (
                      <button key={d.name} onClick={function(){ setPendingCustom(function(p){ return { ...p, name: d.name }; }); }}
                        style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 12px", background: "transparent", border: "none", borderBottom: "1px solid " + C.borderLight, fontSize: 12.5, color: C.text, cursor: "pointer" }}>
                        {d.name} <span style={{ color: C.muted, fontSize: 11 }}>· {d.catName}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {matchedExisting && (
              <div style={{ fontSize: 11.5, color: C.green, marginBottom: 16, display: "flex", alignItems: "center", gap: 5 }}>
                ✓ {T2("Already in the library")} ({matchedExisting.catName}){alreadySelected ? " — " + T2("already in this menu. Tick any extra sections below to also show it there too.") : ""}
              </div>
            )}

            {/* Catalogue menu section (dishes_master.section_id) — only matters
                for a genuinely new dish; an existing one already has whatever
                catalogue section it has (edit it from the Dish Library
                instead). Optional: a dish with nothing picked here falls back
                to whatever "Place in this menu" below resolves to (unchanged
                behavior) — this field just makes that placement explicit and
                editable up front instead of only an indirect side effect. */}
            {!matchedExisting && catalogueSectionGroups && catalogueSectionGroups.length > 0 && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                  {T2("Menu section")} <span style={{ textTransform: "none", fontWeight: 500, letterSpacing: 0, color: C.faint }}>({T2("optional — this dish's permanent catalogue placement")})</span>
                </div>
                <div style={{ marginBottom: 18 }}>
                  <SectionPillPicker groups={catalogueSectionGroups} value={pendingCustom.catalogueSectionId} searchable
                    onChange={function(id){ setPendingCustom(function(p){ return { ...p, catalogueSectionId: id }; }); }}
                    T2={T2} accent={C.wine} clearLabel={T2("Unset")} />
                </div>
              </>
            )}

            {/* An existing dish already has its own SOP category — this picker
                only matters when creating a genuinely new one. */}
            {!matchedExisting && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("SOP / recipe section")} <span style={{ textTransform: "none", fontWeight: 500, letterSpacing: 0, color: C.faint }}>({T2("optional — leave unset and it'll show in Kitchen Hub Planning as Unmapped")})</span></div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 18 }}>
                  {(RECIPE_DB.cats || []).map(function(c){
                    var active = pendingCustom.catId === c.id;
                    return (
                      <button key={c.id} onClick={function(){ setPendingCustom(function(p){ return { ...p, catId: active ? "" : c.id }; }); }}
                        style={{ padding: "6px 12px", borderRadius: 20, fontSize: 12, fontWeight: active ? 700 : 500, cursor: "pointer",
                          background: active ? C.green : "transparent", color: active ? "#fff" : C.text,
                          border: "1px solid " + (active ? C.green : C.border) }}>
                        {c.icon} {c.name}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {matchedExistingHasNativeSection && !alreadySelected && (
              <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 18, fontStyle: "italic" }}>
                {T2("This dish already has its own section in the catalogue — it'll be added there. Use its card's \"Add to section\" button afterward if you also want it to show under another section.")}
              </div>
            )}

            {placementGroups.length > 0 && !(matchedExistingHasNativeSection && !alreadySelected) && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                  {alreadySelected ? T2("Also show under these sections") : T2("Place in this menu")}
                </div>
                {alreadySelected ? (
                  <SectionPillPicker groups={placementGroups} value={pendingCustom.extraTagIds || []} multiSelect searchable
                    onChange={function(id){ setPendingCustom(function(p){
                      var cur = p.extraTagIds || [];
                      var next = cur.indexOf(id) === -1 ? cur.concat([id]) : cur.filter(function(x){ return x !== id; });
                      return { ...p, extraTagIds: next };
                    }); }}
                    T2={T2} accent={C.wine} />
                ) : (
                  <SectionPillPicker groups={placementGroups} value={pendingCustom.sectionId} searchable
                    onChange={function(id){ setPendingCustom(function(p){ return { ...p, sectionId: id }; }); }}
                    T2={T2} accent={C.wine} />
                )}
              </>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function(){ setPendingCustom(null); }} disabled={customSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmCustom} disabled={!pendingCustom.name.trim() || customSaving || (alreadySelected && (((pendingCustom.extraTagIds || []).length === 0 && (pendingCustom.extraTagIdsInitial || []).length === 0) || !(onTogglePlacement || onRetagDish)))}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: customSaving ? "wait" : "pointer", opacity: (customSaving || (alreadySelected && (((pendingCustom.extraTagIds || []).length === 0 && (pendingCustom.extraTagIdsInitial || []).length === 0) || !(onTogglePlacement || onRetagDish)))) ? 0.6 : 1 }}>
                {customSaving ? (alreadySelected ? T2("Saving…") : T2("Adding…")) : (alreadySelected ? T2("Update sections") : (matchedExisting ? T2("Add to menu") : T2("Add dish")))}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* "Add to section" — fixed-dish version of the modal above, opened
          directly from a dish card. No name field, so there's no path from
          here into creating a new dish. */}
      {pendingTag && (
        <div onClick={function(){ if (!tagSaving) setPendingTag(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e){ e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: "100%", maxHeight: "80vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 4 }}>{T2("Add to section")}</div>
            <div style={{ fontSize: 13, color: C.muted, marginBottom: 16 }}>{pendingTag.name}</div>
            {placementGroups.length > 0 ? (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                  {pendingTag.isSel ? T2("Also show under these sections") : T2("Show this dish under")}
                </div>
                <div style={{ marginBottom: 18 }}>
                  <SectionPillPicker groups={placementGroups} value={pendingTag.ids || []} multiSelect searchable
                    onChange={function(id){ setPendingTag(function(p){
                      var cur = p.ids || [];
                      var next = cur.indexOf(id) === -1 ? cur.concat([id]) : cur.filter(function(x){ return x !== id; });
                      return { ...p, ids: next };
                    }); }}
                    T2={T2} accent={C.wine} />
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 18 }}>{T2("No other sections to place it under yet.")}</div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function(){ setPendingTag(null); }} disabled={tagSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmTag}
                disabled={tagSaving || ((pendingTag.ids || []).length === 0 && (pendingTag.initialIds || []).length === 0)}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700,
                  cursor: tagSaving ? "wait" : "pointer",
                  opacity: (tagSaving || ((pendingTag.ids || []).length === 0 && (pendingTag.initialIds || []).length === 0)) ? 0.6 : 1 }}>
                {tagSaving ? T2("Saving…") : (pendingTag.isSel ? T2("Update sections") : T2("Add to menu"))}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* V87 — add a whole Dish Library catalogue section (its own dishes plus
          any subsections') at once, placed under a chosen pill. */}
      {pendingSection && (
        <div onClick={function(){ if (!sectionSaving) setPendingSection(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e){ e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 460, width: "100%", maxHeight: "80vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 4 }}>📚 {T2("Add section from library")}</div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>{T2("Gets its own pill named after the catalogue section, tagged as add-ons — nothing is auto-selected.")}</div>

            <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("Catalogue section")}</div>
            {(!catalogueSectionGroups || catalogueSectionGroups.length === 0) && (
              <div style={{ padding: "10px 12px", borderRadius: 8, background: C.bg, fontSize: 12, color: C.muted, marginBottom: 16 }}>{T2("No catalogue sections routed to this department.")}</div>
            )}
            {catalogueSectionGroups && catalogueSectionGroups.length > 0 && (
              <SectionPillPicker groups={catalogueSectionGroups} value={pendingSection.catSectionId} searchable
                // Defaults the placement to a brand-new pill matching this
                // catalogue section — NOT whatever tab happens to be active —
                // so picking "Pre Dining Live" doesn't silently dump its
                // dishes into an unrelated already-open pill. Re-picking a
                // "Menu section" pill below still overrides this.
                onChange={function(id){ setPendingSection(function(p){ return { ...p, catSectionId: id, targetId: id }; }); }}
                T2={T2} accent={C.wine} allowClear={false} />
            )}

            {onCreateCustomSection && (
              <div style={{ marginBottom: 18, paddingTop: 14, borderTop: "1px dashed " + C.border }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("Or create a new section")}</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <input value={pendingSection.customName} autoFocus={false}
                    onChange={function(e){ var v = e.target.value; setPendingSection(function(p){ return { ...p, customName: v }; }); }}
                    onKeyDown={function(e){ if (e.key === "Enter") { e.preventDefault(); confirmCreateSection(); } }}
                    placeholder={T2("e.g. Live Counters")} disabled={sectionSaving}
                    style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 13, color: C.text, background: C.surface }} />
                  <button onClick={confirmCreateSection} disabled={!pendingSection.customName.trim() || sectionSaving}
                    style={{ padding: "8px 16px", borderRadius: 8, background: C.wine, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: sectionSaving ? "wait" : "pointer", opacity: (!pendingSection.customName.trim() || sectionSaving) ? 0.5 : 1, whiteSpace: "nowrap" }}>
                    {sectionSaving ? T2("Creating…") : T2("Create")}
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: C.faint, marginTop: 6 }}>{T2("Adds it to the Dish Library's section list too, and opens Add Dish so you can put something in it right away.")}</div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function(){ setPendingSection(null); }} disabled={sectionSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmAddSection} disabled={!pendingSection.catSectionId || !pendingSection.targetId || sectionSaving}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: sectionSaving ? "wait" : "pointer", opacity: sectionSaving ? 0.6 : 1 }}>
                {sectionSaving ? T2("Adding…") : T2("Add section")}
              </button>
            </div>
          </div>
        </div>
      )}
      <KToast open={!!tabToast} toneName={tabToast && tabToast.tone} title={tabToast && tabToast.title}
        body={tabToast && tabToast.body} onClose={function(){ setTabToast(null); }} />
    </div>
  );
}

// V86 — dish card, extracted so it can render inside a subGroups cluster
// (grouped by catalogue subsection) as well as a plain flat grid.
function DishCard({ d, templateSet, selectedSet, outsourcedSet, onToggleOutsourced, focSet, onToggleFoc, salesMeta, onAddToSection, onRemoveFromSection, onToggle }) {
  // d.inPkgHere (useMenuItemGrouping.js's groupedByPlacements) is true only
  // when THIS specific card's own section is the dish's real package home —
  // not just whether it's a package dish SOMEWHERE. Without this, a package
  // dish manually placed at an extra, non-native section (the "Add to
  // section" picker) read "Included"/brand-green on that card too, even
  // though the FP print already calls it a "+" addition there. Falls back
  // to the dish-wide templateSet when a card has no section-scoped answer
  // at all (every non-placements-mode card, e.g. Proposals).
  var inT = d.inPkgHere !== undefined ? d.inPkgHere : !!templateSet[d.name];
  // placedHere (useMenuItemGrouping.js's groupedByPlacements — the menu-
  // placement rebuild) is a direct, per-card fact: does a real
  // event_item_placements row exist for THIS exact card's section? When
  // present (Events, once wired), it's authoritative on its own — a dish
  // can be genuinely selected overall yet unchecked on THIS one card
  // (placed elsewhere), so selectedSet alone would overcheck it.
  // excludedFromThis is the OLDER, Proposals-only convention (no real
  // placement rows exist there) — a card kept visible so it can be tapped
  // to re-include, not an actually-selected placement; the dish can still
  // be genuinely selected via selectedSet (its OTHER native placement), so
  // that alone isn't enough to call THIS card "on" either.
  var isSel = d.placedHere !== undefined ? !!d.placedHere : (!!selectedSet[d.name] && !d.excludedFromThis);
  var isOut = !!(outsourcedSet && outsourcedSet[d.name]);
  var isFoc = !!(focSet && focSet[d.name]);
  var meta = salesMeta[d.name];
  var diet = dietForDish(d, meta);
  var dietMeta = DIET_TAGS.find(function(x){ return x.id === diet; });
  var desc = (meta && meta.sales_description) || '';
  var img = (meta && meta.hero_image_url) || d.image || '';
  // A selected dish with no SOP recipe can never get an auto-calculated yield
  // or ingredient list — it silently lands in Kitchen Hub's "Unmapped" bucket
  // and Store can't order for it at all. Surface that right here, at the
  // point of picking it, instead of only discovering it later in Planning.
  var hasNoRecipe = isSel && !d.isPhantom && !findRecipeForDish(d.name) && !isDishNoSopMarked(d.name);

  // Four states, and each one has to be legible at a glance in a grid of forty:
  //   in template + picked  → included, brand green
  //   in template, not picked → available, plain
  //   off template + picked → an add-on, sage, so it is visibly a deliberate extra
  //   off template, not picked → available add-on, dashed
  var dashed = !inT && !isSel;
  // An available add-on wears the same sage as a taken one; outline versus fill
  // is what separates them. It used to be drawn in cardWarmLine — the same
  // near-white as an unpicked template dish — so the dash was the only thing
  // telling the two states apart, at a colour too pale for the dash to read.
  var accent = isSel ? (inT ? K.brand : K.sage) : (dashed ? K.sage : K.cardWarmLine);
  var face   = isSel ? (inT ? K.brandBg : K.sageBg) : "#FFFFFF";

  return (
    <button onClick={function(){ onToggle(d.name); }} className="kh-dishcard kh-rip" onPointerDown={ripple}
      style={{
        position: "relative", padding: 0, borderRadius: 16,
        background: face, border: (isSel ? "1.5px solid " : (dashed ? "1.5px dashed " : "1px solid ")) + accent,
        cursor: "pointer", textAlign: "left", overflow: "hidden", fontFamily: K.fontBody,
        boxShadow: K.shadowCard,
      }}>
      {/* ADD-ON badge */}
      {!inT && isSel && !d.isPhantom && (
        <span style={{ position: "absolute", top: 10, left: 10, zIndex: 2, padding: "3px 9px", borderRadius: K.rPill,
          background: K.sage, color: "#FFFFFF", fontSize: 10, fontWeight: 700, letterSpacing: ".5px" }}>
          {"ADD-ON"}
        </span>
      )}
      {/* PHANTOM badge — dish in package but not in catalogue */}
      {d.isPhantom && (
        <span title="Not in dish catalogue — edit in Dish Library"
          style={{ position: "absolute", top: 10, left: 10, zIndex: 2, display: "inline-flex", alignItems: "center", gap: 5,
            padding: "3px 9px", borderRadius: K.rPill, background: K.warnBg, border: "1px solid " + K.warnBorder,
            color: K.warn, fontSize: 10, fontWeight: 700, letterSpacing: ".4px" }}>
          <Icon name="alert" size={10} strokeWidth={2.4} />{"NO CAT"}
        </span>
      )}
      {/* NO RECIPE badge — selected, in the catalogue, but no SOP written yet */}
      {!d.isPhantom && hasNoRecipe && (
        <span title="No recipe/SOP yet — won't appear in Kitchen Hub Planning under its section, and Store can't calculate ingredients for it until one is added"
          style={{ position: "absolute", top: 10, left: 10, zIndex: 2, display: "inline-flex", alignItems: "center", gap: 5,
            padding: "3px 9px", borderRadius: K.rPill, background: K.warnBg, border: "1px solid " + K.warnBorder,
            color: K.warn, fontSize: 10, fontWeight: 700, letterSpacing: ".4px" }}>
          <Icon name="alert" size={10} strokeWidth={2.4} />{"NO RECIPE"}
        </span>
      )}
      {/* Checkbox */}
      <span style={{
        position: "absolute", top: 10, right: 10, zIndex: 2,
        width: 26, height: 26, borderRadius: 8,
        background: isSel ? (inT ? K.brand : K.sage) : "rgba(255,255,255,.92)",
        border: "1.5px solid " + (isSel ? (inT ? K.brand : K.sage) : K.lineStrong),
        display: "flex", alignItems: "center", justifyContent: "center",
        color: "#FFFFFF", boxShadow: "0 1px 4px rgba(17,28,51,.16)",
      }}>
        {isSel && <Icon name="check" size={15} strokeWidth={2.6} />}
      </span>

      {/* Image area — a tinted panel with the category glyph when a dish has no
          photograph of its own, rather than a grey box that reads as broken.
          A real <img loading="lazy"> now, not a CSS background-image — this
          grid can hold forty-plus cards at once, and every one of them was
          downloading its full image immediately regardless of whether it was
          ever scrolled into view. Same pattern already used in
          EventDayTab.jsx/KitchenHub.jsx's own dish thumbnails. */}
      <div style={{ height: 116, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden",
        background: img ? "transparent" : ((dietMeta && dietMeta.color ? dietMeta.color : K.brand) + "14") }}>
        {img
          ? <img src={img} alt="" aria-hidden="true" loading="lazy"
              onError={function(e){ e.currentTarget.style.display = "none"; }}
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          : <span style={{ fontSize: 34, opacity: 0.55 }}>{d.catIcon}</span>}
      </div>

      {/* Text area */}
      <div style={{ padding: "12px 13px 13px" }}>
        <div style={{ ...type.cardTitle, color: K.hdrTitle, wordBreak: "break-word" }}>{d.name}</div>
        {desc && <div style={{ ...type.meta, color: K.hdrMeta, marginTop: 4 }}>{desc.length > 60 ? desc.slice(0, 58) + '…' : desc}</div>}
        {!desc && d.hindi && <div style={{ ...type.meta, color: K.textMuted, marginTop: 4 }}>{d.hindi}</div>}
        {/* The state in words. A coloured border alone is not a label, and this
            row is what tells you whether a dish is actually on the menu. */}
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 9, flexWrap: "wrap" }}>
          {/* The words follow the border. An available add-on says so in sage,
              so the card reads the same whether you look at its edge or its
              caption; an unpicked template dish stays neutral. */}
          <span style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0,
            background: isSel ? (inT ? K.ok : K.sage) : (dashed ? K.sage : K.lineStrong) }} />
          <span style={{ fontSize: 12.5, fontWeight: 600,
            color: isSel ? (inT ? K.ok : K.sageText) : (dashed ? K.sageText : K.textFaint) }}>
            {isSel ? (inT ? "Included" : "Add-on") : (dashed ? "Add as extra" : "Select to add")}
          </span>
          {isSel && onToggleOutsourced && (
            <span onClick={function(e){ e.stopPropagation(); onToggleOutsourced(d.name); }}
              title={isOut ? "Vendor-supplied — excluded from Kitchen tracking & Store ordering. Click to undo." : "Mark as outsourced (vendor-supplied) — excludes it from Kitchen tracking & Store ordering"}
              style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: K.rPill, cursor: "pointer",
                background: isOut ? K.warn : "transparent", color: isOut ? "#FFFFFF" : K.textFaint,
                border: "1px solid " + (isOut ? K.warn : K.lineStrong) }}>
              🚚 {isOut ? "Outsourced" : "Mark outsourced"}
            </span>
          )}
          {!inT && isSel && onToggleFoc && (
            <span onClick={function(e){ e.stopPropagation(); onToggleFoc(d.name); }}
              title={isFoc ? "Free of cost — not charged to the guest. Click to undo." : "Mark free of cost (FOC) — excludes it from the add-on charge"}
              style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: K.rPill, cursor: "pointer",
                background: isFoc ? K.ok : "transparent", color: isFoc ? "#FFFFFF" : K.textFaint,
                border: "1px solid " + (isFoc ? K.ok : K.lineStrong) }}>
              🎁 {isFoc ? "FOC" : "Mark FOC"}
            </span>
          )}
          {onAddToSection && !d.isPhantom && (
            <span onClick={function(e){ e.stopPropagation(); onAddToSection(d); }}
              title="Also show this dish under another catalogue section, for this menu only — never changes the master catalogue"
              style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: K.rPill, cursor: "pointer",
                background: "transparent", color: K.textFaint, border: "1px solid " + K.lineStrong }}>
              🏷️ Add to section
            </span>
          )}
          {/* Shown ONLY on a card instance that's displaying here because of
              a per-event section tag (2+ sections) — never on a dish's one
              native placement, which has nothing to "remove from" without
              removing the dish altogether (that's the checkbox's job). Lets
              someone untag just this section without touching the dish's
              other placement(s) or deselecting it — the checkbox looks like
              it should do this per-card, but it's one shared on/off for the
              whole dish; using it here used to silently remove the dish from
              EVERY section it was tagged to, not just this one. Reported. */}
          {onRemoveFromSection && !d.isPhantom && (
            <span onClick={function(e){ e.stopPropagation(); onRemoveFromSection(d); }}
              title="Remove from just this section — stays wherever else it's tagged"
              style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: K.rPill, cursor: "pointer",
                background: "transparent", color: K.danger, border: "1px solid " + K.dangerBorder }}>
              ✕ Remove from here
            </span>
          )}
          {dietMeta && (
            <span title={dietMeta.label} style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5,
              fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: K.rPill,
              background: (dietMeta.color || K.brand) + "18", color: dietMeta.color || K.brand }}>
              {dietMeta.label}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

// ═══════════════════════════════════════════════════════════════
// COMING SOON PLACEHOLDER (non-Kitchen depts)
// ═══════════════════════════════════════════════════════════════
function ComingSoonPlaceholder({ T2, dept }) {
  if (!dept) return null;
  return (
    <div style={{ padding: "60px 20px", textAlign: "center", background: C.surface, borderRadius: 14, border: "1px dashed " + C.border }}>
      <div style={{ fontSize: 48, marginBottom: 12 }}>{dept.icon}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: C.text, fontFamily: "var(--font-display)", marginBottom: 6 }}>
        {dept.name} — {T2("Phase 5")}
      </div>
      <div style={{ fontSize: 13, color: C.muted, maxWidth: 460, margin: "0 auto", lineHeight: 1.5 }}>
        {T2("Service, Crockery, and Transport are configuration-only departments (no items to pick). Their config tabs — glassware, ratios, vehicles, uniforms — ship in Phase 5.")}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// Small UI bits
// ═══════════════════════════════════════════════════════════════
function SubTab({ label, active, disabled, title, onClick }) {
  // Same shape as the app's main tab strip: a solid deep-green pill for the
  // active tab rather than a thin underline, which is hard to spot at a glance.
  var style = {
    display: "inline-flex", alignItems: "center", gap: 8,
    padding: "9px 16px", borderRadius: 10, border: "none",
    background: active ? K.tabActiveBg : "transparent",
    color: active ? K.tabActiveText : (disabled ? K.textFaint : K.tabIdleText),
    fontSize: 14, fontWeight: active ? 700 : 500,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
    whiteSpace: "nowrap", fontFamily: K.fontBody,
  };
  return <button className={"kh-btn kh-subtab kh-rip" + (active ? " is-on" : "")} onPointerDown={ripple} style={style} disabled={disabled} title={title || ''} onClick={onClick}>{label}</button>;
}

function SubTabStrip({ T2, activeSubTab, setActiveSubTab, hasItems, hasConfigs, totalSel }) {
  // Nothing to switch between means this is not a control, it is a label - and
  // one that was taking a whole row above the panel. The count it carried is
  // already on the department heading and in the Live total rail.
  if (!(hasItems && hasConfigs)) return null;
  return (
    // A tray, not a bare underlined row. Sitting transparent on the page
    // artwork it read as a stray rule with text floating above it - the same
    // failure the station rows had in the Closing tab.
    <div style={{ display: "inline-flex", gap: 4, marginBottom: 12, padding: 4, borderRadius: 13,
      background: K.tabBarBg, border: "1px solid " + K.tabBarLine }}>
      {hasItems && (
        <SubTab
          label={"🍛 " + T2("Items") + (totalSel > 0 ? " · " + totalSel : '')}
          active={activeSubTab === 'items'}
          onClick={function(){ setActiveSubTab('items'); }}
        />
      )}
      {hasConfigs && (
        <SubTab
          label={"⚙ " + T2("Configs")}
          active={activeSubTab === 'configs'}
          onClick={function(){ setActiveSubTab('configs'); }}
        />
      )}
    </div>
  );
}

function DietChip({ active, onClick, color, label }) {
  return (
    // White when off rather than transparent: these sit on a warm card, and a
    // transparent chip let the card texture through and read as disabled.
    <button onClick={onClick} className={"kh-btn kh-dietchip kh-rip" + (active ? " is-on" : "")} onPointerDown={ripple}
      style={{
        display: "inline-flex", alignItems: "center", gap: 7,
        padding: "11px 18px", borderRadius: K.rPill,
        background: active ? color : "#FFFFFF",
        border: "1px solid " + (active ? color : K.cardWarmLine),
        // Off-state text stays the normal dark body colour; the colour only
        // appears once the chip is on, as the fill. Tinting the label too made
        // four unselected chips look like four different states.
        color: active ? "#FFFFFF" : K.textBody,
        fontSize: 13.5, fontWeight: 700, cursor: "pointer",
        fontFamily: K.fontBody, whiteSpace: "nowrap",
      }}>{label}</button>
  );
}

// V78 — ItemsTab/DietChip/ComingSoonPlaceholder/SubTabStrip are pure, prop-driven
// (no proposal-specific coupling) and shared with EventMenuBuilderView.jsx (Booked
// Functions editor) so the item-picking UI stays a single source of truth.
export { ItemsTab, DietChip, ComingSoonPlaceholder, SubTabStrip, LiveTotalRows };
export default MenuBuilderView;