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
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import {
  RECIPE_DB,
  upsertDishHindi, DISH_HINDI_MAP,
  resolveDishStore, upsertDishStoreMap,
  DISH_NAME_MAP, packagesContainingDish, findRecipeForDish,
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
  var isAdmin         = currentUser && (currentUser.role === 'admin' || currentUser.role === 'headchef');

  // ── State (all modal-scoped) ───────────────────────────────────────
  var [hindiBuf, setHindiBuf]           = useState('');
  var [saving, setSaving]               = useState(''); // '' | 'hindi' | 'sop' | 'store' | 'deact' | 'cat'
  var [type, setType]                   = useState('sop'); // 'sop' | 'store'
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

  // Escape key to close
  useEffect(function() {
    if (!dishName) return;
    function onKey(e) { if (e.key === 'Escape') safeClose(); }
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
    if (!window.confirm(T2('Mark "') + dishName + T2('" as intentionally having no SOP?'))) return;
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
    if (!window.confirm(T2('Remove inventory mapping for "') + dishName + '"?')) return;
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
    if (!window.confirm(T2('Remove "') + dishName + T2('" from package "') + pkgName + '"?')) return;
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
    var warn = T2('Retire "') + dishName + T2('"?');
    if (pkgs.length > 0) warn += '\n\n⚠ ' + T2('Still used in ') + pkgs.length + T2(' package(s): ') + pkgs.slice(0, 3).join(', ') + (pkgs.length > 3 ? '…' : '') + T2('. Retiring hides it from the library but keeps it in those packages.');
    if (!window.confirm(warn)) return;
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

  return (
    <div onClick={safeClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={function(e) { e.stopPropagation(); }}
        style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 560, width: '100%', maxHeight: '85vh', overflow: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.3)' }}>

        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14, gap: 10 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text }}>{dishName}</div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
              {detailPkgs.length > 0 ? T2('Used in ') + detailPkgs.length + T2(' package(s)') : T2('Not used in any package')}
            </div>
          </div>
          <button onClick={safeClose}
            style={{ background: 'transparent', border: 'none', color: C.muted, fontSize: 20, cursor: 'pointer', padding: 4 }}>×</button>
        </div>

        {/* Hindi */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>{T2('Hindi')}</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input value={hindiBuf} onChange={function(e) { setHindiBuf(e.target.value); }}
              placeholder={T2('Hindi name…')} disabled={!isAdmin}
              style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + C.border, background: C.bg, fontSize: 13, color: C.text }} />
            {isAdmin && (
              <button onClick={function() { setHindiBuf(transliterateName(dishName)); }}
                title={T2('Auto-transliterate (Sanscript ITRANS)')}
                disabled={!!saving}
                style={{ padding: '6px 10px', borderRadius: 6, background: C.bg, border: '1px solid ' + C.border, fontSize: 11, color: C.text, cursor: 'pointer', fontWeight: 600 }}>🅷</button>
            )}
            {isAdmin && (
              <button onClick={saveHindi} disabled={!!saving || (hindiBuf || '') === (DISH_HINDI_MAP[dishName] || '')}
                style={{ padding: '6px 14px', borderRadius: 6, background: C.green, border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: saving === 'hindi' ? 'wait' : 'pointer', opacity: (saving || (hindiBuf || '') === (DISH_HINDI_MAP[dishName] || '')) ? 0.5 : 1 }}>
                {saving === 'hindi' ? T2('Saving…') : T2('Save')}
              </button>
            )}
          </div>
        </div>

        {/* ══ Component 1 — Menu & package mapping: where this dish lives
            when building a menu, and who's using it. ══ */}
        <div style={{ marginBottom: 14, padding: 14, borderRadius: 10, border: '1px solid ' + C.border, borderLeft: '3px solid ' + C.wine }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
            <span style={{ width: 20, height: 20, borderRadius: 6, flexShrink: 0, background: C.wine, color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>1</span>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: C.text }}>{T2('Menu & package mapping')}</div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>{T2("Where this dish lives when building a menu, and who's using it.")}</div>
            </div>
          </div>

          {/* Menu section — real catalogue placement (dishes_master.section_id),
              the same two-level Sections-tab tree the Items-tab builder
              already browses, now editable right here instead of only from
              the Sections tab. */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>{T2('Menu section')}</div>
            {sectionsLoading && <div style={{ fontSize: 11, color: C.muted }}>{T2('Loading sections…')}</div>}
            {!sectionsLoading && menuSectionGroups.length === 0 && (
              <div style={{ fontSize: 11, color: C.faint, fontStyle: 'italic' }}>{T2('No catalogue sections yet — add one from the Sections tab.')}</div>
            )}
            {!sectionsLoading && menuSectionGroups.length > 0 && (
              <SectionPillPicker groups={menuSectionGroups} value={detailSectionIds} searchable multiSelect
                accent={C.wine}
                onChange={function(id) { saveMenuSection(id); }} T2={T2} />
            )}
            <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>
              {T2('Tap to tag this dish into a section, tap again to remove it — a dish can belong to more than one.')}
            </div>
          </div>

          <div style={{ height: 1, background: C.borderLight, margin: '12px 0' }} />

          {/* Packages usage — assign / remove */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>{T2('Used in packages')} <span style={{ color: C.faint, fontWeight: 400 }}>({detailPkgs.length})</span></span>
              {isAdmin && available.length > 0 && (
                <button onClick={function() { setPkgAddOpen(!pkgAddOpen); setPkgSearch(''); }} disabled={!!pkgSaving}
                  style={{ fontSize: 11, padding: '3px 10px', borderRadius: 12, background: pkgAddOpen ? C.wine : 'transparent', color: pkgAddOpen ? '#fff' : C.wine, border: '1px solid ' + C.wine, cursor: pkgSaving ? 'wait' : 'pointer', fontWeight: 600 }}>
                  {pkgAddOpen ? '× ' + T2('Close') : '+ ' + T2('Add to package')}
                </button>
              )}
            </div>

            {detailPkgs.length > 0 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: pkgAddOpen ? 8 : 0 }}>
                {detailPkgs.map(function(p) {
                  var isSaving = pkgSaving === p;
                  return (
                    <div key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 11, padding: '2px 4px 2px 8px', borderRadius: 10, background: C.bg, color: C.text, border: '1px solid ' + C.borderLight, opacity: isSaving ? 0.5 : 1 }}>
                      <span onClick={function() { onClose(); onJumpToPackage(p); }} style={{ cursor: 'pointer' }}>{p} →</span>
                      {isAdmin && (
                        <button onClick={function() { handleRemoveFromPackage(p); }} disabled={!!pkgSaving}
                          title={T2('Remove from ') + p}
                          style={{ background: 'transparent', border: 'none', color: C.red, fontSize: 13, cursor: pkgSaving ? 'not-allowed' : 'pointer', padding: '0 4px', lineHeight: 1, fontWeight: 700 }}>×</button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {detailPkgs.length === 0 && !pkgAddOpen && (
              <div style={{ fontSize: 11, color: C.faint, fontStyle: 'italic' }}>{T2('Not used in any package.')}</div>
            )}

            {pkgAddOpen && (
              <div style={{ marginTop: 4, padding: 8, background: C.bg, border: '1px solid ' + C.borderLight, borderRadius: 6 }}>
                <input value={pkgSearch} onChange={function(e) { setPkgSearch(e.target.value); }}
                  placeholder={T2('Search packages…')} autoFocus disabled={!!pkgSaving}
                  style={{ width: '100%', padding: '5px 10px', borderRadius: 4, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text, boxSizing: 'border-box', marginBottom: 6 }} />
                <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid ' + C.borderLight, borderRadius: 4, background: C.surface }}>
                  {availFiltered.length === 0 && (
                    <div style={{ padding: '8px 10px', fontSize: 11, color: C.muted, textAlign: 'center' }}>
                      {available.length === 0 ? T2('Already in every package.') : T2('No matches.')}
                    </div>
                  )}
                  {availFiltered.map(function(p) {
                    var isSaving = pkgSaving === p;
                    return (
                      <div key={p} onClick={function() { if (!pkgSaving) handleAddToPackage(p); }}
                        style={{ padding: '5px 10px', fontSize: 12, cursor: pkgSaving ? 'wait' : 'pointer', borderBottom: '1px solid ' + C.borderLight, color: C.text, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: isSaving ? 0.5 : 1 }}>
                        <span>{p}</span>
                        {isSaving ? <span style={{ fontSize: 10, color: C.muted }}>{T2('Adding…')}</span> : <span style={{ fontSize: 12, color: C.wine, fontWeight: 700 }}>+</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div style={{ height: 1, background: C.borderLight, margin: '12px 0' }} />

          {/* Auto-select — a dish that's an either/or choice inside an
              otherwise-normal section (e.g. Dish X / Dish Y in Main Course)
              shouldn't be bulk-added as a package default, and an alt_group
              tag lets a client-facing preview still show the choice joined
              even after the event resolves to just one of them. */}
          <div style={{ padding: 10, background: C.bg, border: '1px solid ' + C.borderLight, borderRadius: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: isAdmin ? 'pointer' : 'default' }}>
              <input type="checkbox" checked={noAutoBuf} disabled={!isAdmin || !!saving}
                onChange={function() { saveNoAutoSelect(!noAutoBuf); }}
                style={{ width: 15, height: 15, cursor: isAdmin ? 'pointer' : 'default' }} />
              <span style={{ fontSize: 12, fontWeight: 600, color: C.text }}>{T2("Don't auto-select by default")}</span>
            </label>
            <div style={{ fontSize: 10, color: C.faint, marginTop: 3, marginLeft: 23 }}>
              {T2('Shows as an option when building the menu, but is never bulk-added when the package is first assigned or "Load defaults" is used — for a choice between a couple of dishes inside this section.')}
            </div>

            {/* Package-specific override — the checkbox above is catalogue-wide
                (every package that uses this dish), which doesn't fit a dish
                that should auto-select in some packages but not others. Only
                shown when this modal was opened from inside a package's own
                section editor, where there's an actual package to scope it to. */}
            {pkgName && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid ' + C.borderLight }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>
                  {T2('Within this package')} ({pkgName})
                </div>
                <div style={{ display: 'flex', gap: 4, background: C.surface, borderRadius: 6, padding: 3, width: 'fit-content', border: '1px solid ' + C.borderLight }}>
                  <button onClick={function() { if (isAdmin) savePkgOverride('default'); }} disabled={!isAdmin || !!saving}
                    style={{ padding: '5px 12px', borderRadius: 4, background: pkgOverrideBuf === 'default' ? '#3B6D11' : 'transparent', color: pkgOverrideBuf === 'default' ? '#fff' : C.muted, border: 'none', fontSize: 11.5, fontWeight: 600, cursor: isAdmin ? 'pointer' : 'default' }}>
                    {T2('Use catalogue default')}
                  </button>
                  <button onClick={function() { if (isAdmin) savePkgOverride('always'); }} disabled={!isAdmin || !!saving}
                    style={{ padding: '5px 12px', borderRadius: 4, background: pkgOverrideBuf === 'always' ? '#3B6D11' : 'transparent', color: pkgOverrideBuf === 'always' ? '#fff' : C.muted, border: 'none', fontSize: 11.5, fontWeight: 600, cursor: isAdmin ? 'pointer' : 'default' }}>
                    {T2('Always auto-select here')}
                  </button>
                  <button onClick={function() { if (isAdmin) savePkgOverride('never'); }} disabled={!isAdmin || !!saving}
                    style={{ padding: '5px 12px', borderRadius: 4, background: pkgOverrideBuf === 'never' ? '#3B6D11' : 'transparent', color: pkgOverrideBuf === 'never' ? '#fff' : C.muted, border: 'none', fontSize: 11.5, fontWeight: 600, cursor: isAdmin ? 'pointer' : 'default' }}>
                    {T2('Never auto-select here')}
                  </button>
                </div>
                <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>
                  {T2('Overrides the catalogue setting above, only for this one package — other packages using this dish are unaffected.')}
                </div>
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>{T2('Alternative group')}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input value={altGroupBuf} onChange={function(e) { setAltGroupBuf(e.target.value); }}
                  placeholder={T2('e.g. mc-paneer-choice — same tag as its alternative(s)')} disabled={!isAdmin}
                  style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text, boxSizing: 'border-box' }} />
                {isAdmin && (
                  <button onClick={saveAltGroup} disabled={!!saving || altGroupBuf.trim() === ((DISH_MASTER[dishName] && DISH_MASTER[dishName].alt_group) || '')}
                    style={{ padding: '6px 14px', borderRadius: 6, background: C.green, border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: saving === 'altgroup' ? 'wait' : 'pointer', opacity: (saving || altGroupBuf.trim() === ((DISH_MASTER[dishName] && DISH_MASTER[dishName].alt_group) || '')) ? 0.5 : 1 }}>
                    {saving === 'altgroup' ? T2('Saving…') : T2('Save')}
                  </button>
                )}
              </div>
              <div style={{ fontSize: 10, color: C.faint, marginTop: 3 }}>
                {T2('Give Dish X and Dish Y the same tag and a client-facing menu preview shows them joined as "Dish X / Dish Y" — leave blank for a normal dish.')}
              </div>
              {altGroupSiblings.length > 0 && (
                <div style={{ fontSize: 10.5, color: C.wine, marginTop: 5, fontWeight: 600 }}>
                  ⚭ {T2('Shared with: ')}{altGroupSiblings.join(', ')}
                </div>
              )}

              {/* Package-specific override — same idea as "Within this package"
                  above: the tag/blank above is catalogue-wide, this lets one
                  package group (or ungroup) this dish without touching any
                  other package that uses it. Only shown when opened from
                  inside a package's own section editor. */}
              {pkgName && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid ' + C.borderLight }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>
                    {T2('Within this package')} ({pkgName})
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input value={pkgAltGroupBuf} onChange={function(e) { setPkgAltGroupBuf(e.target.value); }}
                      placeholder={T2('e.g. mc-paneer-choice — leave blank for no group in this package')} disabled={!isAdmin}
                      style={{ flex: 1, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text, boxSizing: 'border-box' }} />
                    {isAdmin && (
                      <button onClick={savePkgAltGroupOverride} disabled={!!saving}
                        style={{ padding: '6px 14px', borderRadius: 6, background: C.green, border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: saving === 'pkgaltgroup' ? 'wait' : 'pointer', opacity: saving ? 0.5 : 1 }}>
                        {saving === 'pkgaltgroup' ? T2('Saving…') : T2('Save')}
                      </button>
                    )}
                    {isAdmin && pkgAltGroupHasOverride && (
                      <button onClick={resetPkgAltGroupOverride} disabled={!!saving}
                        style={{ padding: '6px 14px', borderRadius: 6, background: 'transparent', border: '1px solid ' + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: saving ? 'wait' : 'pointer', opacity: saving ? 0.5 : 1 }}>
                        {T2('Use catalogue default')}
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>
                    {pkgAltGroupHasOverride
                      ? T2('This package overrides the catalogue tag above — other packages using this dish are unaffected.')
                      : T2('Currently following the catalogue tag above. Save a different tag (or save blank for no group) to override it just for this package.')}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ══ Component 2 — SOP & recipe mapping: which kitchen write-up or
            inventory item this dish draws from. ══ */}
        <div style={{ marginBottom: 14, padding: 14, borderRadius: 10, border: '1px solid ' + C.border, borderLeft: '3px solid #3B6D11' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 12 }}>
            <span style={{ width: 20, height: 20, borderRadius: 6, flexShrink: 0, background: '#3B6D11', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>2</span>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: C.text }}>{T2('SOP & recipe mapping')}</div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>{T2('Which kitchen write-up or inventory item this dish draws from.')}</div>
            </div>
          </div>

          {/* SOP / recipe category — which grouping this dish shows under in Build Menu */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>
              {T2('SOP / recipe section')}
              {!detailCatExplicit && <span style={{ textTransform: 'none', fontWeight: 400 }}> — {T2('unset, showing best guess')}</span>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(RECIPE_DB.cats || []).map(function(c) {
                // getCatIdForDish always guesses SOMETHING even with no explicit
                // tag — "active" (solid) means this dish is explicitly tagged
                // here; "guessed" (dashed outline) means it's only resolving
                // here by fuzzy fallback, so clearing the tag visibly looks
                // cleared instead of silently re-landing on the same pill.
                var active = detailCatExplicit === c.id;
                var guessed = !detailCatExplicit && detailCatId === c.id;
                return (
                  <button key={c.id} onClick={function() { if (isAdmin) saveCat(active ? null : c.id); }} disabled={!isAdmin || !!saving}
                    style={{ padding: '5px 12px', borderRadius: 16, fontSize: 11, fontWeight: active ? 700 : 500,
                      cursor: isAdmin ? 'pointer' : 'default',
                      background: active ? '#3B6D11' : 'transparent', color: active ? '#fff' : (guessed ? C.muted : C.text),
                      border: (guessed ? '1px dashed ' : '1px solid ') + (active ? '#3B6D11' : C.border), opacity: saving === 'cat' ? 0.6 : 1 }}>
                    {c.icon} {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Type toggle */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>{T2('Mapping type')}</div>
            <div style={{ display: 'flex', gap: 4, background: C.bg, borderRadius: 6, padding: 3, width: 'fit-content' }}>
              <button onClick={function() { setType('sop'); }}
                style={{ padding: '5px 14px', borderRadius: 4, background: type === 'sop' ? '#3B6D11' : 'transparent', color: type === 'sop' ? '#fff' : C.muted, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>SOP {T2('recipe')}</button>
              <button onClick={function() { setType('store'); loadStoreItems(); }}
                style={{ padding: '5px 14px', borderRadius: 4, background: type === 'store' ? '#0F6E56' : 'transparent', color: type === 'store' ? '#fff' : C.muted, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>{T2('Inventory')}</button>
            </div>
            <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>{T2('Mutually exclusive — picking one clears the other.')}</div>
          </div>

          {/* SOP picker */}
          {type === 'sop' && (
          <div style={{ marginBottom: 14, padding: 10, background: '#F5FAF0', border: '1px solid ' + C.borderLight, borderRadius: 8 }}>
            <div style={{ fontSize: 11, color: '#3B6D11', marginBottom: 6, fontWeight: 600 }}>
              {detailSop ? T2('Currently linked to: ') + detailSop.n : T2('No SOP recipe linked yet.')}
            </div>
            <input value={sopSearch} onChange={function(e) { setSopSearch(e.target.value); }}
              placeholder={T2('Search recipes to link…')} disabled={!isAdmin}
              style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text, boxSizing: 'border-box', marginBottom: 6 }} />
            <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid ' + C.borderLight, borderRadius: 6, background: C.surface }}>
              {recipesFiltered.map(function(r) {
                var linked = detailSop && detailSop.n === r.n;
                return (
                  <div key={r.n} onClick={function() { if (isAdmin && !saving) saveSop(r.n); }}
                    style={{ padding: '5px 10px', fontSize: 11, cursor: isAdmin ? 'pointer' : 'default', borderBottom: '1px solid ' + C.borderLight, background: linked ? '#EAF3DE' : 'transparent', color: linked ? '#3B6D11' : C.text, fontWeight: linked ? 600 : 400, display: 'flex', justifyContent: 'space-between' }}>
                    <span>{r.n}</span>
                    <span style={{ color: C.faint, fontSize: 10 }}>{r.cat}</span>
                  </div>
                );
              })}
              {recipesFiltered.length === 0 && (
                <div style={{ padding: '8px 10px', fontSize: 11, color: C.muted, textAlign: 'center' }}>{T2('No matching recipes.')}</div>
              )}
            </div>
            {isAdmin && (
              <div style={{ marginTop: 6, textAlign: 'right' }}>
                <button onClick={clearSop} disabled={!!saving}
                  style={{ padding: '4px 10px', borderRadius: 6, background: 'transparent', border: '1px dashed ' + C.border, color: C.muted, fontSize: 11, cursor: 'pointer' }}>
                  {T2('Mark as no SOP')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inventory picker */}
        {type === 'store' && (
          <div style={{ marginBottom: 14, padding: 10, background: '#F0FAF5', border: '1px solid ' + C.borderLight, borderRadius: 8 }}>
            <div style={{ fontSize: 11, color: '#0F6E56', marginBottom: 6, fontWeight: 600 }}>
              {detailStore ? T2('Currently linked to: ') + detailStore.ops_item_name + ' · ' + (detailStore.qty_per_cover || 1) + ' ' + (detailStore.ops_item_unit || '') + '/pax' : T2('No inventory item linked yet.')}
            </div>
            {storeItemsLoading && <div style={{ fontSize: 11, color: C.muted, padding: '8px' }}>{T2('Loading Ops items…')}</div>}
            {!storeItemsLoading && (
              <React.Fragment>
                <input value={storeSearch} onChange={function(e) { setStoreSearch(e.target.value); }}
                  placeholder={T2('Search Ops inventory…')} disabled={!isAdmin}
                  style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text, boxSizing: 'border-box', marginBottom: 6 }} />
                <div style={{ maxHeight: 120, overflowY: 'auto', border: '1px solid ' + C.borderLight, borderRadius: 6, background: C.surface, marginBottom: 6 }}>
                  {storeItemsFiltered.map(function(it) {
                    var picked = storeItemPick === it.id;
                    return (
                      <div key={it.id} onClick={function() { if (isAdmin) setStoreItemPick(it.id); }}
                        style={{ padding: '5px 10px', fontSize: 11, cursor: isAdmin ? 'pointer' : 'default', borderBottom: '1px solid ' + C.borderLight, background: picked ? '#E1F5EE' : 'transparent', color: picked ? '#0F6E56' : C.text, fontWeight: picked ? 600 : 400, display: 'flex', justifyContent: 'space-between' }}>
                        <span>{it.name}</span>
                        <span style={{ color: C.faint, fontSize: 10 }}>{it.unit}</span>
                      </div>
                    );
                  })}
                  {storeItemsFiltered.length === 0 && (
                    <div style={{ padding: '8px 10px', fontSize: 11, color: C.muted, textAlign: 'center' }}>{T2('No matching items.')}</div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: C.muted }}>{T2('Qty per cover')}:</span>
                  <input value={storeQtyBuf} onChange={function(e) { setStoreQtyBuf(e.target.value); }}
                    type="number" step="0.1" min="0" disabled={!isAdmin}
                    style={{ width: 80, padding: '4px 8px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12, color: C.text }} />
                  {isAdmin && (
                    <button onClick={saveStore} disabled={!!saving || !storeItemPick}
                      style={{ padding: '5px 14px', borderRadius: 6, background: '#0F6E56', border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: (saving || !storeItemPick) ? 'not-allowed' : 'pointer', opacity: (saving || !storeItemPick) ? 0.5 : 1, marginLeft: 'auto' }}>
                      {saving === 'store' ? T2('Saving…') : T2('Link')}
                    </button>
                  )}
                </div>
                {detailStore && isAdmin && (
                  <div style={{ textAlign: 'right' }}>
                    <button onClick={clearStore} disabled={!!saving}
                      style={{ padding: '4px 10px', borderRadius: 6, background: 'transparent', border: '1px dashed ' + C.border, color: C.muted, fontSize: 11, cursor: 'pointer' }}>
                      {T2('Remove inventory mapping')}
                    </button>
                  </div>
                )}
              </React.Fragment>
            )}
          </div>
        )}
        </div>

        {/* Footer actions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, paddingTop: 12, borderTop: '1px solid ' + C.border }}>
          {isAdmin && allowDeactivate ? (
            <button onClick={handleDeactivate} disabled={!!saving}
              style={{ padding: '6px 12px', borderRadius: 6, background: 'transparent', border: '1px solid ' + C.redBorder, color: C.red, fontSize: 12, fontWeight: 600, cursor: saving === 'deact' ? 'wait' : 'pointer' }}>
              🗑 {T2('Retire dish')}
            </button>
          ) : <span />}
          <button onClick={safeClose}
            style={{ padding: '6px 14px', borderRadius: 6, background: C.text, border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
            {T2('Done')}
          </button>
        </div>

      </div>
    </div>
  );
}

export default DishMappingModal;