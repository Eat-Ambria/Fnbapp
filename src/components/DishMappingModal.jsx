// Ambria FnB — Shared Dish Mapping Modal (V66)
// Extracted from DishLibrary.jsx to be reusable from Menu Packages tab.
// Handles: Hindi edit, SOP link, Inventory link (with V65 dual-write of ops_inventory_id),
//          package assignment/removal, dish retirement (gated by allowDeactivate).
//
// Props:
//   dishName        — string; when truthy, modal is open. Falsy = closed.
//   lang            — 'en' | 'hi'
//   currentUser     — user object; drives isAdmin
//   onClose()       — required; fires when user closes modal or after successful retire
//   onChange()      — optional; fires after any successful mutation so outer list can refresh
//   onJumpToPackage(pkgName) — optional; fires when user clicks a package chip
//   allowDeactivate — bool, default true. Set false on Menu Packages tab (retire lives in Dish Library only).

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { K, TONES, type as KT } from '../utils/theme.js';
import { Icon, KModal, ModalWatermark } from './KitchenUI.jsx';
import { T } from '../data/translations.js';
import {
  RECIPE_DB,
  upsertDishHindi, DISH_HINDI_MAP,
  resolveDishStore, upsertDishStoreMap,
  DISH_NAME_MAP, packagesContainingDish, findRecipeForDish, findExplicitRecipeForDish,
  setPackageSections, getCatIdForDish, getExplicitCatIdForDish, deactivateDish, upsertDishCat,
  DISH_MASTER, upsertDishMaster,
} from '../data/recipeData.js';
import { MENU_PACKAGES, getNoAutoSelectOverride, setNoAutoSelectOverride, getAltGroupOverride, setAltGroupOverride } from '../data/menuPackages.js';
import { supabase } from '../lib/supabase.js';
import { getCateringStoreItemsCached, opsSupabase } from '../lib/opsSupabase.js';
import { transliterateName } from '../utils/helpers.js';
import { SectionPillPicker } from './SectionPillPicker.jsx';

function DishMappingModal(props) {
  var dishName        = props.dishName || '';
  var lang            = props.lang || 'en';
  var currentUser     = props.currentUser || null;
  var onClose         = props.onClose || function() {};
  var onChange        = props.onChange || function() {};
  var onJumpToPackage = props.onJumpToPackage || function() {};
  var allowDeactivate = props.allowDeactivate !== false; // default true
  // Set only when this modal is opened from inside a specific package's own
  // section editor (MenuPackagesView.jsx) — lets that one package override
  // the catalogue-wide "Don't auto-select by default" default below, instead
  // of only ever being able to change it everywhere at once.
  var pkgName          = props.pkgName || '';
  var T2              = function(s) { return T(s, lang); };
  // See DishLibrary.jsx's own editOverride comment — undefined (the default,
  // and what every caller other than the Dish library tab passes) means
  // "no override, use the plain role check".
  var isAdmin         = props.editOverride!==undefined ? props.editOverride : (currentUser && (currentUser.role === 'admin' || currentUser.role === 'head_chef'));

  // ── State (all modal-scoped) ───────────────────────────────────────
  var [hindiBuf, setHindiBuf]           = useState('');
  var [saving, setSaving]               = useState(''); // '' | 'hindi' | 'sop' | 'store' | 'deact' | 'cat'
  var [type, setType]                   = useState('sop'); // 'sop' | 'store'
  // Phone (<=640px): shown as a bottom sheet with flat sections instead of a
  // centred dialog of cards - layout only, same content and handlers.
  var [isPhone, setIsPhone] = useState(function() {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
  });
  useEffect(function() {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    var mq = window.matchMedia('(max-width: 640px)');
    var on = function() { setIsPhone(mq.matches); };
    if (mq.addEventListener) mq.addEventListener('change', on); else mq.addListener(on);
    return function() { if (mq.removeEventListener) mq.removeEventListener('change', on); else mq.removeListener(on); };
  }, []);
  // Phone only (UI state, no data): the Menu section list stays folded away
  // until the search box is tapped, and folds again after a section is picked
  // or on a tap anywhere outside the picker. Laptop keeps the list always open.
  var [secListOpen, setSecListOpen] = useState(false);
  var secPickRef = useRef(null);
  useEffect(function() {
    if (!secListOpen) return;
    function onDown(e) { if (secPickRef.current && !secPickRef.current.contains(e.target)) setSecListOpen(false); }
    document.addEventListener('pointerdown', onDown, true);
    return function() { document.removeEventListener('pointerdown', onDown, true); };
  }, [secListOpen]);
  var [sopSearch, setSopSearch]         = useState('');
  var [storeItems, setStoreItems]       = useState([]);
  var [storeItemsLoading, setStoreItemsLoading] = useState(false);
  var [storeSearch, setStoreSearch]     = useState('');
  var [storeItemPick, setStoreItemPick] = useState('');
  var [storeQtyBuf, setStoreQtyBuf]     = useState('1');

  var [pkgAddOpen, setPkgAddOpen]       = useState(false);
  var [pkgSearch, setPkgSearch]         = useState('');
  var [pkgSaving, setPkgSaving]         = useState('');   // '' | pkgName being mutated

  // Menu section (dish_catalogue_sections, via dishes_master.section_id) —
  // same catalogue tree the Items-tab builder's "Add dish"/"Add section"
  // pickers already browse, now editable right here instead of only from
  // the Sections tab (DishSectionsEditor.jsx).
  var [catalogueSections, setCatalogueSections] = useState([]);
  var [sectionsLoading, setSectionsLoading]     = useState(false);

  var [noAutoBuf, setNoAutoBuf]         = useState(false); // dishes_master.no_auto_select
  var [altGroupBuf, setAltGroupBuf]     = useState('');    // dishes_master.alt_group
  // 'default' | 'always' | 'never' — this package's own override of the
  // catalogue no_auto_select setting above, or 'default' to defer to it.
  var [pkgOverrideBuf, setPkgOverrideBuf] = useState('default');
  // This package's own override of the catalogue alt_group tag below.
  // hasOverride tracks whether one exists at all (independent of text,
  // since an override can legitimately be '' — "no group in this package").
  var [pkgAltGroupBuf, setPkgAltGroupBuf]         = useState('');
  var [pkgAltGroupHasOverride, setPkgAltGroupHasOverride] = useState(false);

  var [bump, setBump]                   = useState(0); // internal re-render trigger

  // ── Derived ───────────────────────────────────────────────────────
  var allRecipes = useMemo(function() {
    var out = [];
    (RECIPE_DB.cats || []).forEach(function(c) {
      (RECIPE_DB.recipes[c.id] || []).forEach(function(r) {
        if (r && r.n) out.push({ n: r.n, cat: c.name });
      });
    });
    return out.sort(function(a, b) { return a.n.localeCompare(b.n); });
  }, []);

  var recipesFiltered = allRecipes.filter(function(r) {
    return !sopSearch || r.n.toLowerCase().indexOf(sopSearch.toLowerCase()) !== -1;
  }).slice(0, 30);

  var storeItemsFiltered = storeItems.filter(function(x) {
    return !storeSearch || (x.name || '').toLowerCase().indexOf(storeSearch.toLowerCase()) !== -1;
  }).slice(0, 30);

  var detailStore = dishName ? resolveDishStore(dishName) : null;
  var detailSop   = dishName ? findRecipeForDish(dishName) : null;
  // Explicit link only (dish_name_map row, or an exact name match) — the same
  // two tiers Dish Library's "Unmapped" badge trusts. detailSop alone can be
  // a Tier 2/3 FUZZY fallback match (e.g. "Malai Soya Chaap" matching inside
  // "Afghani Malai Soya Chaap" as a plain substring) with no real saved link
  // behind it at all — showing that as "Currently linked to" read as an
  // actual mapping when Dish Library correctly still called it Unmapped.
  var detailSopExplicit = dishName ? findExplicitRecipeForDish(dishName) : null;
  var detailPkgs  = dishName ? packagesContainingDish(dishName) : [];
  var detailCatId = dishName ? getCatIdForDish(dishName) : null;
  // Explicit tag only (no fuzzy fallback) — drives which pill shows as
  // actively selected, so clearing the tag visibly deselects it instead of
  // silently re-landing on the same pill via a coincidental fuzzy guess.
  var detailCatExplicit = dishName ? getExplicitCatIdForDish(dishName) : null;
  // Menu section — real catalogue placement(s), the FULL dish_section_links
  // membership (dishes_master.section_ids), not just the one primary
  // tie-break id (dishes_master.section_id) — the Dish Library's own "All
  // Dishes" table already shows every section a dish is tagged into, so this
  // modal used to disagree with its own list the moment a dish had 2+ (it
  // only showed/let you edit the one primary, silently leaving any other
  // untouched and invisible here).
  var detailSectionIds = dishName ? ((DISH_MASTER[dishName] && DISH_MASTER[dishName].section_ids) || []) : [];

  // Top-level pill first, its subsections (if any) only once that pill is
  // picked — same tree shape SectionPillPicker expects everywhere else it's
  // used (Items-tab builder's Add dish/Add section).
  var menuSectionGroups = useMemo(function() {
    var byParent = {};
    (catalogueSections || []).forEach(function(s) {
      if (s.parent_section_id) (byParent[s.parent_section_id] = byParent[s.parent_section_id] || []).push(s);
    });
    return (catalogueSections || []).filter(function(s) { return !s.parent_section_id; }).map(function(s) {
      return { id: s.id, name: s.name, subs: (byParent[s.id] || []).map(function(sub) { return { id: sub.id, name: sub.name }; }) };
    });
  }, [catalogueSections]);

  // Dishes sharing the alt-group tag CURRENTLY IN THE FIELD (live, not just
  // the saved value) — so typing a tag that already groups other dishes
  // shows the match before you even hit Save, the same way a client-facing
  // preview would eventually join them. Scoped to this package's effective
  // tag when opened from inside one, else the catalogue-wide tag.
  var altGroupSiblings = useMemo(function() {
    var tag = ((pkgName ? pkgAltGroupBuf : altGroupBuf) || '').trim();
    if (!tag || !dishName) return [];
    return Object.keys(DISH_MASTER).filter(function(n) {
      if (n === dishName) return false;
      var row = DISH_MASTER[n];
      if (!row || row.is_active === false) return false;
      var ov = pkgName ? getAltGroupOverride(pkgName, n) : undefined;
      var t = ((ov === undefined ? (row.alt_group || '') : ov) || '').trim();
      return t === tag;
    }).sort();
  // eslint-disable-next-line
  }, [pkgName, pkgAltGroupBuf, altGroupBuf, dishName, bump]);

  // ── Effects ───────────────────────────────────────────────────────
  // Reset modal state whenever dishName changes (i.e. opens for a new dish).
  useEffect(function() {
    if (!dishName) return;
    setHindiBuf(DISH_HINDI_MAP[dishName] || '');
    var store = resolveDishStore(dishName);
    if (store) {
      setType('store');
      setStoreItemPick(store.ops_item_id);
      setStoreQtyBuf(String(store.qty_per_cover || 1));
      loadStoreItems();
    } else {
      setType('sop');
      setStoreItemPick('');
      setStoreQtyBuf('1');
    }
    setSopSearch(''); setStoreSearch('');
    setPkgAddOpen(false); setPkgSearch(''); setPkgSaving('');
    loadCatalogueSections();
    var row = DISH_MASTER[dishName];
    setNoAutoBuf(!!(row && row.no_auto_select));
    setAltGroupBuf((row && row.alt_group) || '');
    var ov = pkgName ? getNoAutoSelectOverride(pkgName, dishName) : undefined;
    setPkgOverrideBuf(ov === undefined ? 'default' : (ov ? 'never' : 'always'));
    var altOv = pkgName ? getAltGroupOverride(pkgName, dishName) : undefined;
    setPkgAltGroupHasOverride(altOv !== undefined);
    setPkgAltGroupBuf(altOv !== undefined ? altOv : ((row && row.alt_group) || ''));
    // eslint-disable-next-line
  }, [dishName, pkgName]);

  // In-app confirm dialog (KModal) instead of window.confirm(), which does not
  // reliably pause for input in this app's runtime (see MEMORY.md). askConfirm()
  // returns a Promise<boolean>, so each call site stays a one-line guard:
  //   if (!(await askConfirm({ title, message, confirmLabel, confirmIcon, tone }))) return;
  var [confirmState, setConfirmState] = useState(null);
  var confirmOpenRef = useRef(false);
  // kept in sync after render (not during it) so the Escape listener below can read it
  useEffect(function() { confirmOpenRef.current = !!confirmState; }, [confirmState]);
  function askConfirm(o) {
    return new Promise(function(resolve) { setConfirmState({ ...o, resolve: resolve }); });
  }
  function answerConfirm(v) {
    var c = confirmState;
    setConfirmState(null);
    if (c) c.resolve(v);
  }

  // Escape key to close
  useEffect(function() {
    if (!dishName) return;
    function onKey(e) { if (e.key === 'Escape' && !confirmOpenRef.current) safeClose(); }
    window.addEventListener('keydown', onKey);
    return function() { window.removeEventListener('keydown', onKey); };
    // eslint-disable-next-line
  }, [dishName, saving]);

  // Realtime sync for Ops catering items (only when picker used at least once)
  // V66 fix: unique channel per instance — DishMappingModal is mounted twice
  // (DishLibrary + MenuPackagesView), a shared channel name collides on subscribe.
  var channelRef = useRef('dmm-cs-items-rt-' + Math.random().toString(36).slice(2));
  useEffect(function() {
    if (!opsSupabase) return;
    var sub = opsSupabase
      .channel(channelRef.current)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catering_store_items' }, function() {
        try { localStorage.removeItem('ambria_ops_catering_items'); } catch(e) {}
        setStoreItems(function(prev) {
          if (prev.length === 0) return prev;
          getCateringStoreItemsCached().then(function(items) { setStoreItems(items || []); }).catch(function(){});
          return prev;
        });
      })
      .subscribe();
    return function() {
      try { opsSupabase.removeChannel(sub); } catch(e) {}
    };
  }, []);

  // ── Helpers ───────────────────────────────────────────────────────
  // V74 fix: used to refuse to close while `saving` was truthy — but if a save
  // never resolves (e.g. window.confirm() misbehaving in an embedded webview,
  // or a hung request), that permanently trapped the modal open with no way
  // out. Closing mid-save is harmless — the write continues in the background
  // regardless of whether the modal is visible — so never gate this anymore.
  function safeClose() {
    onClose();
  }

  function notify() {
    setBump(function(n) { return n + 1; });
    try { onChange(); } catch(e) {}
  }

  async function loadCatalogueSections() {
    setSectionsLoading(true);
    try {
      var res = await supabase.from('dish_catalogue_sections').select('id, name, parent_section_id, sort_order').order('sort_order', { ascending: true });
      if (res.error) throw res.error;
      setCatalogueSections(res.data || []);
    } catch (e) { console.warn('[DishMappingModal] sections load failed:', e); }
    finally { setSectionsLoading(false); }
  }

  async function loadStoreItems() {
    if (storeItems.length > 0) return;
    setStoreItemsLoading(true);
    try { var items = await getCateringStoreItemsCached(); setStoreItems(items || []); }
    catch (e) { console.warn('Ops items load failed:', e); }
    finally { setStoreItemsLoading(false); }
  }

  async function mutatePackage(pkgName, mutatorFn) {
    var fetchRes = await supabase.from('menu_packages').select('name, dishes, sections').eq('name', pkgName).limit(1);
    if (fetchRes.error) throw fetchRes.error;
    var row = (fetchRes.data && fetchRes.data[0]) || null;
    if (!row) throw new Error('Package not found: ' + pkgName);
    var next = mutatorFn({ dishes: row.dishes || [], sections: row.sections || [] });
    var uRes = await supabase.from('menu_packages').update({ dishes: next.dishes, sections: next.sections }).eq('name', pkgName);
    if (uRes.error) throw uRes.error;
    MENU_PACKAGES[pkgName] = next.dishes;
    try { setPackageSections(pkgName, next.sections, next.dishes); } catch(e) {}
    try {
      localStorage.removeItem('ambria_menu_packages');
      localStorage.removeItem('ambria_cfg_menu_packages');
    } catch(e) {}
  }

  // ── Handlers ──────────────────────────────────────────────────────
  async function saveHindi() {
    if (!dishName) return;
    var current = DISH_HINDI_MAP[dishName] || '';
    var next = (hindiBuf || '').trim();
    if (current === next) return;
    setSaving('hindi');
    try {
      if (next) {
        var resU = await supabase.from('dish_hindi_map').upsert([{ dish_name: dishName, hi: next }], { onConflict: 'dish_name' });
        if (resU.error) throw resU.error;
      } else {
        var resD = await supabase.from('dish_hindi_map').delete().eq('dish_name', dishName);
        if (resD.error) throw resD.error;
      }
      upsertDishHindi(dishName, next);
      notify();
    } catch (e) { alert('Hindi save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // V80 — SOP category (which grouping/"section" a dish shows under in Build
  // Menu / Menu Editor) used to only ever come from getCatIdForDish's fuzzy
  // fallback matching (exact/substring/normalized against RECIPE_DB), which is
  // why near-identical dishes could land in different, similarly-named
  // categories (e.g. "Chaat" vs "Chaat Station"). This lets an admin set an
  // explicit dish_categories row so a specific dish always resolves the same
  // way, regardless of what it fuzzy-matches against.
  async function saveCat(catId) {
    if (!dishName || catId === detailCatExplicit) return;
    setSaving('cat');
    try {
      // Clicking the already-active pill clears the category instead of
      // re-saving it — there was previously no way to un-tag a dish once a
      // SOP section was picked.
      var res = catId
        ? await supabase.from('dish_categories').upsert({ dish_name: dishName, category_id: catId }, { onConflict: 'dish_name' })
        : await supabase.from('dish_categories').delete().eq('dish_name', dishName);
      if (res.error) throw res.error;
      upsertDishCat(dishName, catId);
      notify();
    } catch (e) { alert('Category save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // Menu section — real catalogue placement, via dish_section_links (the
  // true many-to-many join table — see src/lib/dishSections.js), not the
  // legacy dishes_master.section_id scalar this field used to write
  // straight to. That column stopped being read anywhere once the Sections
  // tab (and everything else) moved to the join table, so a save here used
  // to silently vanish — the dish never actually appeared in that section
  // there, which is exactly the bug this fixes. Saves immediately on pick.
  //
  // Multi-select (SectionPillPicker's own multiSelect mode): `toggledId` is
  // whichever one row was just clicked — ADD it if the dish isn't already
  // tagged there, REMOVE it if it is. This used to replace the one "primary"
  // membership this field itself last pointed at, silently leaving any
  // OTHER tag the dish had (from the Sections tab, or a prior save here)
  // untouched and invisible in this modal — reported: the Dish Library's own
  // "All Dishes" table showed a dish's 2nd section, but this modal only ever
  // showed/let you edit the 1st. Now every membership is shown and editable
  // here, matching that table one for one.
  async function saveMenuSection(toggledId) {
    if (!dishName || !isAdmin || !toggledId) return;
    var isRemoving = detailSectionIds.indexOf(toggledId) !== -1;
    setSaving('section');
    try {
      if (isRemoving) {
        var delRes = await supabase.from('dish_section_links').delete().eq('dish_name', dishName).eq('section_id', toggledId);
        if (delRes.error) throw delRes.error;
      } else {
        var insRes = await supabase.from('dish_section_links')
          .upsert({ dish_name: dishName, section_id: toggledId, sort_order: 0 }, { onConflict: 'dish_name,section_id', ignoreDuplicates: true });
        if (insRes.error) throw insRes.error;
      }
      // Optimistic local patch so this modal's own picker reflects the
      // change immediately, same reasoning as every other dish_section_links
      // writer (DishSectionsEditor.jsx) — the realtime round-trip will
      // reconcile section_id's real tie-break shortly after regardless. The
      // tie-break (section_id, used wherever a dish needs exactly ONE
      // section — sorting, dept routing, the FP print's native placement)
      // simply stays whichever id happens to be first in the array; nothing
      // here lets staff choose which one is "primary" — same arbitrary
      // first-wins rule this tie-break already used before this modal could
      // edit more than one membership at all.
      var nextIds = isRemoving
        ? detailSectionIds.filter(function(id){ return id !== toggledId; })
        : detailSectionIds.concat([toggledId]);
      upsertDishMaster(dishName, { section_id: nextIds[0] || null, section_ids: nextIds });
      notify();
    } catch (e) { alert('Menu section save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // "Don't auto-select by default" — a dish inside an otherwise normal
  // auto-select section (e.g. a 2-way choice in Main Course) that shouldn't
  // be bulk-added as a package default; see filterAutoSeedable (menuItemOps.js).
  // Saves immediately on toggle, same as the SOP-section pills above.
  async function saveNoAutoSelect(next) {
    if (!dishName) return;
    setNoAutoBuf(next);
    setSaving('noauto');
    try {
      var res = await supabase.from('dishes_master').update({ no_auto_select: next }).eq('dish_name', dishName);
      if (res.error) throw res.error;
      upsertDishMaster(dishName, { no_auto_select: next });
      notify();
    } catch (e) { setNoAutoBuf(!next); alert('Save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // This package's own override of the catalogue "Don't auto-select by
  // default" setting above — e.g. a dish that's a pick-one-of-a-few
  // catalogue-wide can still be a plain auto-add in a specific package.
  // next: 'default' (clear override) | 'always' | 'never'.
  async function savePkgOverride(next) {
    if (!dishName || !pkgName) return;
    var prev = pkgOverrideBuf;
    setPkgOverrideBuf(next);
    setSaving('pkgoverride');
    try {
      var value = next === 'default' ? null : (next === 'never');
      await setNoAutoSelectOverride(pkgName, dishName, value);
      notify();
    } catch (e) { setPkgOverrideBuf(prev); alert('Save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function savePkgAltGroupOverride() {
    if (!dishName || !pkgName) return;
    setSaving('pkgaltgroup');
    try {
      await setAltGroupOverride(pkgName, dishName, pkgAltGroupBuf.trim());
      setPkgAltGroupHasOverride(true);
      setPkgAltGroupBuf(pkgAltGroupBuf.trim());
      notify();
    } catch (e) { alert('Save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function resetPkgAltGroupOverride() {
    if (!dishName || !pkgName) return;
    setSaving('pkgaltgroup');
    try {
      await setAltGroupOverride(pkgName, dishName, null);
      setPkgAltGroupHasOverride(false);
      setPkgAltGroupBuf((DISH_MASTER[dishName] && DISH_MASTER[dishName].alt_group) || '');
      notify();
    } catch (e) { alert('Reset failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // Alternative-group tag — dishes sharing the same tag are alternatives of
  // each other (e.g. a Dish X / Dish Y choice). A client-facing menu preview
  // joins same-tag dishes as "Dish X / Dish Y" even once an event's actual
  // Function Plan has resolved to just one of them. Free text, explicit Save
  // (like Hindi above), not a picker — it only needs to match across the
  // handful of dishes in one choice, not be globally unique.
  async function saveAltGroup() {
    if (!dishName) return;
    var next = (altGroupBuf || '').trim();
    var current = (DISH_MASTER[dishName] && DISH_MASTER[dishName].alt_group) || '';
    if (next === current) return;
    setSaving('altgroup');
    try {
      var res = await supabase.from('dishes_master').update({ alt_group: next || null }).eq('dish_name', dishName);
      if (res.error) throw res.error;
      upsertDishMaster(dishName, { alt_group: next || null });
      notify();
    } catch (e) { alert('Save failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function saveSop(recipeName) {
    if (!dishName) return;
    setSaving('sop');
    try {
      var res = await supabase.from('dish_name_map').upsert({ lms_name: dishName, recipe_dish_name: recipeName }, { onConflict: 'lms_name' });
      if (res.error) throw res.error;
      DISH_NAME_MAP[dishName] = recipeName;
      // Mutual exclusion: clear any store mapping
      if (resolveDishStore(dishName)) {
        var resD = await supabase.from('dish_store_map').delete().eq('dish_name', dishName);
        if (!resD.error) upsertDishStoreMap(dishName, null);
      }
      setType('sop');
      setStoreItemPick(''); setStoreQtyBuf('1');
      notify();
    } catch (e) { alert('SOP link failed: ' + e.message); }
    finally { setSaving(''); setSopSearch(''); }
  }

  async function clearSop() {
    if (!dishName) return;
    if (!(await askConfirm({ title: T2('Mark "') + dishName + T2('" as intentionally having no SOP?'), confirmLabel: T2('Mark as no SOP'), confirmIcon: 'check', tone: 'warn', icon: 'alert' }))) return;
    setSaving('sop');
    try {
      var res = await supabase.from('dish_name_map').upsert({ lms_name: dishName, recipe_dish_name: '__none__' }, { onConflict: 'lms_name' });
      if (res.error) throw res.error;
      DISH_NAME_MAP[dishName] = '__none__';
      notify();
    } catch (e) { alert('Clear SOP failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function saveStore() {
    if (!dishName) return;
    if (!storeItemPick) { alert(T2('Pick an Ops item first.')); return; }
    var item = storeItems.find(function(x) { return x.id === storeItemPick; });
    if (!item) { alert(T2('Ops item not found.')); return; }
    var qty = parseFloat(storeQtyBuf);
    if (!qty || qty <= 0) { alert(T2('Enter a valid qty per cover.')); return; }
    setSaving('store');
    try {
      var row = {
        dish_name:        dishName,
        ops_item_id:      item.id,
        ops_inventory_id: item.inventory_id || null,   // V65 dual-write (stable prefix id)
        ops_item_name:    item.name || '',
        ops_item_hindi:   item.name_hindi || null,
        ops_item_unit:    item.unit || 'Pieces',
        qty_per_cover:    qty,
        updated_at:       new Date().toISOString(),
      };
      var res = await supabase.from('dish_store_map').upsert(row, { onConflict: 'dish_name' });
      if (res.error) throw res.error;
      upsertDishStoreMap(dishName, {
        ops_item_id: item.id,
        ops_inventory_id: item.inventory_id || '',
        ops_item_name: item.name || '',
        ops_item_hindi: item.name_hindi || '',
        ops_item_unit: item.unit || 'Pieces',
        qty_per_cover: qty,
      });
      // Mutual exclusion: clear any dish_name_map row
      var mk = Object.keys(DISH_NAME_MAP).find(function(k) { return k.toLowerCase().trim() === dishName.toLowerCase().trim(); });
      if (mk) {
        await supabase.from('dish_name_map').delete().eq('lms_name', mk);
        delete DISH_NAME_MAP[mk];
      }
      setType('store');
      notify();
    } catch (e) { alert('Inventory link failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function clearStore() {
    if (!dishName) return;
    if (!(await askConfirm({ title: T2('Remove inventory mapping for "') + dishName + '"?', confirmLabel: T2('Remove inventory mapping'), confirmIcon: 'trash', tone: 'danger', icon: 'trash' }))) return;
    setSaving('store');
    try {
      var res = await supabase.from('dish_store_map').delete().eq('dish_name', dishName);
      if (res.error) throw res.error;
      upsertDishStoreMap(dishName, null);
      setStoreItemPick(''); setStoreQtyBuf('1'); setType('sop');
      notify();
    } catch (e) { alert('Remove inventory failed: ' + e.message); }
    finally { setSaving(''); }
  }

  async function handleAddToPackage(pkgName) {
    if (!isAdmin || !dishName || !pkgName) return;
    setPkgSaving(pkgName);
    try {
      await mutatePackage(pkgName, function(cur) {
        var dishes = cur.dishes.slice();
        if (dishes.indexOf(dishName) === -1) dishes.push(dishName);
        // Preserve every other field a section (or subsection) carries —
        // sales_dept, catalogue_section_id, the subsections array itself —
        // this used to rebuild each section as only {id, name, sop_category,
        // dishes}, silently dropping everything else a package had configured
        // (confirmed to have wiped dept/catalogue mappings and whole
        // subsections off live packages on 2026-10-30, same bug as
        // DishLibrary.jsx's rename/merge had).
        var sections = (cur.sections || []).map(function(s) {
          return {
            ...s,
            dishes: (s.dishes || []).slice(),
            subsections: (s.subsections || []).map(function(sub) { return { ...sub, dishes: (sub.dishes || []).slice() }; }),
          };
        });
        var alreadyIn = sections.some(function(s) {
          if ((s.dishes || []).indexOf(dishName) !== -1) return true;
          return (s.subsections || []).some(function(sub) { return (sub.dishes || []).indexOf(dishName) !== -1; });
        });
        if (!alreadyIn) {
          var catId = getCatIdForDish(dishName);
          var catName = catId ? ((RECIPE_DB.cats || []).find(function(c) { return c.id === catId; }) || {}).name || '' : '';
          var target = null;
          if (catName) target = sections.find(function(s) { return s.sop_category === catName || s.name === catName; });
          if (!target && sections.length > 0) target = sections[0];
          if (!target) {
            var newSec = { id: 'sec_' + Date.now() + '_other', name: 'Other', sop_category: '', dishes: [dishName] };
            sections.push(newSec);
          } else {
            target.dishes.push(dishName);
          }
        }
        return { dishes: dishes, sections: sections };
      });
      setPkgAddOpen(false); setPkgSearch('');
      notify();
    } catch (e) { alert('Add to package failed: ' + (e.message || e)); }
    finally { setPkgSaving(''); }
  }

  async function handleRemoveFromPackage(pkgName) {
    if (!isAdmin || !dishName || !pkgName) return;
    if (!(await askConfirm({ title: T2('Remove "') + dishName + T2('" from package "') + pkgName + '"?', confirmLabel: T2('Remove'), confirmIcon: 'trash', tone: 'danger', icon: 'trash' }))) return;
    setPkgSaving(pkgName);
    try {
      await mutatePackage(pkgName, function(cur) {
        var dishes = (cur.dishes || []).filter(function(n) { return n !== dishName; });
        // Same field-preserving spread as handleAddToPackage above, plus the
        // removal now also reaches into subsections — a dish living only
        // inside one used to silently survive a "Remove from package" click.
        var sections = (cur.sections || []).map(function(s) {
          return {
            ...s,
            dishes: (s.dishes || []).filter(function(n) { return n !== dishName; }),
            subsections: (s.subsections || []).map(function(sub) {
              return { ...sub, dishes: (sub.dishes || []).filter(function(n) { return n !== dishName; }) };
            }),
          };
        });
        return { dishes: dishes, sections: sections };
      });
      notify();
    } catch (e) { alert('Remove from package failed: ' + (e.message || e)); }
    finally { setPkgSaving(''); }
  }

  async function handleDeactivate() {
    if (!dishName) return;
    var pkgs = packagesContainingDish(dishName);
    var warn = pkgs.length > 0
      ? T2('Still used in ') + pkgs.length + T2(' package(s): ') + pkgs.slice(0, 3).join(', ') + (pkgs.length > 3 ? '…' : '') + T2('. Retiring hides it from the library but keeps it in those packages.')
      : T2('Retiring hides it from the library. You can restore it later.');
    if (!(await askConfirm({ title: T2('Retire "') + dishName + T2('"?'), message: warn, confirmLabel: T2('Retire dish'), confirmIcon: 'trash', tone: 'danger', icon: 'trash' }))) return;
    setSaving('deact');
    try {
      var res = await supabase.from('dishes_master').update({ is_active: false }).eq('dish_name', dishName);
      if (res.error) throw res.error;
      deactivateDish(dishName);
      notify();
      onClose();
    } catch (e) { alert('Retire failed: ' + e.message); }
    finally { setSaving(''); }
  }

  // ── Render ────────────────────────────────────────────────────────
  if (!dishName) return null;

  var allPkgs = Object.keys(MENU_PACKAGES).sort();
  var inSet = {}; detailPkgs.forEach(function(p) { inSet[p] = true; });
  var available = allPkgs.filter(function(p) { return !inSet[p]; });
  var qL = pkgSearch.trim().toLowerCase();
  var availFiltered = qL ? available.filter(function(p) { return p.toLowerCase().indexOf(qL) !== -1; }) : available;

  // ── Look & feel (visual layer only) ───────────────────────────────
  // Same K design tokens as the rest of the app: ivory dialog, brand-green
  // actions, status tones. Handlers/conditions below are unchanged.
  var lbl = { ...KT.label, display: 'block', color: K.textMuted, marginBottom: 8 };
  var help = { fontSize: isPhone ? 12 : 12.5, lineHeight: 1.45, color: K.textMuted, marginTop: isPhone ? 6 : 8 };
  var inp = { flex: 1, minWidth: 0, padding: '11px 14px', borderRadius: K.rMd, border: '1px solid ' + K.line, background: K.surface, fontFamily: K.fontBody, fontSize: 14, color: K.text, boxSizing: 'border-box' };
  function saveBtn(isDisabled, waiting, bg) {
    return { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '11px 20px', borderRadius: K.rMd, background: bg || K.brand, border: '1px solid transparent', color: '#FFFFFF', fontFamily: K.fontBody, fontSize: 13.5, fontWeight: 700, lineHeight: 1, cursor: waiting ? 'wait' : (isDisabled ? 'not-allowed' : 'pointer'), opacity: isDisabled ? 0.45 : 1, boxShadow: isDisabled ? 'none' : '0 4px 12px rgba(28,61,43,.2)', whiteSpace: 'nowrap' };
  }
  var ghostBtn = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 16px', borderRadius: K.rMd, background: K.surface, border: '1px solid ' + K.line, color: K.textBody, fontFamily: K.fontBody, fontSize: 13, fontWeight: 600, lineHeight: 1, cursor: 'pointer', whiteSpace: 'nowrap' };
  var divider = <div style={{ height: 1, background: K.lineSoft, margin: isPhone ? '16px 0' : '18px 0' }} />;
  // Phone sheet: each block (Hindi, the two mapping cards) is its own white
  // rounded card on the ivory sheet, instead of full-bleed strips.
  var phoneCard = { marginBottom: 12, padding: '14px 14px 16px', borderRadius: 18, border: '1px solid ' + K.line, backgroundColor: K.surface, boxShadow: '0 1px 2px rgba(17,28,51,.05), 0 6px 16px rgba(17,28,51,.05)' };
  // Laptop: every block (Hindi and both mapping cards) is the same card - one
  // padding, so every label, field and list inside starts at the same x.
  var deskCard = { marginBottom: 16, padding: 20, borderRadius: K.rLg, border: '1px solid ' + K.line, backgroundColor: K.surface, boxShadow: '0 1px 3px rgba(17,28,51,.06)' };

  // A titled card — plain function (not a component) so inputs inside keep focus across renders.
  function card(icon, toneKey, title, subtitle, children) {
    var t = TONES[toneKey];
    return (
      <div className="dm-card" style={isPhone ? phoneCard : deskCard}>
        <div style={{ display: 'flex', alignItems: isPhone ? 'flex-start' : 'center', gap: isPhone ? 11 : 12, marginBottom: isPhone ? 14 : 18, paddingBottom: isPhone ? 14 : 16, borderBottom: '1px solid ' + K.lineSoft }}>
          <span style={{ width: isPhone ? 34 : 36, height: isPhone ? 34 : 36, borderRadius: isPhone ? 11 : 11, background: t.bg, color: t.fg, border: '1px solid ' + t.border, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name={icon} size={isPhone ? 16 : 17} strokeWidth={1.9} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ ...KT.cardTitle, fontSize: isPhone ? 15 : 15.5, lineHeight: 1.25, color: K.text }}>{title}</div>
            <div style={{ fontSize: isPhone ? 12 : 12.5, color: K.textMuted, marginTop: 2, lineHeight: 1.4 }}>{subtitle}</div>
          </div>
        </div>
        {children}
      </div>
    );
  }

  // Segmented option button used by the package-override and mapping-type toggles.
  function seg(active, activeBg, onClick, isDisabled, label) {
    return (
      <button onClick={onClick} disabled={isDisabled} className="dm-btn"
        style={{ padding: '10px 12px', textAlign: 'center', borderRadius: K.rSm, background: active ? activeBg : 'transparent', color: active ? '#FFFFFF' : K.textMuted, border: 'none', fontFamily: K.fontBody, fontSize: 13, fontWeight: 700, cursor: isDisabled ? 'default' : 'pointer', lineHeight: 1, boxShadow: active ? '0 2px 8px rgba(17,28,51,.18)' : 'none' }}>
        {label}
      </button>
    );
  }
  var segWrap = { display: 'flex', gap: 4, background: K.idleBg, borderRadius: K.rMd, padding: 4, width: 'fit-content', border: '1px solid ' + K.idleBorder, flexWrap: 'wrap' };
  var segWrap3 = { ...segWrap, display: 'grid', gridTemplateColumns: isPhone ? '1fr' : 'repeat(3, 1fr)', width: '100%', boxSizing: 'border-box' };
  var hindiSame =(hindiBuf || '') === (DISH_HINDI_MAP[dishName] || '');
  var altSame = altGroupBuf.trim() === ((DISH_MASTER[dishName] && DISH_MASTER[dishName].alt_group) || '');

  return (
    <div onClick={safeClose}
      style={{ position: 'fixed', inset: 0, background: K.modalScrim, zIndex: 1000, display: 'flex', alignItems: isPhone ? 'flex-end' : 'center', justifyContent: 'center', padding: isPhone ? 0 : 20 }}>
      <style>{
        '.dm-in:focus{outline:none;border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px ' + K.brandBg + '}' +
        '.dm-btn{transition:transform .12s ease,box-shadow .12s ease,filter .12s ease}' +
        '.dm-btn:hover:not(:disabled){filter:brightness(.92);transform:translateY(-1px);box-shadow:0 6px 16px rgba(17,28,51,.18)}' +
        '.dm-row{transition:background .12s ease}' +
        '.dm-row:hover{background:' + K.brandBg + ' !important}' +
        '.dm-body{scrollbar-width:thin;scrollbar-color:' + K.lineStrong + ' transparent}' +
        '@keyframes dm-up{from{transform:translateY(28px);opacity:.5}to{transform:none;opacity:1}}' +
        '@keyframes dm-pop{from{transform:scale(.97);opacity:0}to{transform:none;opacity:1}}' +
        '.dm-panel{animation:dm-pop .18s ease-out both}' +
        '.dm-panel.is-sheet{animation:dm-up .22s cubic-bezier(.2,.8,.2,1) both}' +
        '@media (prefers-reduced-motion: reduce){.dm-panel,.dm-panel.is-sheet,.dm-secpick .spp-list{animation:none !important}}' +
        // Phone sheet only: the shared section picker (SectionPillPicker) gets
        //    compact but tappable rows - 40px tall, hairline dividers, 18px tick
        //    boxes, a round tap target for the subsection chevron - and a list
        //    capped at ~5 rows (it scrolls) so it doesn't fill the sheet.
        //    Scoped to .dm-panel.is-sheet so every other screen using the
        //    picker is unchanged.
        '.dm-panel.is-sheet .spp-search{height:40px;padding:0 12px !important;border-radius:11px !important;font-size:13.5px !important;background:#FFFFFF !important;border-color:' + K.line + ' !important}' +
        '.dm-panel.is-sheet .spp-chips{gap:6px !important}' +
        '.dm-panel.is-sheet .spp-chip{font-size:12px !important;padding:4px 4px 4px 10px !important;gap:6px !important}' +
        '.dm-panel.is-sheet .spp-chip-x{width:18px !important;height:18px !important;font-size:10px !important}' +
        '.dm-panel.is-sheet .spp-list{border-radius:14px !important;border-color:' + K.line + ' !important;background:#FFFFFF;max-height:206px !important}' +
        '.dm-panel.is-sheet .spp-row{min-height:40px;box-sizing:border-box;gap:10px !important;padding:8px 12px !important}' +
        '.dm-panel.is-sheet .spp-list > div + div > .spp-row{border-top:1px solid ' + K.lineSoft + '}' +
        '.dm-panel.is-sheet .spp-row.is-sub{padding-left:36px !important;min-height:38px}' +
        '.dm-panel.is-sheet .spp-name{font-size:13.5px !important;gap:6px !important}' +
        '.dm-panel.is-sheet .spp-row.is-sub .spp-name{font-size:13px !important}' +
        '.dm-panel.is-sheet .spp-ind{width:18px !important;height:18px !important;border-radius:5px !important;font-size:11px !important}' +
        '.dm-panel.is-sheet .spp-chev{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0 !important;margin:-4px 0 !important;border-radius:50%;background:' + K.idleBg + '}' +
        '.dm-panel.is-sheet .spp-chev-i{font-size:12px !important;color:' + K.textMuted + ' !important}' +
        // Phone: a dropdown. Folded until the search box is tapped (secListOpen),
        //    then the list floats over the content just under the search box
        //    (absolute, shadow) instead of pushing everything down; a chevron in
        //    the box shows it is a dropdown.
        '.dm-panel.is-sheet .dm-secpick{position:relative}' +
        '.dm-panel.is-sheet .dm-secpick::after{content:"";position:absolute;right:16px;top:15px;width:7px;height:7px;border-right:2px solid ' + K.textMuted + ';border-bottom:2px solid ' + K.textMuted + ';transform:rotate(45deg);transition:transform .15s ease,top .15s ease;pointer-events:none}' +
        '.dm-panel.is-sheet .dm-secpick.is-open::after{transform:rotate(-135deg);top:19px}' +
        '.dm-panel.is-sheet .dm-secpick .spp-search{padding-right:38px !important}' +
        '.dm-panel.is-sheet .dm-secpick:not(.is-open) .spp-list{display:none !important}' +
        '.dm-panel.is-sheet .dm-secpick.is-open .spp-list{position:absolute;left:0;right:0;top:46px;z-index:5;max-height:244px !important;box-shadow:0 12px 28px rgba(17,28,51,.16),0 2px 6px rgba(17,28,51,.08)}' +
        '.dm-panel.is-sheet .spp-search:focus{outline:none;border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px ' + K.brandBg + '}' +
        '.dm-panel.is-sheet .dm-secpick.is-open .spp-list{animation:dm-pop .14s ease-out both}' +
        // Faint leaves + toque art (KitchenUI ModalWatermark, aria-hidden) like
        //    the app's other dialogs; everything else sits above it.
        '.dm-panel{position:relative}' +
        '.dm-panel > :not([aria-hidden="true"]){position:relative;z-index:1}' +
        // Phone sheet: sentence-case field labels (not tiny caps), every field +
        //    button on one row the same 44px height, and Retire / Done as two
        //    equal buttons.
        '.dm-panel.is-sheet .dm-lbl{font-size:12.5px !important;font-weight:650 !important;letter-spacing:0 !important;text-transform:none !important;color:' + K.textBody + ' !important}' +
        '.dm-panel.is-sheet .dm-hrow > *{height:44px;box-sizing:border-box}' +
        '.dm-panel.is-sheet .dm-hrow > button{padding-top:0 !important;padding-bottom:0 !important}' +
        '.dm-panel.is-sheet .dm-hrow > button:disabled{background:' + K.idleBg + ' !important;color:' + K.textFaint + ' !important;border:1px solid ' + K.idleBorder + ' !important;opacity:1 !important;box-shadow:none !important}' +
        '.dm-panel.is-sheet .dm-hin{position:relative}' +
        '.dm-panel.is-sheet .dm-hin > .dm-in{padding-right:46px !important}' +
        '.dm-panel.is-sheet .dm-hin > button{position:absolute;right:4px;top:4px;width:36px;height:36px;padding:0 !important;justify-content:center;border:0 !important;border-radius:9px !important;background:' + K.brandSoft + ' !important;color:' + K.brand + ' !important;box-shadow:none !important;transform:none !important;filter:none !important}' +
        '.dm-panel.is-sheet .dm-in{min-height:44px;border-radius:12px !important}' +
        '.dm-panel.is-sheet .dm-foot > button{flex:1 1 0;justify-content:center;height:46px;padding-top:0 !important;padding-bottom:0 !important;border-radius:14px !important}' +
        '.dm-panel.is-sheet .dm-foot > span:empty{display:none}' +
        // Tap focus: the app's green ring, not the browser's black one (all sizes,
        //    keyboard focus still shows).
        '.dm-panel .dm-btn:focus{outline:none}' +
        '.dm-panel .dm-btn:focus-visible{outline:2px solid ' + K.brand + ';outline-offset:2px}' +
        // Mapping type: SOP recipe / Inventory as two equal halves. SOP and
        //    inventory pickers: status line with a dot, 42px list rows, the
        //    clear button full width.
        '.dm-panel.is-sheet .dm-mtype{display:grid !important;grid-template-columns:1fr 1fr;width:100% !important;box-sizing:border-box}' +
        '.dm-panel.is-sheet .dm-mtype > button{height:36px}' +
        '.dm-panel.is-sheet .dm-pick{padding:12px !important;border-radius:14px !important}' +
        '.dm-panel.is-sheet .dm-pick-st{display:flex;align-items:baseline;gap:8px;font-size:13px !important;line-height:1.4;margin-bottom:10px !important}' +
        '.dm-panel.is-sheet .dm-pick-st::before{content:"";flex-shrink:0;width:7px;height:7px;border-radius:50%;background:currentColor;transform:translateY(-1px)}' +
        '.dm-panel.is-sheet .dm-pick .dm-in{min-height:42px}' +
        '.dm-panel.is-sheet .dm-plist{border-radius:12px !important}' +
        '.dm-panel.is-sheet .dm-plist > .dm-row{min-height:42px;box-sizing:border-box;align-items:center;padding:9px 12px !important;font-size:13.5px !important}' +
        '.dm-panel.is-sheet .dm-plist > .dm-row:last-child{border-bottom:0 !important}' +
        '.dm-panel.is-sheet .dm-pick-clear{text-align:left !important}' +
        '.dm-panel.is-sheet .dm-pick-clear > button{width:100%;height:40px;background:rgba(255,255,255,.7) !important;border-radius:11px !important}' +
        // An empty picker list ("No matching ...") reads as a hint, not a field.
        '.dm-panel.is-sheet .dm-plist:has(> div:not(.dm-row):only-child){background:transparent !important;border-style:dashed !important;border-color:rgba(17,28,51,.14) !important}' +
        '.dm-panel.is-sheet .dm-plist > div:not(.dm-row):only-child{padding:10px 12px !important;font-size:12.5px !important}' +
        // Inventory: label on top, then the qty field and Link on one 42px row.
        '.dm-panel.is-sheet .dm-qty{display:grid !important;grid-template-columns:minmax(0,1fr) auto;gap:6px 8px !important;align-items:center}' +
        '.dm-panel.is-sheet .dm-qty > span{grid-column:1/-1;font-size:12.5px !important}' +
        '.dm-panel.is-sheet .dm-qty > input{width:100% !important;height:42px;min-height:42px;box-sizing:border-box}' +
        '.dm-panel.is-sheet .dm-qty > button{height:42px;margin-left:0 !important;min-width:104px;padding-top:0 !important;padding-bottom:0 !important;border-radius:12px !important}' +
        // SOP / recipe section: a tidy 2-column grid of equal tiles (icon + name,
        //    a long name wraps to 2 lines) instead of ragged wrapping pills.
        '.dm-panel.is-sheet .dm-cats{display:grid !important;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px !important}' +
        '.dm-panel.is-sheet .dm-cats > button{display:flex;align-items:center;gap:7px;min-width:0;min-height:38px;padding:6px 10px !important;border-radius:11px !important;font-size:12.5px !important;line-height:1.25 !important;text-align:left;white-space:normal;box-sizing:border-box}' +
        // LAPTOP (not the phone sheet): one rhythm for every control - fields
        //    and the buttons beside them all 42px; the section picker's search
        //    and list look like the SOP / inventory ones; Mapping type is two
        //    equal halves the width of the fields under it; the two mapping
        //    cards sit side by side from 900px up.
        '.dm-panel:not(.is-sheet) .dm-in{height:42px;box-sizing:border-box}' +
        '.dm-panel:not(.is-sheet) .dm-hrow > button,.dm-panel:not(.is-sheet) .dm-hin > button,.dm-panel:not(.is-sheet) .dm-qty > button{height:42px;box-sizing:border-box;padding-top:0 !important;padding-bottom:0 !important}' +
        '.dm-panel:not(.is-sheet) .dm-hin > button{width:42px;justify-content:center;padding-left:0 !important;padding-right:0 !important}' +
        '.dm-panel:not(.is-sheet) .spp-search{height:42px;box-sizing:border-box;padding:0 14px !important;border-radius:' + K.rMd + 'px !important;font-size:14px !important;background:#FFFFFF !important;border-color:' + K.line + ' !important}' +
        '.dm-panel:not(.is-sheet) .spp-search:focus{outline:none;border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px ' + K.brandBg + '}' +
        '.dm-panel:not(.is-sheet) .spp-chips{margin-top:10px;gap:6px !important}' +
        '.dm-panel:not(.is-sheet) .spp-list{border-radius:' + K.rMd + 'px !important;border-color:' + K.line + ' !important;background:#FFFFFF;max-height:264px !important}' +
        '.dm-panel:not(.is-sheet) .spp-row{min-height:38px;box-sizing:border-box;gap:10px !important;padding:8px 14px !important}' +
        '.dm-panel:not(.is-sheet) .spp-list > div + div > .spp-row{border-top:1px solid ' + K.lineSoft + '}' +
        '.dm-panel:not(.is-sheet) .spp-row.is-sub{padding-left:40px !important}' +
        '.dm-panel:not(.is-sheet) .spp-name{font-size:13.5px !important}' +
        '.dm-panel:not(.is-sheet) .spp-row.is-sub .spp-name{font-size:13px !important}' +
        '.dm-panel:not(.is-sheet) .dm-mtype{display:grid !important;grid-template-columns:1fr 1fr;width:100% !important;box-sizing:border-box}' +
        '.dm-panel:not(.is-sheet) .dm-plist > .dm-row{min-height:40px;box-sizing:border-box;align-items:center;padding:9px 14px !important}' +
        '.dm-panel:not(.is-sheet) .dm-plist > .dm-row:last-child{border-bottom:0 !important}' +
        '.dm-panel:not(.is-sheet) .dm-pick{padding:14px !important}' +
        '@media (min-width:900px){.dm-panel:not(.is-sheet) .dm-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}}'
      }</style>
      <div onClick={function(e) { e.stopPropagation(); }} role="dialog" aria-modal="true" aria-label={dishName}
        className={'dm-panel' + (isPhone ? ' is-sheet' : '')}
        style={{ background: K.modalBg, border: '1px solid ' + K.modalLine, borderRadius: isPhone ? '22px 22px 0 0' : K.modalRadius, maxWidth: 980, width: '100%', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: isPhone ? '0 -10px 30px rgba(10,16,12,.18)' : K.shadowLift, fontFamily: K.fontBody, ...(isPhone ? { borderBottom: 'none' } : null) }}>
        <ModalWatermark />
        {isPhone && <div aria-hidden="true" style={{ width: 38, height: 4, borderRadius: 999, background: K.lineStrong, margin: '9px auto 0', flexShrink: 0 }} />}

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14, padding: isPhone ? '10px 16px 14px' : '26px 28px 18px', flexShrink: 0, ...(isPhone ? { borderBottom: '1px solid ' + K.modalLine } : null) }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ ...KT.sectionHead, fontSize: isPhone ? 'clamp(21px, 6vw, 24px)' : 26, fontWeight: isPhone ? 700 : 600, lineHeight: 1.15, color: K.text, wordBreak: 'break-word', fontVariantNumeric: 'lining-nums' }}>{dishName}</div>
            <div style={{ marginTop: isPhone ? 7 : 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: isPhone ? 12 : 12.5, fontWeight: 600, padding: isPhone ? '4px 11px 4px 9px' : '4px 12px', borderRadius: K.rPill, background: detailPkgs.length > 0 ? K.brandBg : K.idleBg, color: detailPkgs.length > 0 ? K.brandText : K.textMuted, border: '1px solid ' + (detailPkgs.length > 0 ? K.brandBorder : K.idleBorder) }}>
                {isPhone && <Icon name="box" size={13} strokeWidth={1.9} />}
                {detailPkgs.length > 0 ? T2('Used in ') + detailPkgs.length + T2(' package(s)') : T2('Not used in any package')}
              </span>
            </div>
          </div>
          <button onClick={safeClose} className="dm-btn" aria-label={T2('Close')}
            style={{ width: isPhone ? 34 : 36, height: isPhone ? 34 : 36, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, padding: 0 }}>
            <Icon name="close" size={16} strokeWidth={2} />
          </button>
        </div>

        {/* Scrolling body */}
        <div className="dm-body" style={{ overflowY: 'auto', overscrollBehavior: 'contain', flex: 1, minHeight: 0, padding: isPhone ? '14px 12px 4px' : '2px 28px 4px' }}>

        {/* Hindi */}
        <div className="dm-card" style={isPhone ? phoneCard : deskCard}>
          <label className="dm-lbl" style={lbl}>{T2('Hindi')}</label>
          <div className="dm-hrow" style={{ display: 'flex', gap: 8 }}>
            {/* Input + globe share a wrapper (same flex/gap, so the laptop row is
                unchanged); on a phone the globe sits INSIDE the field's right end
                so the Hindi name gets the room. */}
            <div className="dm-hin" style={{ display: 'flex', gap: 8, flex: 1, minWidth: 0 }}>
            <input value={hindiBuf} onChange={function(e) { setHindiBuf(e.target.value); }} className="dm-in"
              placeholder={T2('Hindi name…')} disabled={!isAdmin}
              style={inp} />
            {isAdmin && (
              <button onClick={function() { setHindiBuf(transliterateName(dishName)); }}
                title={T2('Auto-transliterate (Sanscript ITRANS)')} aria-label={T2('Auto-transliterate (Sanscript ITRANS)')} className="dm-btn"
                disabled={!!saving}
                style={{ ...ghostBtn, padding: isPhone ? '10px 12px' : '10px 13px' }}><Icon name="globe" size={17} strokeWidth={1.9} /></button>
            )}
            </div>
            {isAdmin && (
              <button onClick={saveHindi} disabled={!!saving || hindiSame} className="dm-btn"
                style={saveBtn(!!saving || hindiSame, saving === 'hindi')}>
                {saving === 'hindi' ? T2('Saving…') : T2('Save')}
              </button>
            )}
          </div>
        </div>

        {/* Laptop (>=900px): the two mapping cards side by side (.dm-cols grid,
            CSS below); phone / narrow: stacked as before. Wrapper only. */}
        <div className="dm-cols">
        {/* ══ Card 1 — Menu & package mapping: where this dish lives
            when building a menu, and who's using it. ══ */}
        {card('layers', 'brand', T2('Menu & package mapping'), T2('Menu sections and packages'), (
          <>
          {/* Menu section — real catalogue placement (dishes_master.section_id),
              the same two-level Sections-tab tree the Items-tab builder
              already browses, now editable right here instead of only from
              the Sections tab. */}
          <div>
            <label className="dm-lbl" style={lbl}>{T2('Menu section')}</label>
            {sectionsLoading && <div style={{ fontSize: 13, color: K.textMuted }}>{T2('Loading sections…')}</div>}
            {!sectionsLoading && menuSectionGroups.length === 0 && (
              <div style={{ fontSize: 13, color: K.textFaint, fontStyle: 'italic' }}>{T2('No catalogue sections yet — add one from the Sections tab.')}</div>
            )}
            {!sectionsLoading && menuSectionGroups.length > 0 && (
              <div ref={secPickRef} className={'dm-secpick' + (secListOpen ? ' is-open' : '')}
                onFocus={function(e) { if (e.target && e.target.classList && e.target.classList.contains('spp-search')) setSecListOpen(true); }}
                onClick={function(e) { if (e.target && e.target.classList && e.target.classList.contains('spp-search')) setSecListOpen(true); }}>
                <SectionPillPicker groups={menuSectionGroups} value={detailSectionIds} searchable multiSelect
                  accent={K.brand}
                  onChange={function(id) {
                    saveMenuSection(id);
                    setSecListOpen(false);
                    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
                  }} T2={T2} />
              </div>
            )}
          </div>

          {divider}

          {/* Packages usage — assign / remove */}
          <div>
            <div className="dm-lbl" style={{ ...lbl, display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span>{T2('Used in packages')} <span style={{ color: K.textFaint, fontWeight: 500 }}>({detailPkgs.length})</span></span>
              {isAdmin && available.length > 0 && (
                <button onClick={function() { setPkgAddOpen(!pkgAddOpen); setPkgSearch(''); }} disabled={!!pkgSaving} className="dm-btn"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: K.fontBody, fontSize: 12.5, padding: '7px 14px', borderRadius: K.rPill, background: pkgAddOpen ? K.brand : K.brandSoft, color: pkgAddOpen ? '#fff' : K.brand, border: '1px solid ' + (pkgAddOpen ? K.brand : K.brandBorder), cursor: pkgSaving ? 'wait' : 'pointer', fontWeight: 700, textTransform: 'none', letterSpacing: 0, lineHeight: 1 }}>
                  <Icon name={pkgAddOpen ? 'close' : 'plus'} size={13} strokeWidth={2.3} />
                  {pkgAddOpen ? T2('Close') : T2('Add to package')}
                </button>
              )}
            </div>

            {detailPkgs.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: pkgAddOpen ? 12 : 0 }}>
                {detailPkgs.map(function(p) {
                  var isSaving = pkgSaving === p;
                  return (
                    <div key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 500, padding: '6px 6px 6px 13px', borderRadius: K.rPill, background: K.surfaceAlt, color: K.textBody, border: '1px solid ' + K.line, opacity: isSaving ? 0.5 : 1 }}>
                      <span onClick={function() { onClose(); onJumpToPackage(p); }} style={{ cursor: 'pointer' }}>{p} →</span>
                      {isAdmin && (
                        <button onClick={function() { handleRemoveFromPackage(p); }} disabled={!!pkgSaving}
                          title={T2('Remove from ') + p} className="dm-btn"
                          style={{ background: K.dangerBg, border: 'none', color: K.danger, cursor: pkgSaving ? 'not-allowed' : 'pointer', width: 22, height: 22, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><Icon name="close" size={12} strokeWidth={2.4} /></button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {pkgAddOpen && (
              <div style={{ marginTop: 4, padding: 12, background: K.surfaceAlt, border: '1px solid ' + K.line, borderRadius: K.rMd }}>
                <input value={pkgSearch} onChange={function(e) { setPkgSearch(e.target.value); }} className="dm-in"
                  placeholder={T2('Search packages…')} autoFocus disabled={!!pkgSaving}
                  style={{ ...inp, width: '100%', flex: 'none', marginBottom: 10 }} />
                <div style={{ maxHeight: 190, overflowY: 'auto', border: '1px solid ' + K.line, borderRadius: K.rMd, background: K.surface }}>
                  {availFiltered.length === 0 && (
                    <div style={{ padding: '14px 12px', fontSize: 13, color: K.textMuted, textAlign: 'center' }}>
                      {available.length === 0 ? T2('Already in every package.') : T2('No matches.')}
                    </div>
                  )}
                  {availFiltered.map(function(p) {
                    var isSaving = pkgSaving === p;
                    return (
                      <div key={p} className="dm-row" onClick={function() { if (!pkgSaving) handleAddToPackage(p); }}
                        style={{ padding: '11px 14px', fontSize: 13.5, cursor: pkgSaving ? 'wait' : 'pointer', borderBottom: '1px solid ' + K.lineSoft, color: K.text, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: isSaving ? 0.5 : 1 }}>
                        <span>{p}</span>
                        {isSaving ? <span style={{ fontSize: 12, color: K.textMuted }}>{T2('Adding…')}</span> : <span style={{ color: K.brand, display: 'inline-flex' }}><Icon name="plus" size={16} strokeWidth={2.4} /></span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {divider}

          {/* Auto-select — a dish that's an either/or choice inside an
              otherwise-normal section (e.g. Dish X / Dish Y in Main Course)
              shouldn't be bulk-added as a package default, and an alt_group
              tag lets a client-facing preview still show the choice joined
              even after the event resolves to just one of them. */}
          <div style={{ padding: 16, background: K.surfaceAlt, border: '1px solid ' + K.line, borderRadius: K.rMd }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 11, cursor: isAdmin ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={noAutoBuf} disabled={!isAdmin || !!saving}
                onChange={function() { saveNoAutoSelect(!noAutoBuf); }}
                style={{ width: 18, height: 18, cursor: isAdmin ? 'pointer' : 'default', accentColor: K.brand, margin: 0 }} />
              <span style={{ fontSize: 14, fontWeight: 700, color: K.text }}>{T2("Don't auto-select by default")}</span>
            </label>
            <div style={{ ...help, marginLeft: 29, marginTop: 6 }}>
              {T2('Shown as an option, but not added automatically with the package.')}
            </div>

            {/* Package-specific override — the checkbox above is catalogue-wide
                (every package that uses this dish), which doesn't fit a dish
                that should auto-select in some packages but not others. Only
                shown when this modal was opened from inside a package's own
                section editor, where there's an actual package to scope it to. */}
            {pkgName && (
              <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid ' + K.line }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: K.textBody, marginBottom: 8 }}>
                  {T2('Within this package')} ({pkgName})
                </div>
                <div style={segWrap3}>
                  {seg(pkgOverrideBuf === 'default', K.brand, function() { if (isAdmin) savePkgOverride('default'); }, !isAdmin || !!saving, T2('Use catalogue default'))}
                  {seg(pkgOverrideBuf === 'always', K.brand, function() { if (isAdmin) savePkgOverride('always'); }, !isAdmin || !!saving, T2('Always auto-select here'))}
                  {seg(pkgOverrideBuf === 'never', K.brand, function() { if (isAdmin) savePkgOverride('never'); }, !isAdmin || !!saving, T2('Never auto-select here'))}
                </div>
                <div style={help}>
                  {T2('Applies to this package only.')}
                </div>
              </div>
            )}

            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: K.textBody, marginBottom: 8 }}>{T2('Alternative group')}</div>
              <div className="dm-hrow" style={{ display: 'flex', gap: 8 }}>
                <input value={altGroupBuf} onChange={function(e) { setAltGroupBuf(e.target.value); }} className="dm-in"
                  placeholder={T2('e.g. paneer-choice')} disabled={!isAdmin}
                  style={inp} />
                {isAdmin && (
                  <button onClick={saveAltGroup} disabled={!!saving || altSame} className="dm-btn"
                    style={saveBtn(!!saving || altSame, saving === 'altgroup')}>
                    {saving === 'altgroup' ? T2('Saving…') : T2('Save')}
                  </button>
                )}
              </div>
              <div style={help}>
                {T2('Same tag on two dishes shows them as "Dish X / Dish Y". Leave blank for a normal dish.')}
              </div>
              {altGroupSiblings.length > 0 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: K.brandText, marginTop: 10, fontWeight: 700, padding: '5px 12px', borderRadius: K.rPill, background: K.brandBg, border: '1px solid ' + K.brandBorder }}>
                  <Icon name="link" size={13} strokeWidth={2} />
                  {T2('Shared with: ')}{altGroupSiblings.join(', ')}
                </div>
              )}

              {/* Package-specific override — same idea as "Within this package"
                  above: the tag/blank above is catalogue-wide, this lets one
                  package group (or ungroup) this dish without touching any
                  other package that uses it. Only shown when opened from
                  inside a package's own section editor. */}
              {pkgName && (
                <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid ' + K.line }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: K.textBody, marginBottom: 8 }}>
                    {T2('Within this package')} ({pkgName})
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input value={pkgAltGroupBuf} onChange={function(e) { setPkgAltGroupBuf(e.target.value); }} className="dm-in"
                      placeholder={T2('e.g. paneer-choice')} disabled={!isAdmin}
                      style={inp} />
                    {isAdmin && (
                      <button onClick={savePkgAltGroupOverride} disabled={!!saving} className="dm-btn"
                        style={saveBtn(!!saving, saving === 'pkgaltgroup')}>
                        {saving === 'pkgaltgroup' ? T2('Saving…') : T2('Save')}
                      </button>
                    )}
                    {isAdmin && pkgAltGroupHasOverride && (
                      <button onClick={resetPkgAltGroupOverride} disabled={!!saving} className="dm-btn"
                        style={{ ...ghostBtn, cursor: saving ? 'wait' : 'pointer', opacity: saving ? 0.5 : 1 }}>
                        {T2('Use catalogue default')}
                      </button>
                    )}
                  </div>
                  <div style={help}>
                    {pkgAltGroupHasOverride
                      ? T2('Custom tag for this package only.')
                      : T2('Uses the tag above. Save a different one to change it for this package only.')}
                  </div>
                </div>
              )}
            </div>
          </div>
          </>
        ))}

        {/* ══ Card 2 — SOP & recipe mapping: which kitchen write-up or
            inventory item this dish draws from. ══ */}
        {card('book', 'ok', T2('SOP & recipe mapping'), T2('Linked recipe or store item'), (
          <>
          {/* SOP / recipe category — which grouping this dish shows under in Build Menu */}
          <div>
            <label className="dm-lbl" style={lbl}>
              {T2('SOP / recipe section')}
              {!detailCatExplicit && <span style={{ textTransform: 'none', fontWeight: 500, letterSpacing: 0 }}> — {T2('best guess')}</span>}
            </label>
            <div className="dm-cats" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(RECIPE_DB.cats || []).map(function(c) {
                // getCatIdForDish always guesses SOMETHING even with no explicit
                // tag — "active" (solid) means this dish is explicitly tagged
                // here; "guessed" (dashed outline) means it's only resolving
                // here by fuzzy fallback, so clearing the tag visibly looks
                // cleared instead of silently re-landing on the same pill.
                var active = detailCatExplicit === c.id;
                var guessed = !detailCatExplicit && detailCatId === c.id;
                return (
                  <button key={c.id} onClick={function() { if (isAdmin) saveCat(active ? null : c.id); }} disabled={!isAdmin || !!saving} className="dm-btn"
                    style={{ padding: '8px 15px', borderRadius: K.rPill, fontFamily: K.fontBody, fontSize: 13, fontWeight: active ? 700 : 500, lineHeight: 1,
                      cursor: isAdmin ? 'pointer' : 'default',
                      background: active ? K.brand : K.surface, color: active ? '#fff' : (guessed ? K.textMuted : K.textBody),
                      border: (guessed ? '1px dashed ' : '1px solid ') + (active ? K.brand : K.lineStrong), opacity: saving === 'cat' ? 0.6 : 1,
                      boxShadow: active ? '0 3px 10px rgba(28,61,43,.2)' : 'none' }}>
                    {c.icon} <span className="dm-cat-n">{c.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {divider}

          {/* Type toggle */}
          <div>
            <label className="dm-lbl" style={lbl}>{T2('Mapping type')}</label>
            <div className="dm-mtype" style={segWrap}>
              {seg(type === 'sop', K.ok, function() { setType('sop'); }, false, 'SOP ' + T2('recipe'))}
              {seg(type === 'store', K.teal, function() { setType('store'); loadStoreItems(); }, false, T2('Inventory'))}
            </div>
            <div style={help}>{T2('Only one can be linked.')}</div>
          </div>

          {/* SOP picker */}
          {type === 'sop' && (
          <div className="dm-pick" style={{ marginTop: 16, padding: 16, background: detailSopExplicit ? K.okBg : (detailSop ? K.idleBg : K.okBg), border: '1px solid ' + (detailSopExplicit ? K.okBorder : (detailSop ? K.lineStrong : K.okBorder)), borderRadius: K.rMd }}>
            <div className="dm-pick-st" style={{ fontSize: 13.5, color: detailSopExplicit ? K.ok : (detailSop ? K.textMuted : K.ok), marginBottom: 10, fontWeight: 700 }}>
              {detailSopExplicit
                ? T2('Currently linked to: ') + detailSopExplicit.n
                : detailSop
                  ? T2('Not linked. Closest match: ') + detailSop.n
                  : T2('No SOP recipe linked yet.')}
            </div>
            <input value={sopSearch} onChange={function(e) { setSopSearch(e.target.value); }} className="dm-in"
              placeholder={T2('Search recipes to link…')} disabled={!isAdmin}
              style={{ ...inp, width: '100%', flex: 'none', marginBottom: 10 }} />
            <div className="dm-plist" style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid ' + K.line, borderRadius: K.rMd, background: K.surface }}>
              {recipesFiltered.map(function(r) {
                var linked = detailSopExplicit && detailSopExplicit.n === r.n;
                return (
                  <div key={r.n} className="dm-row" onClick={function() { if (isAdmin && !saving) saveSop(r.n); }}
                    style={{ padding: '11px 14px', fontSize: 13.5, cursor: isAdmin ? 'pointer' : 'default', borderBottom: '1px solid ' + K.lineSoft, ...(linked ? { background: K.okBg } : null), color: linked ? K.ok : K.text, fontWeight: linked ? 700 : 400, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span>{r.n}</span>
                    <span style={{ color: K.textFaint, fontSize: 12 }}>{r.cat}</span>
                  </div>
                );
              })}
              {recipesFiltered.length === 0 && (
                <div style={{ padding: '14px 12px', fontSize: 13, color: K.textMuted, textAlign: 'center' }}>{T2('No matching recipes.')}</div>
              )}
            </div>
            {isAdmin && (
              <div className="dm-pick-clear" style={{ marginTop: 12, textAlign: 'right' }}>
                <button onClick={clearSop} disabled={!!saving} className="dm-btn"
                  style={{ padding: '8px 14px', borderRadius: K.rMd, background: 'transparent', border: '1px dashed ' + K.lineStrong, color: K.textMuted, fontFamily: K.fontBody, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  {T2('Mark as no SOP')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inventory picker */}
        {type === 'store' && (
          <div className="dm-pick" style={{ marginTop: 16, padding: 16, background: K.tealBg, border: '1px solid ' + K.tealBorder, borderRadius: K.rMd }}>
            <div className="dm-pick-st" style={{ fontSize: 13.5, color: K.teal, marginBottom: 10, fontWeight: 700 }}>
              {detailStore ? T2('Currently linked to: ') + detailStore.ops_item_name + ' · ' + (detailStore.qty_per_cover || 1) + ' ' + (detailStore.ops_item_unit || '') + '/pax' : T2('No inventory item linked yet.')}
            </div>
            {storeItemsLoading && <div style={{ fontSize: 13, color: K.textMuted, padding: '8px' }}>{T2('Loading Ops items…')}</div>}
            {!storeItemsLoading && (
              <React.Fragment>
                <input value={storeSearch} onChange={function(e) { setStoreSearch(e.target.value); }} className="dm-in"
                  placeholder={T2('Search Ops inventory…')} disabled={!isAdmin}
                  style={{ ...inp, width: '100%', flex: 'none', marginBottom: 10 }} />
                <div className="dm-plist" style={{ maxHeight: 170, overflowY: 'auto', border: '1px solid ' + K.line, borderRadius: K.rMd, background: K.surface, marginBottom: 12 }}>
                  {storeItemsFiltered.map(function(it) {
                    var picked = storeItemPick === it.id;
                    return (
                      <div key={it.id} className="dm-row" onClick={function() { if (isAdmin) setStoreItemPick(it.id); }}
                        style={{ padding: '11px 14px', fontSize: 13.5, cursor: isAdmin ? 'pointer' : 'default', borderBottom: '1px solid ' + K.lineSoft, ...(picked ? { background: K.tealBg } : null), color: picked ? K.teal : K.text, fontWeight: picked ? 700 : 400, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                        <span>{it.name}</span>
                        <span style={{ color: K.textFaint, fontSize: 12 }}>{it.unit}</span>
                      </div>
                    );
                  })}
                  {storeItemsFiltered.length === 0 && (
                    <div style={{ padding: '14px 12px', fontSize: 13, color: K.textMuted, textAlign: 'center' }}>{T2('No matching items.')}</div>
                  )}
                </div>
                <div className="dm-qty" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: K.textBody }}>{T2('Qty per cover')}:</span>
                  <input value={storeQtyBuf} onChange={function(e) { setStoreQtyBuf(e.target.value); }} className="dm-in"
                    type="number" step="0.1" min="0" disabled={!isAdmin}
                    style={{ ...inp, flex: 'none', width: 100, padding: '9px 12px' }} />
                  {isAdmin && (
                    <button onClick={saveStore} disabled={!!saving || !storeItemPick} className="dm-btn"
                      style={{ ...saveBtn(!!saving || !storeItemPick, false, K.teal), marginLeft: 'auto', boxShadow: (saving || !storeItemPick) ? 'none' : '0 4px 12px rgba(14,148,136,.25)' }}>
                      {saving === 'store' ? T2('Saving…') : T2('Link')}
                    </button>
                  )}
                </div>
                {detailStore && isAdmin && (
                  <div className="dm-pick-clear" style={{ textAlign: 'right' }}>
                    <button onClick={clearStore} disabled={!!saving} className="dm-btn"
                      style={{ padding: '8px 14px', borderRadius: K.rMd, background: 'transparent', border: '1px dashed ' + K.lineStrong, color: K.textMuted, fontFamily: K.fontBody, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                      {T2('Remove inventory mapping')}
                    </button>
                  </div>
                )}
              </React.Fragment>
            )}
          </div>
        )}
          </>
        ))}
        </div>
        {/* /dm-cols */}

        </div>
        {/* /scrolling body */}

      {/* In-app confirm. KModal portals to document.body, but React still bubbles
          its clicks up the component tree, so stop them here or a click on its
          scrim would also hit this component's own click-outside-to-close. */}
      <div onClick={function(e) { e.stopPropagation(); }}>
        <KModal open={!!confirmState} toneName={confirmState && confirmState.tone ? confirmState.tone : 'danger'}
          icon={confirmState && confirmState.icon ? confirmState.icon : 'alert'}
          title={confirmState ? confirmState.title : ''}
          body={confirmState ? confirmState.message : ''}
          confirmLabel={confirmState ? confirmState.confirmLabel : ''}
          confirmIcon={confirmState ? confirmState.confirmIcon : undefined}
          cancelLabel={T2('Cancel')}
          onConfirm={function() { answerConfirm(true); }}
          onClose={function() { answerConfirm(false); }} />
      </div>
        {/* Footer actions — pinned so Retire / Done are always reachable */}
        <div className="dm-foot" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: isPhone ? '12px 16px calc(12px + env(safe-area-inset-bottom, 0px))' : '16px 28px 22px', borderTop: '1px solid ' + K.modalLine, background: K.modalBg, flexShrink: 0 }}>
          {isAdmin && allowDeactivate ? (
            <button onClick={handleDeactivate} disabled={!!saving} className="dm-btn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '11px 18px', borderRadius: K.rMd, background: K.surface, border: '1px solid ' + K.dangerBorder, color: K.danger, fontFamily: K.fontBody, fontSize: 13.5, fontWeight: 700, lineHeight: 1, cursor: saving === 'deact' ? 'wait' : 'pointer' }}>
              <Icon name="trash" size={15} strokeWidth={1.9} /> {T2('Retire dish')}
            </button>
          ) : <span />}
          <button onClick={safeClose} className="dm-btn"
            style={{ ...saveBtn(false, false), minWidth: isPhone ? 112 : 120 }}>
            {T2('Done')}
          </button>
        </div>

      </div>
    </div>
  );
}

export default DishMappingModal;