// Ambria FnB — Menu Editor Component (Option C: Two-column transfer list)
// Available dishes left, selected menu right, grouped by SOP category
// Place in: src/components/MenuEditor.jsx
import React, { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { K } from '../utils/theme.js';
import { Icon } from './Icons.jsx';
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { RECIPE_DB, getCatIdForDish, getExplicitCatIdForDish, getAllDishes, resolveDishHindi, resolveDishStore, upsertDishCat, createCustomDishInLibrary } from '../data/recipeData.js';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS, isMenuPackageSectionsHydrated } from '../data/menuPackages.js';
import { resolveOverrideToCatalogueSectionId, packageCatalogueLinkFor, normalizeOverrideIds, normalizeExcludedIds } from '../lib/catalogueSection.js';
import { supabase } from '../lib/supabase.js';
import { getEventItemsByDept } from '../lib/eventItems.js';
import { SectionPillPicker } from './SectionPillPicker.jsx';
import { KModal } from './KitchenUI.jsx';

// pkgName/sectionOverrides/onSectionOverridesChange are optional — when the
// event this menu belongs to is tied to a package, "Selected menu" groups by
// that package's own sections (matching how the menu will actually be
// served/printed) instead of SOP category. sectionOverrides is a per-EVENT
// { [dishName]: sectionId } tag for dishes not natively listed in any of the
// package's sections (custom additions, or catalogue dishes outside it) — it
// never touches the shared package definition, only this one event's menu.
//
// `event` is optional (Dashboard's "new ODC event" usage has no saved event
// yet) — when given, it's used ONLY to read-display that event's current
// Beverage/Fruit picks (from event_items, via getEventItemsByDept). This
// editor still writes exclusively to events.menu (Kitchen's own flat list —
// see addDish below), so Beverage/Fruit dishes are shown for awareness but
// can't be added/removed here; doing that still requires the Items tab,
// which is the one place that actually persists them (and the one every
// other Beverage/Fruit-reading screen — Beverage Ops, FP print — agrees with).
// `disabled` is distinct from `locked`: `locked` means "this event's FP is
// locked" and shows warnLocked()'s specific alert; `disabled` silently blocks
// every mutation with no alert at all — for a caller mid-await on its OWN
// onChange handler (e.g. Dashboard.jsx's ODC editor while a "Quick start from
// package" delta is still being filterAutoSeedable-filtered), where any
// other edit landing in that window would race the pending one and get
// silently overwritten once it resolves. See Dashboard.jsx's menuEditorBusy.
function MenuEditor({ selected = [], onChange, lang = "en", pkgName = "", sectionOverrides = {}, onSectionOverridesChange, outsourcedDishes = [], onOutsourcedChange, locked = false, disabled = false, event = null }) {
  var T2 = function(s) { return T(s, lang); };
  var [search, setSearch] = useState("");
  var [selSearch, setSelSearch] = useState("");
  var [customDish, setCustomDish] = useState("");
  var [customSaving, setCustomSaving] = useState(false);
  var [openCats, setOpenCats] = useState({});
  // Phone: tapping an Available section opens its dishes in a bottom sheet
  // instead of unfolding them in place (a 50-dish section pushed the rest of
  // the list - and the Selected menu - several screens down). Same rows, same
  // addDish. While searching, sections still unfold in place so the matches
  // show together. Width test matches theme.js's 640px phone rules.
  var [isPhone, setIsPhone] = useState(function() {
    return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 640px)").matches;
  });
  useEffect(function() {
    if (typeof window === "undefined" || !window.matchMedia) return;
    var mq = window.matchMedia("(max-width: 640px)");
    var on = function() { setIsPhone(mq.matches); };
    if (mq.addEventListener) mq.addEventListener("change", on); else mq.addListener(on);
    return function() { if (mq.removeEventListener) mq.removeEventListener("change", on); else mq.removeListener(on); };
  }, []);
  var [catSheet, setCatSheet] = useState(null); // catId open in the phone sheet | null
  useEffect(function() {
    if (!catSheet) return;
    var onKey = function(e) { if (e.key === "Escape") setCatSheet(null); };
    document.addEventListener("keydown", onKey);
    return function() { document.removeEventListener("keydown", onKey); };
  }, [catSheet]);
  var [openSelCats, setOpenSelCats] = useState({});
  // Force re-render when Packages tab refreshes MENU_PACKAGES (see menuPackages.js)
  var [pkgVer, setPkgVer] = useState(0);
  useEffect(function(){
    var h = function(){ setPkgVer(function(v){ return v + 1; }); };
    window.addEventListener('ambria:menu-packages-refreshed', h);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', h); };
  }, []);
  var [typeFilter, setTypeFilter] = useState("all");   // all | sop | inv | unmapped
  var [libBump, setLibBump] = useState(0);

  // Read-only Beverage/Fruit picks for "Selected menu" — the real source
  // (event_items), fetched fresh whenever the event changes. Re-fetches on
  // every mount rather than caching indefinitely, since event_items can be
  // edited from the Items tab in another screen/session at any time.
  var [bevFrtByDept, setBevFrtByDept] = useState(null); // { bev:[...], frt:[...] } | null
  useEffect(function(){
    if (!event || !event.id) { setBevFrtByDept(null); return; }
    var cancelled = false;
    getEventItemsByDept(event).then(function(byDept){
      if (cancelled) return;
      setBevFrtByDept({ bev: byDept.bev || [], frt: byDept.frt || [] });
    });
    return function(){ cancelled = true; };
  }, [event && event.id]);

  // A dish's explicit tag can point at a category id that no longer exists —
  // e.g. a category that was renamed/removed, or (seen in the wild) a stale
  // cached dish_categories snapshot from before a cleanup. Treated as truthy
  // by `||` checks, a ghost id like this silently acts as its OWN distinct
  // "category" (no pill in the picker ever matches it, so there's nothing to
  // click to clear it, and Save just re-persists the same ghost id forever).
  // Anywhere a catId is checked for "is this dish really tagged", gate it
  // through this first so a dead id is treated exactly like no tag at all.
  function isRealCatId(id) { return !!id && (RECIPE_DB.cats || []).some(function(c) { return c.id === id; }); }

  // Build flat list of all dishes from Dish Library (dishes_master, not just RECIPE_DB.recipes)
  // Includes SOP-mapped, Inventory-mapped, Unmapped, and "No SOP" dishes. Retired dishes excluded.
  var allDishes = useMemo(function() {
    var raw = getAllDishes({ includeInactive: false });
    return raw.map(function(d) {
      var name = d.dish_name;
      var store = resolveDishStore(name);
      var type = store ? 'inv'
               : (d.hasRecipe ? 'sop'
               : (d.explicitNone ? 'nosop' : 'unmapped'));
      return {
        name: name,
        catId: isRealCatId(d.catId) ? d.catId : 'other',
        hindi: resolveDishHindi(name) || '',
        type: type,
      };
    });
  }, [libBump]);

  var selectedSet = new Set(selected.map(function(s) { return s.toLowerCase().trim(); }));
  var q = search.toLowerCase().trim();

  // Beverage/Fruit dishes (the event's real picks, from event_items via
  // bevFrtByDept) are folded into the SAME section grouping as Kitchen's own
  // `selected` for DISPLAY purposes, so "Build Menu" shows the whole menu in
  // its real package-section order (e.g. Refreshing Station's drinks sitting
  // where they belong, not hidden or dumped in a separate block at the
  // bottom) — but they stay read-only here (no add/remove/recat/outsource):
  // this editor still only ever WRITES events.menu, Kitchen's own list: see
  // addDish() below, and events.menu/Kitchen Tracking are deliberately
  // Kitchen-only (Beverage/Fruit keep their own Ops screens there).
  var bevFrtNames = bevFrtByDept ? (bevFrtByDept.bev || []).concat(bevFrtByDept.frt || []) : [];
  var readOnlyNameSet = new Set(bevFrtNames);
  var displayNames = (function(){
    var seen = new Set();
    var out = [];
    selected.concat(bevFrtNames).forEach(function(n){ if (!seen.has(n)) { seen.add(n); out.push(n); } });
    return out;
  })();

  // This editor writes straight to events.menu, Kitchen Hub's OWN flat dish
  // list — Beverages and Fruits are tracked separately (event_items, via each
  // dept's own Ops tab / the Items tab in Booked Functions). They're shown
  // here for browsing/visibility, but addDish() below redirects a click on
  // one of them to the Items tab instead of actually adding it, so one never
  // silently lands in events.menu as something Kitchen needs to cook.
  var NON_KITCHEN_CATS = ['beverages', 'fruits'];
  var nonKitCatIds = (RECIPE_DB.cats || [])
    .filter(function(c) { return NON_KITCHEN_CATS.indexOf((c.name || '').trim().toLowerCase()) >= 0; })
    .map(function(c) { return c.id; });

  // Available = all dishes NOT in selected, filtered by search + type filter
  var available = allDishes.filter(function(d) {
    if (selectedSet.has(d.name.toLowerCase().trim())) return false;
    if (typeFilter !== 'all' && d.type !== typeFilter) return false;
    if (q) {
      var nameHit = d.name.toLowerCase().includes(q);
      var hindiHit = d.hindi && d.hindi.toLowerCase().includes(q);
      if (!nameHit && !hindiHit) return false;
    }
    return true;
  });

  // Group available by category
  var availByCat = {};
  available.forEach(function(d) {
    if (!availByCat[d.catId]) availByCat[d.catId] = [];
    availByCat[d.catId].push(d);
  });

  // Group selected by EXPLICIT category tag only (no fuzzy fallback) — a dish
  // with no real SOP mapping (e.g. an outdoor-station add-on like Candy Floss)
  // used to get fuzzy-guessed into some semi-random category (getCatIdForDish
  // always resolves to SOMETHING, down to a hardcoded default), silently
  // hiding it from whoever's actually planning that category. Ungrouped dishes
  // now land in one shared, clearly-labelled Extras bucket instead — same
  // "explicit tag or Extras" rule the package-linked branch below already uses.
  var selByCat = {};
  displayNames.forEach(function(name) {
    var explicit = getExplicitCatIdForDish(name);
    var catId = isRealCatId(explicit) ? explicit : "__extras__";
    if (!selByCat[catId]) selByCat[catId] = [];
    selByCat[catId].push(name);
  });

  // Group selected by the package's OWN sections instead, when this event has
  // one — a dish lands under its native section if the package lists it
  // there, or under whichever section this event tagged it into via
  // sectionOverrides, or in "Extras" if neither.
  // This event has a package, but the global package-sections map hasn't
  // hydrated yet (see menuPackages.js's isMenuPackageSectionsHydrated) —
  // MENU_PACKAGE_SECTIONS[pkgName] being empty right now doesn't mean this
  // package genuinely has no sections, just that we don't know yet. Render a
  // brief loading state below instead of falling back to the generic
  // SOP-category grouping, which looked like a real (wrong) answer rather
  // than "still loading" and was flashing on a fast enough reload.
  var sectionsLoading = !!pkgName && !isMenuPackageSectionsHydrated();
  var pkgSections = pkgName ? (MENU_PACKAGE_SECTIONS[pkgName] || null) : null;
  // V85 — a subsection (e.g. Main Course > Hyderabadi Cuisine) is addressed
  // exactly like a section — same id space, just nested one level in the
  // package definition — so flatten sections+subsections into one list for
  // grouping/picking purposes. "Main Course" itself and each of its
  // subsections all become their own addressable group.
  var pkgGroups = null;
  var pkgSectionTree = null;
  if (pkgSections && pkgSections.length > 0) {
    pkgGroups = [];
    pkgSectionTree = [];
    pkgSections.forEach(function(sec) {
      pkgGroups.push({ id: sec.id, name: sec.name, sop_category: sec.sop_category });
      pkgSectionTree.push({ id: sec.id, name: sec.name, subs: (sec.subsections || []).map(function(sub) { return { id: sub.id, name: sub.name }; }) });
      (sec.subsections || []).forEach(function(sub) {
        pkgGroups.push({ id: sub.id, name: sec.name + ' › ' + sub.name, sop_category: sec.sop_category });
      });
    });
  }
  var selByPkgSection = null;
  if (pkgGroups && pkgGroups.length > 0) {
    var dishToNativeSection = {};
    pkgSections.forEach(function(sec) {
      (sec.dishes || []).forEach(function(d) { if (d) dishToNativeSection[d] = sec.id; });
      (sec.subsections || []).forEach(function(sub) {
        (sub.dishes || []).forEach(function(d) { if (d) dishToNativeSection[d] = sub.id; });
      });
    });
    var bySecId = {};
    var extras = [];
    displayNames.forEach(function(name) {
      // normalizeOverrideIds also strips any per-event exclusion marker
      // (MenuBuilderView.jsx's/EventMenuBuilderView.jsx's deselect handler,
      // used once the whole catalogue is browsable in the Items tab — see
      // catalogueSection.js's excludeMarkerFor) — without it a dish with only
      // such a marker would bucket under a bogus, unresolvable key here and
      // vanish from every pill instead of falling to Extras.
      var ovIds = normalizeOverrideIds(sectionOverrides[name]);
      // A multi-section tag (2+ ids — see useMenuItemGrouping.js's
      // groupedByPkgSection) isn't rendered as multiple pills in THIS editor;
      // take its first id so a dish never vanishes or buckets under a bogus
      // stringified-array key here.
      var ov = ovIds.length > 0 ? ovIds[0] : null;
      var nativeSecId = dishToNativeSection[name] || null;
      // A dish's native package placement loses to an exclusion marker for
      // that SAME id — without this check, this screen (an independent,
      // older reader of the same menu_section_overrides data, never migrated
      // to useMenuItemGrouping.js's own exclusion-aware pooling) kept showing
      // a dish under a section staff had just unchecked it from on the Items
      // tab.
      var excludedFromNative = !!(nativeSecId && normalizeExcludedIds(sectionOverrides[name]).indexOf(nativeSecId) !== -1);
      var secId = (nativeSecId && !excludedFromNative) ? nativeSecId : ov;
      if (secId) { if (!bySecId[secId]) bySecId[secId] = []; bySecId[secId].push(name); }
      else extras.push(name);
    });
    selByPkgSection = pkgGroups
      .map(function(g) { return { id: g.id, name: g.name, sop_category: g.sop_category, dishes: bySecId[g.id] || [], isExtras: false }; })
      .filter(function(g) { return g.dishes.length > 0; });
    if (extras.length > 0) selByPkgSection.push({ id: '__extras__', name: T2('Extras'), sop_category: '', dishes: extras, isExtras: true });
  }

  function pkgSectionIcon(sopCatName) {
    if (!sopCatName) return '✨';
    var cat = (RECIPE_DB.cats || []).find(function(c) { return c.name === sopCatName || c.id === sopCatName; });
    return (cat && cat.icon) || '🍽';
  }

  // Unified render list for "Selected menu" — package sections when the event
  // has one, SOP category otherwise.
  var selGroups = selByPkgSection
    ? selByPkgSection.map(function(g) { return { id: g.id, label: g.name, icon: pkgSectionIcon(g.sop_category), names: g.dishes, isExtras: g.isExtras }; })
    : Object.entries(selByCat).sort(function(a, b) {
        if (a[0] === '__extras__') return 1;
        if (b[0] === '__extras__') return -1;
        return a[0].localeCompare(b[0]);
      }).map(function(entry) {
        var catId = entry[0];
        var isExtras = catId === '__extras__';
        return { id: catId, label: isExtras ? T2('Extras') : catName(catId), icon: isExtras ? '✨' : catIcon(catId), names: entry[1], isExtras: isExtras };
      });

  // V89 — reassign a dish's EXPLICIT SOP category right from the Selected
  // menu list, so a fuzzy-guess miss (or a dish with no tag at all, sitting
  // in Extras) can be corrected on the spot instead of a trip to Dish
  // Library. Empty catId clears the tag, dropping it back to Extras. Same
  // pill-picker modal as adding a custom dish, opened for an EXISTING one.
  var [recat, setRecat] = useState(null); // { name, catId } | null
  var [recatSaving, setRecatSaving] = useState(false);
  function openRecat(name) {
    var explicit = getExplicitCatIdForDish(name);
    setRecat({ name: name, catId: isRealCatId(explicit) ? explicit : '' });
  }
  async function confirmRecat() {
    if (!recat) return;
    setRecatSaving(true);
    try {
      // Left blank (or pointing at a dead category id — see isRealCatId), the
      // dish goes back to genuinely uncategorized — it shows up in Kitchen
      // Hub Planning's "Unmapped" list instead of being silently folded into
      // a catch-all category it was never actually given a recipe for.
      var catId = isRealCatId(recat.catId) ? recat.catId : '';
      var res = catId
        ? await supabase.from('dish_categories').upsert({ dish_name: recat.name, category_id: catId }, { onConflict: 'dish_name' })
        : await supabase.from('dish_categories').delete().eq('dish_name', recat.name);
      if (res.error) throw res.error;
      upsertDishCat(recat.name, catId || null);
      setLibBump(function(n) { return n + 1; });
      setRecat(null);
    } catch (e) { showNotice({ tone: 'danger', icon: 'alert', title: T2('Category not saved'), body: T2('Failed to update category:') + ' ' + (e.message || e) }); }
    finally { setRecatSaving(false); }
  }

  // The 2nd onChange arg is a single-dish delta ({action, name}) — a save
  // triggered by one add/remove click should only ever touch that ONE dish
  // against the freshest server copy, never blindly resend this whole local
  // array (which can be stale relative to another tool's concurrent edit of
  // the same event — see MenuPackagesView.jsx's commitMenu/applyMenuDelta).
  // Bulk actions (quick-start/clear, below) still pass no delta: those are
  // deliberately full replaces, already gated behind an explicit confirm.
  // Notices used to be window.alert() - the browser's own grey box, outside
  // the app's look (and on a phone, a system popup over the sheet). Same text,
  // now in the app's KModal: one OK button, Esc / X / scrim close it.
  var [notice, setNotice] = useState(null); // { tone, icon, title, body } | null
  function showNotice(n) { setNotice(n); }
  function warnLocked() {
    showNotice({ tone: 'warn', icon: 'lock', title: T2('Menu is locked'), body: T2("This event's Function Plan is locked. Unlock it first to change the menu.") });
  }

  function addDish(name) {
    if (locked) { warnLocked(); return; }
    if (disabled) return;
    var explicit = getExplicitCatIdForDish(name);
    if (explicit && nonKitCatIds.indexOf(explicit) >= 0) {
      showNotice({ tone: 'brand', icon: 'drink', title: T2('Add this from the Items tab'), body: '"' + name + '" — ' + T2('Beverage and Fruit dishes are tracked separately — add this from the Items tab, not here.') });
      return;
    }
    if (!selectedSet.has(name.toLowerCase())) {
      onChange([...selected, name], { action: 'add', name: name });
    }
  }

  function removeDish(name) {
    if (locked) { warnLocked(); return; }
    if (disabled) return;
    onChange(selected.filter(function(s) { return s.toLowerCase() !== name.toLowerCase(); }), { action: 'remove', name: name });
    if (onOutsourcedChange && outsourcedSet.has(name)) {
      onOutsourcedChange(outsourcedDishes.filter(function(n) { return n !== name; }));
    }
  }

  // Outsourced (vendor-supplied) dishes are excluded from Kitchen Hub tracking
  // and Store & Inventory's ingredient demand/ordering — see menuArr() in
  // KitchenHub.jsx/EventDayTab.jsx and buildEventBags() in StoreModule.jsx.
  var outsourcedSet = new Set(outsourcedDishes || []);
  function toggleOutsourced(name) {
    if (locked) { warnLocked(); return; }
    if (disabled) return;
    if (!onOutsourcedChange) return;
    var isOut = outsourcedSet.has(name);
    onOutsourcedChange(isOut ? outsourcedDishes.filter(function(n) { return n !== name; }) : [...outsourcedDishes, name]);
  }

  // V80: adding a custom dish used to immediately guess its SOP category via
  // getCatIdForDish's fuzzy substring matching (the same fragile logic behind
  // the "Chaat" vs "Chaat Station" split bug) — a brand-new dish with no recipe
  // match at all would fall through to a generic default. Now it opens a modal
  // requiring an explicit category pick before it's added to this menu, so the
  // dish is classified correctly from the start instead of guessed.
  var [pendingCustom, setPendingCustom] = useState(null); // { name, catId } | null

  function openCustomModal() {
    if (locked) { warnLocked(); return; }
    if (disabled) return;
    var name = customDish.trim();
    if (!name) return;
    if (selectedSet.has(name.toLowerCase())) { setCustomDish(""); return; }
    setPendingCustom({ name: name, catId: getCatIdForDish(name) || "", sectionId: "" });
  }

  async function confirmCustom() {
    if (!pendingCustom) return;
    var name = pendingCustom.name;
    // SOP / recipe section is optional, by request — a dish added with none
    // picked stays genuinely uncategorized and surfaces in Kitchen Hub
    // Planning's "Unmapped" list, which is the intended way to notice it
    // needs one, not an upfront hard block.
    var catId = pendingCustom.catId || '';
    var mappingIssue = false;
    setCustomSaving(true);
    try {
      // This file has no catalogue sections list loaded (unlike the Items
      // tab/EventMenuBuilderView, which both keep one in state) — pendingCustom's
      // sectionId is only ever a package section/subsection id here (the chips
      // below are built from pkgSections, not a catalogue browse), so resolve it
      // by checking just that ONE candidate catalogue_section_id against the DB
      // instead of loading the whole catalogue just for this.
      var resolvedSectionId = null;
      var rawSec = pendingCustom.sectionId || '';
      if (rawSec) {
        // packageCatalogueLinkFor handles a top-level section id, a
        // subsection id (its own link, else its parent's), and
        // "<id>__unplaced" the same way resolveOverrideToCatalogueSectionId
        // below does — see src/lib/catalogueSection.js.
        var candidate = packageCatalogueLinkFor(rawSec, pkgSections);
        if (candidate) {
          var chk = await supabase.from('dish_catalogue_sections').select('id').eq('id', candidate).maybeSingle();
          var verified = (!chk.error && chk.data) ? [chk.data] : [];
          resolvedSectionId = resolveOverrideToCatalogueSectionId(rawSec, verified, pkgSections);
        }
      }
      var lib = await createCustomDishInLibrary(supabase, name, catId, resolvedSectionId);
      if (lib.masterError || lib.categoryError || lib.recipeError) mappingIssue = true;
    } catch (e) { console.warn('Custom dish library add failed:', e); mappingIssue = true; }
    finally { setCustomSaving(false); }
    if (mappingIssue) {
      showNotice({ tone: 'warn', icon: 'alert', title: T2('Added, but check its mapping'), body: '"' + name + '" was added to the menu, but its category/recipe mapping may not have saved. Check it in the Dish Library later.' });
    }
    onChange([...selected, name], { action: 'add', name: name });
    // Tag which of the event's package sections it goes into — this event
    // only, never written to the shared package definition.
    if (pendingCustom.sectionId && onSectionOverridesChange) {
      onSectionOverridesChange({ ...sectionOverrides, [name]: pendingCustom.sectionId });
    }
    setCustomDish("");
    setPendingCustom(null);
    setLibBump(function(n) { return n + 1; });
  }

  // "Quick start from package" replaces the ENTIRE selected menu in one click,
  // saved immediately (Build Menu has no separate Save step) — sitting right
  // above the dish list this is one misclick away from silently wiping a
  // manually-built menu. V80: window.confirm() doesn't reliably show a real
  // dialog in this app's runtime (it can resolve without ever pausing for
  // input), so this is a proper in-app modal instead of window.confirm().
  var [pendingDestructive, setPendingDestructive] = useState(null); // { kind: 'package'|'clear', pkgName?, count } | null

  function selectPackage(pkgName) {
    if (locked) { warnLocked(); return; }
    if (disabled) return;
    if (selected.length > 0) {
      setPendingDestructive({ kind: 'package', pkgName: pkgName, count: (MENU_PACKAGES[pkgName] || []).length });
      return;
    }
    onChange([...(MENU_PACKAGES[pkgName] || [])], { action: 'package', pkgName: pkgName });
  }

  function confirmDestructive() {
    if (!pendingDestructive) return;
    if (disabled) { setPendingDestructive(null); return; }
    if (pendingDestructive.kind === 'package') onChange([...(MENU_PACKAGES[pendingDestructive.pkgName] || [])], { action: 'package', pkgName: pendingDestructive.pkgName });
    else if (pendingDestructive.kind === 'clear') onChange([]);
    setPendingDestructive(null);
  }

  function catName(catId) {
    var cat = (RECIPE_DB.cats || []).find(function(c) { return c.id === catId; });
    return cat ? cat.name : catId;
  }
  function catIcon(catId) {
    var cat = (RECIPE_DB.cats || []).find(function(c) { return c.id === catId; });
    return cat ? cat.icon : "🍽";
  }

  var COL = { background: C.surface, borderRadius: 12, border: "1px solid " + C.border, overflow: "hidden", display: "flex", flexDirection: "column" };
  var COLHEAD = { padding: "10px 14px", borderBottom: "1px solid " + C.border, fontSize: 13, fontWeight: 700 };
  var COLBODY = { flex: 1, overflowY: "auto", maxHeight: 480, padding: "4px 0" };
  var SECHEAD = { fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, padding: "8px 14px 4px", color: C.gold };
  var ROW = { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "5px 14px", fontSize: 12, cursor: "pointer", borderBottom: "1px solid " + C.borderLight };

  return (
    <div>
      {/* No lock banner here — MenuPackagesView (this editor's only caller that
          ever passes locked=true) already shows one above this component, with
          a link to the Function Plan; a second copy here just repeated it. */}
      {/* Quick start from package. On a phone (theme.js .me-pkgs) the ~20
          package chips are two rows that scroll sideways instead of wrapping
          into a block a whole screen tall. Same buttons, same selectPackage. */}
      <div className="me-pkgbox" style={{ marginBottom: 10, padding: "10px 14px", background: C.bg, borderRadius: 10, border: "1px solid " + C.border }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, marginBottom: 6, textTransform: "uppercase" }}>{T2("Quick start from package")}</div>
        <div className="me-pkgs" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {Object.keys(MENU_PACKAGES).map(function(pkg) {
            var count = (MENU_PACKAGES[pkg] || []).length;
            return (
              <button key={pkg} onClick={function() { selectPackage(pkg); }} disabled={locked || disabled}
                style={{ padding: "4px 12px", borderRadius: 20, fontSize: 11, cursor: (locked || disabled) ? "not-allowed" : "pointer", background: "transparent", border: "1px solid " + C.border, color: C.text, whiteSpace: "nowrap", opacity: (locked || disabled) ? 0.5 : 1 }}>
                {pkg} <span style={{ color: C.muted }}>({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Two-column layout. Stacked on a phone (theme.js .me-cols): side by
          side each column was ~165px and dish names broke over two lines. */}
      <div className="me-cols" style={{ display: "flex", gap: 12, minHeight: 400, opacity: (locked || disabled) ? 0.7 : 1 }}>

        {/* LEFT: Available dishes. me-* classes: the phone restyle in
            theme.js (warm card, plain-case section rows with a count pill,
            48px dish rows, round + button). Desktop is untouched. */}
        <div className="me-col" style={{ ...COL, flex: 1 }}>
          <div className="me-colhead" style={{ ...COLHEAD, color: C.text, background: C.bg }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="me-coltitle">📋 {T2("Available")} ({available.length})</span>
              <span className="me-hint" style={{ fontSize: 10, color: C.faint, fontWeight: 400 }}>{T2("from Dish library")}</span>
            </div>
            <div className="me-note" style={{ fontSize: 10.5, color: C.faint, marginTop: 4 }}>
              {T2("Beverage/Fruit dishes are shown for reference — add them from the Items tab, which is where they actually persist.")}
            </div>
            <input className="me-search" value={search} onChange={function(e) { setSearch(e.target.value); }}
              placeholder={"🔍 " + T2("Search name or Hindi…")}
              style={{ width: "100%", padding: "7px 10px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.surface, boxSizing: "border-box", marginTop: 8 }} />
            <div className="me-filters" style={{ display: "flex", gap: 4, marginTop: 6, flexWrap: "wrap" }}>
              {[
                { v: "all", l: T2("All"), fg: "#fff", bg: C.text },
                { v: "sop", l: "SOP", fg: "#3B6D11", bg: "#EAF3DE" },
                { v: "inv", l: T2("Inventory"), fg: "#0F6E56", bg: "#E1F5EE" },
                { v: "unmapped", l: T2("Unmapped"), fg: C.red, bg: C.redBg },
              ].map(function(f) {
                var active = typeFilter === f.v;
                return (
                  <button key={f.v} onClick={function() { setTypeFilter(f.v); }}
                    style={{ padding: "2px 10px", borderRadius: 12, fontSize: 10, fontWeight: active ? 600 : 500, cursor: "pointer",
                      background: active ? f.bg : "transparent",
                      color: active ? (f.fg === C.text ? "#fff" : f.fg) : C.muted,
                      border: "1px solid " + (active ? f.fg : C.border) }}>{f.l}</button>
                );
              })}
            </div>
          </div>
          <div style={COLBODY}>
            {Object.keys(availByCat).length === 0 && (
              <div style={{ textAlign: "center", padding: 24, color: C.muted, fontSize: 12 }}>{q ? T2("No matches") : T2("All dishes selected")}</div>
            )}
            {Object.entries(availByCat).sort(function(a, b) { return a[0].localeCompare(b[0]); }).map(function(entry) {
              var catId = entry[0]; var dishes = entry[1];
              var isOpen = !!openCats[catId] || !!q;
              var isNonKit = nonKitCatIds.indexOf(catId) >= 0;
              return (
                <div key={catId}>
                  <div className="me-sec" onClick={function() { if (isPhone && !q) { setCatSheet(catId); return; } setOpenCats(function(p) { return { ...p, [catId]: !p[catId] }; }); }}
                    style={{ ...SECHEAD, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderBottom: "1px solid " + C.borderLight, userSelect: "none" }}>
                    <span>{catIcon(catId)} {catName(catId)} <span className="me-cnt-paren">({dishes.length})</span><span className="me-cnt-pill">{dishes.length}</span>{isNonKit && <span className="me-sectag" style={{ fontSize: 9.5, fontWeight: 600, color: C.faint, marginLeft: 6 }}>— {T2('Items tab')}</span>}</span>
                    {isPhone && !q
                      ? <span style={{ display: "flex", color: K.textFaint }}><Icon name="chevronR" size={16} strokeWidth={2.2} /></span>
                      : <span className="me-chev" style={{ fontSize: 12, color: C.muted, transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }}>▼</span>}
                  </div>
                  {isOpen && !(isPhone && !q) && dishes.map(function(d) {
                    var dotColor = d.type === 'sop' ? '#3B6D11' : d.type === 'inv' ? '#0F6E56' : d.type === 'nosop' ? C.faint : C.red;
                    var dotTitle = d.type === 'sop' ? 'SOP' : d.type === 'inv' ? T2('Inventory') : d.type === 'nosop' ? T2('No SOP') : T2('Unmapped');
                    return (
                      <div key={d.name} className="me-row" onClick={function() { addDish(d.name); }}
                        title={isNonKit ? T2('Add this from the Items tab instead') : ''}
                        style={{ ...ROW, color: C.muted, alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                          <span title={dotTitle} style={{ width: 6, height: 6, borderRadius: '50%', background: dotColor, flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                            <div style={{ color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</div>
                            {d.hindi && <div className="me-hindi" style={{ fontSize: 10, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.hindi}</div>}
                          </div>
                        </div>
                        <span className={isNonKit ? "me-add me-add-ext" : "me-add"} style={{ fontSize: isNonKit ? 13 : 16, color: isNonKit ? C.faint : C.green, fontWeight: 700, flexShrink: 0, marginLeft: 8 }}>{isNonKit ? '↗' : '+'}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Custom dish entry */}
            <div className="me-custom" style={{ padding: "10px 14px", borderTop: "1px solid " + C.border, marginTop: 4 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, marginBottom: 4, textTransform: "uppercase" }}>✏ {T2("Custom dish")}</div>
              <div style={{ display: "flex", gap: 6 }}>
                <input value={customDish} onChange={function(e) { setCustomDish(e.target.value); }}
                  onKeyDown={function(e) { if (e.key === "Enter" && !customSaving) openCustomModal(); }}
                  placeholder={T2("Not in list…")} disabled={customSaving}
                  style={{ flex: 1, padding: "6px 10px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box" }} />
                <button onClick={openCustomModal} disabled={!customDish.trim() || customSaving}
                  style={{ padding: "6px 12px", borderRadius: 8, background: customDish.trim() && !customSaving ? C.green : C.border, color: customDish.trim() && !customSaving ? "#fff" : C.faint, border: "none", fontSize: 11, fontWeight: 700, cursor: customDish.trim() && !customSaving ? "pointer" : "not-allowed", minWidth: 40 }}>{customSaving ? "…" : "+"}</button>
              </div>
              <div style={{ fontSize: 9, color: C.faint, marginTop: 4, fontStyle: "italic" }}>{T2("Adds to Dish library too")}</div>
            </div>
          </div>
        </div>

        {/* RIGHT: Selected menu */}
        <div className="me-col me-col-sel" style={{ ...COL, flex: 1, borderColor: C.green }}>
          <div className="me-colhead" style={{ ...COLHEAD, background: C.greenBg, color: C.green }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="me-coltitle">✅ {T2("Selected menu")} ({displayNames.length})</span>
              {selected.length > 0 && !locked && !disabled && (
                <button className="me-clear" onClick={function() { setPendingDestructive({ kind: 'clear', count: 0 }); }}
                  style={{ padding: "3px 10px", borderRadius: 8, fontSize: 10, background: C.redBg, border: "1px solid " + C.redBorder, color: C.red, cursor: "pointer", fontWeight: 600 }}>{T2("Clear all")}</button>
              )}
            </div>
            <input className="me-search" value={selSearch} onChange={function(e) { setSelSearch(e.target.value); }}
              placeholder={"🔍 " + T2("Search selected dishes…")}
              style={{ width: "100%", padding: "7px 10px", borderRadius: 8, border: "1px solid " + C.greenBorder, fontSize: 12, color: C.text, background: C.surface, boxSizing: "border-box", marginTop: 8 }} />
          </div>
          <div style={COLBODY}>
            {displayNames.length === 0 && !sectionsLoading && (
              <div style={{ textAlign: "center", padding: 24, color: C.muted, fontSize: 12 }}>{T2("No dishes selected")}<br /><span style={{ fontSize: 11 }}>{T2("Click + on the left to add")}</span></div>
            )}
            {sectionsLoading && displayNames.length > 0 && (
              <div style={{ textAlign: "center", padding: 24, color: C.muted, fontSize: 12 }}>{T2("Loading menu sections…")}</div>
            )}
            {!sectionsLoading && (function() {
              var q2 = selSearch.trim().toLowerCase();
              var filteredGroups = q2
                ? selGroups.map(function(g) { return { ...g, names: g.names.filter(function(n) { return n.toLowerCase().includes(q2); }) }; }).filter(function(g) { return g.names.length > 0; })
                : selGroups;
              if (displayNames.length > 0 && q2 && filteredGroups.length === 0) {
                return <div style={{ textAlign: "center", padding: 24, color: C.muted, fontSize: 12 }}>{T2("No matches")}</div>;
              }
              return filteredGroups.map(function(g) {
              var isOpen2 = q2 ? true : openSelCats[g.id] !== false;
              return (
                <div key={g.id}>
                  <div className="me-sec" onClick={function() { setOpenSelCats(function(p) { return { ...p, [g.id]: p[g.id] === false ? true : false }; }); }}
                    style={{ ...SECHEAD, color: C.green, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderBottom: "1px solid " + C.borderLight, userSelect: "none" }}>
                    <span>{g.icon} {g.label} <span className="me-cnt-paren">({g.names.length})</span><span className="me-cnt-pill">{g.names.length}</span></span>
                    <span className="me-chev" style={{ fontSize: 12, color: C.green, transform: isOpen2 ? "rotate(180deg)" : "none", transition: "transform .2s" }}>▼</span>
                  </div>
                  {isOpen2 && g.names.map(function(name) {
                    // Beverage/Fruit dishes sit in their real package section
                    // alongside Kitchen's own, but stay read-only — this
                    // editor still only ever writes events.menu (Kitchen's
                    // list); their actual home is the Items tab.
                    if (readOnlyNameSet.has(name)) {
                      return (
                        <div key={name} style={{ ...ROW, color: C.muted, cursor: "default" }}>
                          <span style={{ flex: 1 }}>{name}</span>
                          <span style={{ fontSize: 9.5, color: C.faint, flexShrink: 0 }}>🔒 {T2('read-only')} — {T2('Items tab')}</span>
                        </div>
                      );
                    }
                    var explicitCatRaw = getExplicitCatIdForDish(name);
                    var explicitCat = isRealCatId(explicitCatRaw) ? explicitCatRaw : '';
                    var isOut = outsourcedSet.has(name);
                    return (
                      <div key={name} className="me-row me-row-sel" style={{ ...ROW, color: C.green, cursor: "default" }}>
                        <span className="me-selname" onClick={function() { removeDish(name); }} style={{ flex: 1, cursor: "pointer", textDecoration: isOut ? "line-through" : "none", opacity: isOut ? 0.6 : 1 }}>{name}</span>
                        {onOutsourcedChange && (
                          <button className={"me-chip me-outbtn" + (isOut ? " is-on" : "")} onClick={function(e) { e.stopPropagation(); toggleOutsourced(name); }}
                            title={T2(isOut ? "Vendor-supplied — excluded from Kitchen tracking & Store ordering. Click to undo." : "Mark as outsourced (vendor-supplied) — excludes it from Kitchen tracking & Store ordering")}
                            style={{ fontSize: 10, padding: "2px 8px", borderRadius: 5, border: "1px solid " + (isOut ? C.amber : C.greenBorder), color: isOut ? "#fff" : C.green, background: isOut ? C.amber : C.surface, marginRight: 8, cursor: "pointer", whiteSpace: "nowrap", fontWeight: isOut ? 700 : 400 }}>
                            🚚 {isOut ? T2("Outsourced") : T2("Mark outsourced")}
                          </button>
                        )}
                        <button className="me-chip me-cattag" onClick={function(e) { e.stopPropagation(); openRecat(name); }}
                          title={T2('Fix this dish\'s SOP category')}
                          style={{ fontSize: 10, padding: "2px 8px", borderRadius: 5, border: "1px solid " + C.greenBorder, color: C.green, background: C.surface, marginRight: 8, cursor: "pointer", whiteSpace: "nowrap" }}>
                          🏷 {explicitCat ? catName(explicitCat) : T2('Uncategorized')}
                        </button>
                        {g.isExtras && pkgGroups && onSectionOverridesChange && (
                          <select className="me-chip me-secsel" value={normalizeOverrideIds(sectionOverrides[name])[0] || ''} onClick={function(e) { e.stopPropagation(); }}
                            onChange={function(e) { onSectionOverridesChange({ ...sectionOverrides, [name]: e.target.value || undefined }); }}
                            title={T2('Tag which package section this shows under (this event only)')}
                            style={{ fontSize: 10, padding: "2px 4px", borderRadius: 5, border: "1px solid " + C.greenBorder, color: C.green, background: C.surface, marginRight: 8, maxWidth: 110 }}>
                            <option value="">{T2('— section —')}</option>
                            {pkgGroups.map(function(g2) { return <option key={g2.id} value={g2.id}>{g2.name}</option>; })}
                          </select>
                        )}
                        <span className="me-rm" role="button" aria-label={T2("Remove") + " " + name} onClick={function() { removeDish(name); }} style={{ fontSize: 14, color: C.red, fontWeight: 700, flexShrink: 0, cursor: "pointer" }}>×</span>
                      </div>
                    );
                  })}
                </div>
              );
              });
            })()}
          </div>

          {/* Section/category summary strip */}
          {displayNames.length > 0 && (
            <div className="me-selsum" style={{ padding: "8px 14px", borderTop: "1px solid " + C.greenBorder, background: C.greenBg, display: "flex", gap: 8, flexWrap: "wrap" }}>
              {selGroups.map(function(g) {
                return <span key={g.id} style={{ fontSize: 10, color: C.green }}>{g.icon} {g.label}: {g.names.length}</span>;
              })}
            </div>
          )}
        </div>
      </div>

      {/* Custom dish: confirm its SOP/recipe category before adding it in */}
      {pendingCustom && (
        <div onClick={function() { if (!customSaving) setPendingCustom(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: "100%", maxHeight: "80vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 2 }}>{pendingCustom.name}</div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>{T2("New dish — pick where it belongs before adding it to the menu")}</div>

            <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("SOP / recipe section")} <span style={{ textTransform: "none", fontWeight: 500, letterSpacing: 0, color: C.faint }}>({T2("optional — leave unset and it'll show in Kitchen Hub Planning as Unmapped")})</span></div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: pkgSections ? 18 : 0 }}>
              {(RECIPE_DB.cats || []).map(function(c) {
                var active = pendingCustom.catId === c.id;
                return (
                  <button key={c.id} onClick={function() { setPendingCustom(function(p) { return { ...p, catId: active ? "" : c.id }; }); }}
                    style={{ padding: "6px 12px", borderRadius: 20, fontSize: 12, fontWeight: active ? 700 : 500, cursor: "pointer",
                      background: active ? C.green : "transparent", color: active ? "#fff" : C.text,
                      border: "1px solid " + (active ? C.green : C.border) }}>
                    {c.icon} {c.name}
                  </button>
                );
              })}
            </div>

            {pkgSectionTree && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("Menu section")} <span style={{ fontWeight: 400, textTransform: "none", color: C.faint }}>({T2("this event only")})</span></div>
                <SectionPillPicker groups={pkgSectionTree} value={pendingCustom.sectionId} searchable
                  onChange={function(id) { setPendingCustom(function(p) { return { ...p, sectionId: id }; }); }}
                  T2={T2} accent={C.wine} />
              </>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function() { setPendingCustom(null); }} disabled={customSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmCustom} disabled={customSaving}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: customSaving ? "not-allowed" : "pointer", opacity: customSaving ? 0.6 : 1 }}>
                {customSaving ? T2("Adding…") : T2("Add to menu")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* V89 — fix an already-selected dish's SOP category, same pill picker
          as the custom-dish-add modal above, just for an existing dish. */}
      {recat && (
        <div onClick={function() { if (!recatSaving) setRecat(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: "100%", maxHeight: "80vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 2 }}>{recat.name}</div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>{T2("Fix which SOP / recipe section this dish belongs to")}</div>

            <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{T2("SOP / recipe section")} <span style={{ textTransform: "none", fontWeight: 500, letterSpacing: 0 }}>({T2("optional")})</span></div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 18 }}>
              {(RECIPE_DB.cats || []).map(function(c) {
                var active = recat.catId === c.id;
                return (
                  <button key={c.id} onClick={function() { setRecat(function(p) { return { ...p, catId: active ? "" : c.id }; }); }}
                    style={{ padding: "6px 12px", borderRadius: 20, fontSize: 12, fontWeight: active ? 700 : 500, cursor: "pointer",
                      background: active ? C.green : "transparent", color: active ? "#fff" : C.text,
                      border: "1px solid " + (active ? C.green : C.border) }}>
                    {c.icon} {c.name}
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function() { setRecat(null); }} disabled={recatSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmRecat} disabled={recatSaving}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: recatSaving ? "wait" : "pointer", opacity: recatSaving ? 0.6 : 1 }}>
                {recatSaving ? T2("Saving…") : T2("Save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {catSheet && isPhone && typeof document !== "undefined" && createPortal((function() {
        var sheetDishes = availByCat[catSheet] || [];
        var sheetNonKit = nonKitCatIds.indexOf(catSheet) >= 0;
        var close = function() { setCatSheet(null); };
        return (
          <div className="dash-daysheet" onClick={close} role="presentation"
            style={{ position: "fixed", inset: 0, zIndex: 9000, background: K.modalScrim, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
            <div role="dialog" aria-modal="true" aria-label={catName(catSheet)} onClick={function(e) { e.stopPropagation(); }}
              className="dash-daysheet-panel"
              style={{ position: "relative", width: "100%", boxSizing: "border-box", maxHeight: "82vh", display: "flex", flexDirection: "column",
                overflow: "hidden", background: K.cardWarm, borderRadius: "22px 22px 0 0", boxShadow: "0 -10px 30px rgba(10,16,12,.18)" }}>
              <div aria-hidden="true" style={{ width: 38, height: 4, borderRadius: 999, background: K.cardWarmLine, margin: "8px auto 4px", flexShrink: 0 }} />
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 14px 12px", borderBottom: "1px solid " + K.cardWarmLine, flexShrink: 0 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: K.fontBody, fontSize: 17, fontWeight: 700, color: K.hdrTitle, lineHeight: 1.25 }}>
                    {catIcon(catSheet)} {catName(catSheet)}
                  </div>
                  <div style={{ fontFamily: K.fontBody, fontSize: 12, color: K.hdrMeta, marginTop: 2 }}>
                    {sheetNonKit
                      ? T2("Add these from the Items tab")
                      : sheetDishes.length + " " + (sheetDishes.length === 1 ? T2("dish") : T2("dishes")) + " · " + T2("tap + to add to the menu")}
                  </div>
                </div>
                <button type="button" onClick={close} aria-label={T2("Close")}
                  style={{ flexShrink: 0, width: 38, height: 38, borderRadius: 999, background: "#FFFFFF", border: "1px solid " + K.cardWarmLine,
                    color: K.textMuted, cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon name="close" size={15} strokeWidth={2.3} />
                </button>
              </div>
              <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", background: "#FFFFFF" }}>
                {sheetDishes.length === 0 && (
                  <div style={{ padding: "28px 18px", textAlign: "center", fontFamily: K.fontBody, fontSize: 13, color: K.hdrMeta }}>
                    {T2("Every dish in this section is on the menu.")}
                  </div>
                )}
                {sheetDishes.map(function(d) {
                  var dotColor = d.type === 'sop' ? '#3B6D11' : d.type === 'inv' ? '#0F6E56' : d.type === 'nosop' ? C.faint : C.red;
                  var dotTitle = d.type === 'sop' ? 'SOP' : d.type === 'inv' ? T2('Inventory') : d.type === 'nosop' ? T2('No SOP') : T2('Unmapped');
                  return (
                    <div key={d.name} className="me-row" onClick={function() { addDish(d.name); }}
                      title={sheetNonKit ? T2('Add this from the Items tab instead') : ''}
                      style={{ ...ROW, color: C.muted, alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                        <span title={dotTitle} style={{ width: 6, height: 6, borderRadius: '50%', background: dotColor, flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                          <div style={{ color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</div>
                          {d.hindi && <div className="me-hindi" style={{ fontSize: 10, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.hindi}</div>}
                        </div>
                      </div>
                      <span className={sheetNonKit ? "me-add me-add-ext" : "me-add"} style={{ fontSize: sheetNonKit ? 13 : 16, color: sheetNonKit ? C.faint : C.green, fontWeight: 700, flexShrink: 0, marginLeft: 8 }}>{sheetNonKit ? '↗' : '+'}</span>
                    </div>
                  );
                })}
              </div>
              <div style={{ padding: "10px 14px calc(12px + env(safe-area-inset-bottom, 0px))", borderTop: "1px solid " + K.cardWarmLine, background: K.cardWarm, flexShrink: 0 }}>
                <button type="button" onClick={close}
                  style={{ width: "100%", minHeight: 46, borderRadius: 14, border: "none", background: K.brand, color: "#FFFFFF",
                    fontFamily: K.fontBody, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
                  {T2("Done")} · {selected.length} {T2("on the menu")}
                </button>
              </div>
            </div>
          </div>
        );
      })(), document.body)}

      <KModal open={!!notice} toneName={notice ? notice.tone : 'info'} icon={notice ? notice.icon : 'alert'}
        title={notice ? notice.title : ''} body={notice ? notice.body : ''}
        confirmLabel={T2('OK')} onClose={function() { setNotice(null); }} width={440} />

      {/* Destructive action confirm (package replace / clear all) — in-app
          modal, not window.confirm(), see note on pendingDestructive above. */}
      {pendingDestructive && (
        <div onClick={function() { setPendingDestructive(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.red, marginBottom: 8 }}>⚠ {T2("This can't be undone")}</div>
            <div style={{ fontSize: 13, color: C.text, marginBottom: 18, lineHeight: 1.5 }}>
              {pendingDestructive.kind === 'package'
                ? T2('Replace the current') + ' ' + selected.length + ' ' + T2('dishes with') + ' "' + pendingDestructive.pkgName + '" (' + pendingDestructive.count + ' ' + T2('dishes') + ')? ' + T2('This saves immediately.')
                : T2('Remove all') + ' ' + selected.length + ' ' + T2('dishes from this menu? This saves immediately.')}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function() { setPendingDestructive(null); }}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmDestructive}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.red, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                {pendingDestructive.kind === 'package' ? T2('Replace menu') : T2('Clear menu')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { MenuEditor };