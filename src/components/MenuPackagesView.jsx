// Ambria FnB — Menu & Packages View  (V63 rebuild — 5b left rail)
// Three tabs: Build menu · Packages · Dish library
// Place in: src/components/MenuPackagesView.jsx
import React, { useState, useEffect, useMemo, useRef } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS, MENU_PACKAGE_NO_AUTO_OVERRIDES, MENU_PACKAGE_ALT_GROUP_OVERRIDES, refreshMenuPackages, describeEventMenu, getPackageLock, setPackageLock } from '../data/menuPackages.js';
import { APP_SETTINGS } from '../data/appSettings.js';
import { getCatIdForDish, RECIPE_DB, getSectionsForPackage, setPackageSections, flattenSectionsToDishes, getAllDishes, resolveDishHindi, resolveDishStore, findRecipeForDish, upsertDishHindi, upsertDishStoreMap, upsertDishMaster, resolveDishDiet, createCustomDishInLibrary, onDishDataChange } from '../data/recipeData.js';
import { buildCsvImportSections, resolveCsvCatalogueSectionId } from '../lib/csvImportSection.js';
import { TODAY, TOMORROW, safeArr } from '../utils/helpers.js';
import { syncKitchenMenuMirror } from '../lib/eventItems.js';
import { useIsMobile } from '../utils/useIsMobile.js';
import { SALES_DEPTS, SALES_DEPT_MAP } from '../data/salesConfig.js';
import { K, type } from '../utils/theme.js';
import { Icon } from './KitchenUI.jsx';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { getCateringStoreItemsCached } from '../lib/opsSupabase.js';
import { overridesWithoutOldPackageLocalIds } from '../lib/menuSectionOverrides.js';
import { setUnsavedWork } from '../lib/unsavedWork.js';
import { filterAutoSeedable } from '../lib/menuItemOps.js';
import { MenuEditor } from './MenuEditor.jsx';
import { EventMenuBuilderView } from './EventMenuBuilderView.jsx';
import DishLibrary from './DishLibrary.jsx';
import PricingConfigView from './PricingConfigView.jsx';
import DishMappingModal from './DishMappingModal.jsx';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// ── CSV utilities (V63 5e) ─────────────────────────────────────────
// Handles quoted fields, escaped double-quotes, commas inside quotes, CRLF/LF.
function parseCSV(text) {
  var rows = []; var cur = []; var field = ''; var i = 0; var inQ = false;
  var s = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  while (i < s.length) {
    var c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i+1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ',') { cur.push(field); field = ''; i++; continue; }
    if (c === '\n') { cur.push(field); rows.push(cur); cur = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field.length > 0 || cur.length > 0) { cur.push(field); rows.push(cur); }
  return rows.filter(function(r) { return r.length > 0 && r.some(function(v) { return (v || '').trim() !== ''; }); });
}
function csvEscape(v) { var s = (v == null ? '' : String(v)); return /[,"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function csvRow(arr) { return arr.map(csvEscape).join(','); }
function downloadCSV(filename, text) {
  var blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Module-level render-prop wrapper — keeps sortable identity stable across
// parent re-renders (same pattern as DishSectionsEditor V73).
function SortableSection({ id, disabled, children }) {
  var s = useSortable({ id: id, disabled: !!disabled });
  var style = {
    transform: CSS.Transform.toString(s.transform),
    transition: s.transition,
    opacity: s.isDragging ? 0.5 : 1,
    zIndex: s.isDragging ? 10 : 'auto',
    position: 'relative',
  };
  return children({
    setNodeRef: s.setNodeRef,
    style: style,
    attributes: s.attributes,
    listeners: s.listeners,
    isDragging: s.isDragging,
  });
}

// V74: same render-prop pattern, scoped to a single section's dish list —
// lets dishes be reordered to match the order they appear on written menus.
function SortableDish({ id, disabled, children }) {
  var s = useSortable({ id: id, disabled: !!disabled });
  var style = {
    transform: CSS.Transform.toString(s.transform),
    transition: s.transition,
    opacity: s.isDragging ? 0.5 : 1,
    zIndex: s.isDragging ? 10 : 'auto',
    position: 'relative',
  };
  return children({
    setNodeRef: s.setNodeRef,
    style: style,
    attributes: s.attributes,
    listeners: s.listeners,
    isDragging: s.isDragging,
  });
}

function MenuPackagesView({ lang = "en", currentUser = null, events = [], setEvents, openFPEventId = null, onOpenedFP, kitchenTracking = null, setKitchenTracking = null }) {
  var T2 = function(s) { return T(s, lang); };
  var isMobile = useIsMobile();
  var isAdmin = currentUser?.role === "admin" || currentUser?.role === "headchef";
  // Kitchen shouldn't see a Function Plan until sales has actually marked it
  // Final and sent it to kitchen -- a merely-locked (frozen-for-editing-but-
  // not-dispatched) or never-locked draft is still sales' own working copy.
  var isHeadChef = currentUser?.role === "head_chef";
  // Packages sub-tab is restricted — only Kanishk and Pratik ever see or edit
  // it. Match on name (case-insensitive) with id as a backstop so either
  // identifier form works. Everyone else (including other admins) gets Build
  // menu / Dish library / Pricing but no Packages tab.
  var _pkgEditors = ["kanishk", "pratik"];
  var _uname = (currentUser && currentUser.name ? String(currentUser.name) : "").trim().toLowerCase();
  var _uid = String((currentUser && (currentUser.id || currentUser.staff_id || currentUser.staffListId)) || "").toLowerCase();
  var canEditPackages = _pkgEditors.indexOf(_uname) !== -1 || _pkgEditors.indexOf(_uid) !== -1;
  var [mainTab, setMainTab] = useState("events"); // "events" | "packages" | "library"
  // If a non-editor somehow lands on the hidden packages tab (stale state,
  // a jump-to-package chip from Dish library, etc.), bounce them to Build menu.
  useEffect(function() {
    if (mainTab === "packages" && !canEditPackages) setMainTab("events");
  }, [mainTab, canEditPackages]);
  // V74: menu_packages is now realtime-subscribed (App.jsx). MENU_PACKAGES/MENU_PACKAGE_SECTIONS
  // are plain module objects, not React state, so force a re-render on every refresh; also pull
  // the freshest sections for the package currently open — but only if there's nothing unsaved
  // here, so another admin's save never clobbers in-progress local edits.
  var [pkgListVer, setPkgListVer] = useState(0);
  // Quick-search the package list in the left rail (Packages tab) — scanning
  // a few dozen packages by eye gets slow once the list grows.
  var [pkgSearchQ, setPkgSearchQ] = useState('');
  var [mappingDish, setMappingDish] = useState(''); // V66: opens shared DishMappingModal from Packages tab
  var [selectedDishes, setSelectedDishes] = useState({}); // V66: { [dishName]: true } — bulk-move selection

  // ════════════════════════════════════════════════════════════
  // BUILD MENU TAB — preserved verbatim from V62
  // ════════════════════════════════════════════════════════════
  var [selEvId, setSelEvId] = useState(null);
  // Self-heal events.menu (the Kitchen-only mirror) the moment Build Menu
  // opens a function — otherwise a dish swapped in the Items/FP tab only
  // shows up here once someone separately opens that event's Items or FP
  // tab (which runs its own self-heal).
  useEffect(function(){
    if (!selEvId) return;
    var ev = safeArr(events).find(function(e){ return e.id === selEvId; });
    if (!ev) return;
    // syncKitchenMenuMirror only writes the DB — without patching this tab's
    // own `events` copy too, Build Menu kept showing the pre-heal list until
    // a full page reload re-fetched the already-corrected row.
    syncKitchenMenuMirror(ev).then(function(menu){
      if (menu && setEvents) setEvents(function(prev){ return safeArr(prev).map(function(x){ return x.id===ev.id ? {...x, menu:menu} : x; }); });
    });
  }, [selEvId]);
  // "View FP" on a list card — a lightweight peek at the Function Plan print
  // view without leaving the list for the full item-builder (selEvId's flow).
  var [fpViewEvId, setFpViewEvId] = useState(null);
  // 'fp' = the card's own "FP" button (full Function Plan print, unchanged);
  // 'menu' = the new "Print Menu" button (plain dish-list print) — same
  // modal, same autoOpen* prop pair EventMenuBuilderView already exposes
  // for Booked Functions / Function Plans Hub's own Print Menu shortcuts.
  var [fpPrintMode, setFpPrintMode] = useState('fp');
  // A notification click (App.jsx's openEventFP) sets this to jump straight
  // to that event's FP print — one-shot, same as fpViewEvId's own click-to-
  // open flow, just triggered from outside instead of a card's "FP" button.
  useEffect(function() {
    if (!openFPEventId) return;
    // A Print Menu click that self-closed via one of the modal's own
    // defensive early-returns below (event vanished from `events`, or the
    // Head Chef gate) clears fpViewEvId WITHOUT resetting fpPrintMode back
    // to 'fp' — reset it explicitly here too, so a notification click can
    // never inherit a stale 'menu' and open the wrong print view.
    setFpPrintMode('fp');
    setFpViewEvId(openFPEventId);
    if (onOpenedFP) onOpenedFP();
  // eslint-disable-next-line
  }, [openFPEventId]);
  // Same FP status read as Booked Functions — not made / made / locked — so
  // this list doesn't need opening the FP just to find out it's locked.
  var [fpMap, setFpMap] = useState({});
  function loadFpStatuses() {
    fetchAllRows(function(){ return supabase.from('event_function_plans').select('event_id, locked, locked_by, created_by, sent_to_kitchen'); })
      .then(function(rows){
        var map = {};
        (rows || []).forEach(function(r){ map[r.event_id] = { locked: !!r.locked, locked_by: r.locked_by || '', created_by: r.created_by || '', sentToKitchen: !!r.sent_to_kitchen }; });
        setFpMap(map);
      })
      .catch(function(e){ console.error('[MenuPackages] loadFpStatuses failed:', e); });
  }
  // Who made it (created_by) vs. who locked it (locked_by) — usually the same
  // person, but not always, so show both only when they actually differ.
  function fpByFor(ev) {
    var row = fpMap[ev.id];
    if (!row) return '';
    if (row.locked && row.locked_by && row.created_by && row.locked_by !== row.created_by) {
      return T2('made by') + ' ' + row.created_by + ', ' + T2('locked by') + ' ' + row.locked_by;
    }
    var who = row.locked_by || row.created_by;
    if (!who) return '';
    return (row.locked ? T2('locked by') : T2('made by')) + ' ' + who;
  }
  useEffect(function(){ loadFpStatuses(); }, []);
  function fpStatusFor(ev) {
    var row = fpMap[ev.id];
    if (!row) return { key: 'none', label: T2('Not made'), color: C.muted, bg: "#FFFFFF", border: K.cardWarmLine };
    if (row.locked) return { key: 'locked', label: T2('Locked'), color: C.green, bg: C.greenBg, border: C.greenBorder };
    return { key: 'made', label: T2('Made'), color: C.amber, bg: C.amberBg, border: C.amberBorder };
  }
  function fpSentToKitchen(ev) {
    var row = fpMap[ev.id];
    return !!(row && row.sentToKitchen);
  }
  // V80 — this list used to filter/sort/classify (per-dish SOP-category lookup,
  // an expensive multi-tier scan) EVERY upcoming event on EVERY render, which is
  // what made opening this tab slow once there were 100+ upcoming functions.
  // Memoize the list itself and paginate it; only the visible page pays the
  // per-dish classification cost, and only when the underlying data changes.
  var EV_PAGE_SIZE = 25;
  var [evPage, setEvPage] = useState(1);
  // Defaults to today (unchanged behaviour) — winding it back to a past date
  // lets the team look up what an already-happened function's menu was.
  var [evFromDate, setEvFromDate] = useState(TODAY);
  // Typing a search bypasses the From-date filter entirely — the team wants
  // to find an event by name no matter when it is, not just upcoming ones.
  var [evSearch, setEvSearch] = useState("");

  var allEvs = useMemo(function() {
    var q = evSearch.trim().toLowerCase();
    var sortByDateTime = function(a, b) {
      if (a.date !== b.date) return (a.date || "").localeCompare(b.date || "");
      return (a.time || "").localeCompare(b.time || "");
    };
    if (q) {
      return safeArr(events).filter(function(e) {
        return (e.guest || "").toLowerCase().indexOf(q) !== -1 ||
          (e.venue || "").toLowerCase().indexOf(q) !== -1;
      }).sort(sortByDateTime);
    }
    return safeArr(events).filter(function(e) { return e.date && e.date >= evFromDate; }).sort(sortByDateTime);
  }, [events, evFromDate, evSearch]);
  var selEv = allEvs.find(function(e) { return e.id === selEvId; }) || null;

  var pagedEvs = useMemo(function() {
    return allEvs.slice(0, evPage * EV_PAGE_SIZE);
  }, [allEvs, evPage]);

  // V80 — window.confirm() doesn't reliably show a real dialog in this app's
  // runtime (it can resolve without ever pausing for input — this is the
  // suspected cause of a menu-wipe bug getting past an earlier window.confirm
  // guard with no visible prompt at all), so this is a proper in-app modal
  // instead, gating the actual save until the user explicitly confirms.
  var [pendingMenuDrop, setPendingMenuDrop] = useState(null); // { dishes, prevCount, nextCount } | null

  // A single add/remove click must only ever touch THAT one dish against the
  // freshest server copy — never trust this screen's own local `dishes`
  // array as "the complete truth". This events array is independently loaded
  // (fetchAllRows on mount) from whatever Booked Functions' Items tab/
  // EventMenuBuilderView is doing to the SAME event's events.menu/event_items
  // right now; if this screen's copy predates that edit even briefly, a full
  // array resend here would silently delete it the moment any unrelated
  // dish gets toggled in Build Menu. Re-reading right before merging closes
  // that window — a stale-vs-fresh race becomes a no-op instead of data loss.
  async function applyMenuDelta(eventId, delta, onFail) {
    try {
      var res = await supabase.from('events').select('menu').eq('id', eventId).single();
      if (res.error) throw res.error;
      var current = Array.isArray(res.data.menu) ? res.data.menu.slice() : [];
      var next = delta.action === 'add'
        ? (current.indexOf(delta.name) >= 0 ? current : current.concat([delta.name]))
        : current.filter(function(n) { return n !== delta.name; });
      var upd = await supabase.from('events').update({ menu: next }).eq('id', eventId);
      if (upd.error) throw upd.error;
      // Reconcile this tab's own view with the authoritative merged result —
      // a no-op most of the time, a self-heal the rare time it wasn't.
      setEvents(function(prev) {
        return (prev || []).map(function(e) { return e.id !== eventId ? e : { ...e, menu: next }; });
      });
    } catch (e) {
      console.error('[MenuPackages] applyMenuDelta failed:', e);
      alert('Failed to save menu change: ' + (e.message || e));
      if (onFail) onFail();
    }
  }

  // Same reasoning as applyMenuDelta, for the event_items side: insert/delete
  // exactly the one dish named in delta, never diff this screen's whole
  // local dish list against the DB's current rows.
  async function applyEventItemsDelta(eventId, delta, onFail) {
    try {
      if (delta.action === 'add') {
        var insRes = await supabase.from('event_items').upsert(
          [{ event_id: eventId, dish_name: delta.name, is_addon: false, ordering: 9999 }],
          { onConflict: 'event_id,dish_name', ignoreDuplicates: true }
        );
        if (insRes.error) console.error('[MenuPackages] event_items delta insert failed:', insRes.error);
      } else {
        // Only remove it if it's actually classified kit-dept — mirrors the
        // old bulk-diff's own isKit rule, so a non-kit dish sharing this name
        // is never touched from here.
        var metaRes = await supabase.from('sales_items_meta').select('sales_dept').eq('dish_name', delta.name).maybeSingle();
        var dept = (metaRes.data && metaRes.data.sales_dept) || 'kit';
        if (dept === 'kit') {
          await supabase.from('event_items').delete().eq('event_id', eventId).eq('dish_name', delta.name);
        }
      }
      await supabase.from('events').update({ event_items_initialized: true }).eq('id', eventId);
    } catch (e) {
      console.error('[MenuPackages] applyEventItemsDelta failed:', e);
      alert('Failed to sync event items for menu change: ' + (e.message || e));
      if (onFail) onFail();
    }
  }

  async function commitMenu(dishes, delta) {
    // Used to clear menuPackage entirely on every save — so swapping even one
    // dish in a "Luxury Veg" function turned it into a bare "Custom" menu
    // everywhere (Dashboard, Dept Ops, Transport), losing the base package
    // (and its section grouping) kitchen needs to know what they're cooking.
    // Keep the base package on the event; describeEventMenu (menuPackages.js)
    // derives "Luxury Veg + Swaps"/"+ Addons" at display time by diffing the
    // saved menu against the package's own dish list.
    // "Quick start from package" (delta.action==='package') is the one case
    // that DOES mean to switch the base package itself — without also
    // updating menuPackage here, setEvents' own diff (App.jsx buildEventRecord)
    // never sees menu_package change and never persists it, leaving Booked
    // Functions showing the old package name forever even though menu/
    // event_items correctly moved to the new package's dishes.
    var isPackageSwitch = delta && delta.action === 'package';
    // "Quick start from package" hands in the package's COMPLETE raw dish
    // list (MenuEditor.jsx) — Soup-Station-style "pick 2-3 of 8-10" choices
    // included. Every OTHER "assign this package's dishes" path
    // (Dashboard.jsx's Add/Edit Event form, its own syncEventItemsOnPackageChange,
    // EventMenuBuilderView's loadPackageDefaults/legacy seed) runs that list
    // through filterAutoSeedable first; this bulk-replace was the one
    // remaining path that didn't, so a dish flagged "never auto-select" for
    // this package still landed straight in events.menu AND (via
    // syncEventItemsFromKitchenMenu below) event_items the moment someone
    // quick-started a package here — the exact same bug class as the
    // Dashboard.jsx fix right above, just reached through Kitchen's Build
    // Menu tab instead of the Add/Edit Event form.
    if (isPackageSwitch) dishes = await filterAutoSeedable(dishes, delta.pkgName);
    var eventId = selEv.id;
    // Captured before the optimistic update below, so a confirmed background
    // write failure can put the event's menu/menuPackage back the way it was
    // instead of leaving every screen reading `events` showing a change that
    // never actually saved.
    var prevMenu = selEv.menu;
    var prevMenuPackage = selEv.menuPackage;
    var prevOverrides = selEv.menu_section_overrides;
    // A dish tag pointing at the OLD package's own section/subsection id
    // strands as a mislabeled "Extras" pill once the package switches, the
    // same bug Dashboard.jsx's own package-switch path (syncEventItemsOnPackageChange)
    // was fixed for — this is the SECOND place an event's package can
    // change, via "Quick start from package" here, and needed the identical
    // fix. See src/lib/menuSectionOverrides.js for why an id is only
    // dropped when the NEW package doesn't also happen to share it.
    var overridesResult = isPackageSwitch
      ? overridesWithoutOldPackageLocalIds(prevOverrides, MENU_PACKAGE_SECTIONS[prevMenuPackage], MENU_PACKAGE_SECTIONS[delta.pkgName])
      : null;
    function revertMenu() {
      setEvents(function(prev) {
        return (prev || []).map(function(e) {
          if (e.id !== eventId) return e;
          return isPackageSwitch ? { ...e, menu: prevMenu, menuPackage: prevMenuPackage, menu_section_overrides: prevOverrides } : { ...e, menu: prevMenu };
        });
      });
    }
    setEvents(function(prev) {
      return (prev || []).map(function(e) {
        if (e.id !== eventId) return e;
        if (!isPackageSwitch) return { ...e, menu: dishes };
        var next = { ...e, menu: dishes, menuPackage: delta.pkgName };
        if (overridesResult && overridesResult.changed) next.menu_section_overrides = overridesResult.overrides;
        return next;
      });
    });
    if (delta && delta.name) {
      applyMenuDelta(eventId, delta, revertMenu);
      applyEventItemsDelta(eventId, delta, revertMenu);
    } else {
      // Bulk replace (quick-start from package / clear all) — a genuine full
      // replace is the correct, intended behavior here, already gated behind
      // an explicit confirm when it would shrink the menu a lot.
      syncEventItemsFromKitchenMenu(eventId, dishes, revertMenu);
    }
  }

  // Per-event tag for which of the package's sections a dish (usually one not
  // natively listed in any section — a custom addition) should show under in
  // this event's Build Menu view. Never touches the shared package definition.
  function saveSectionOverrides(next) {
    if (!selEv || !setEvents) return;
    setEvents(function(prev) {
      return (prev || []).map(function(e) {
        if (e.id !== selEv.id) return e;
        return { ...e, menu_section_overrides: next };
      });
    });
  }

  // Outsourced (vendor-supplied) dish names for this event — excluded from
  // Kitchen Hub tracking and Store & Inventory's ordering/demand calc.
  function saveOutsourced(next) {
    if (!selEv || !setEvents) return;
    setEvents(function(prev) {
      return (prev || []).map(function(e) {
        if (e.id !== selEv.id) return e;
        return { ...e, outsourced_dishes: next };
      });
    });
  }

  function saveMenu(dishes, delta) {
    if (!selEv || !setEvents) return;
    // Belt-and-suspenders: this editor only ever adds/removes one dish per
    // click, so a save that drops the menu by far more than that in one shot
    // (a stray click on "Quick start from package"/"Clear all", or anything
    // else that computed the wrong list) gets a last chance to be caught
    // before it overwrites a manually-built menu with no undo.
    // NOTE: must compare against the same fallback-resolved list MenuEditor is
    // actually showing (and editing from) — an unedited event stores menu:[]
    // and only ever displays the package's dishes as a display-time fallback,
    // so comparing against the raw selEv.menu here missed every first edit.
    var effectivePrev = selEv.menu && selEv.menu.length > 0 ? selEv.menu : (selEv.menuPackage && MENU_PACKAGES[selEv.menuPackage] ? MENU_PACKAGES[selEv.menuPackage] : []);
    var prevCount = effectivePrev.length;
    var nextCount = (dishes || []).length;
    if (prevCount >= 5 && nextCount < prevCount - 3 && nextCount < prevCount * 0.5) {
      setPendingMenuDrop({ dishes: dishes, prevCount: prevCount, nextCount: nextCount, delta: delta });
      return;
    }
    commitMenu(dishes, delta);
  }

  // Kitchen's flat "Build menu" edits used to only ever touch events.menu, leaving
  // event_items (the source of truth for Booked Functions / FP) stale until someone
  // happened to reopen the Booked Functions menu builder for that event. Mirror the
  // kitchen-dept portion of event_items to match here too — non-kitchen dept rows
  // (beverage/bakery/etc, edited separately in Booked Functions) are left untouched.
  async function syncEventItemsFromKitchenMenu(eventId, dishes, onFail) {
    try {
      var nameSet = {}; (dishes || []).forEach(function(n){ nameSet[n] = true; });
      var curRes = await supabase.from('event_items').select('dish_name').eq('event_id', eventId);
      if (curRes.error) throw curRes.error;
      var existingNames = (curRes.data || []).map(function(r){ return r.dish_name; });
      var allNames = Array.from(new Set(existingNames.concat(Object.keys(nameSet))));
      var metaByName = {};
      if (allNames.length > 0) {
        var metaRes = await supabase.from('sales_items_meta').select('dish_name,sales_dept').in('dish_name', allNames);
        if (!metaRes.error) (metaRes.data || []).forEach(function(m){ metaByName[m.dish_name] = m.sales_dept; });
      }
      function isKit(name) { return (metaByName[name] || 'kit') === 'kit'; }
      var existingSet = {}; existingNames.forEach(function(n){ existingSet[n] = true; });
      var existingKit = existingNames.filter(isKit);
      var toDelete = existingKit.filter(function(n){ return !nameSet[n]; });
      // V80 fix: this used to check `existingKit.indexOf(n) < 0`, so any dish
      // already present in event_items under a NON-kit classification looked
      // "missing" and got re-inserted — a duplicate on (event_id, dish_name),
      // 409 Conflict. Only truly-absent dishes should ever be inserted here.
      var toInsert = (dishes || []).filter(function(n){ return !existingSet[n]; });
      if (toDelete.length > 0) {
        var delRes = await supabase.from('event_items').delete().eq('event_id', eventId).in('dish_name', toDelete);
        if (delRes.error) throw delRes.error;
      }
      if (toInsert.length > 0) {
        // Belt-and-suspenders: upsert with ignoreDuplicates so a race against
        // another concurrent sync call for this same event can't 409 either.
        var insRes = await supabase.from('event_items').upsert(toInsert.map(function(n, i){
          return { event_id: eventId, dish_name: n, is_addon: false, ordering: existingNames.length + i };
        }), { onConflict: 'event_id,dish_name', ignoreDuplicates: true });
        // Was only logged, not thrown -- a dropped insert here (network blip
        // between the delete above and this call) left event_items missing
        // dishes the UI still showed as present, with neither an alert nor
        // the caller's onFail/revertMenu ever firing to roll the local menu
        // back or warn anyone. Throwing routes it through the same
        // catch/alert/onFail path the delete and select above already use.
        if (insRes.error) throw insRes.error;
      }
      await supabase.from('events').update({ event_items_initialized: true }).eq('id', eventId);
    } catch (e) {
      console.error('[MenuPackages] syncEventItemsFromKitchenMenu failed:', e);
      alert('Failed to sync event items for menu change: ' + (e.message || e));
      if (onFail) onFail();
    }
  }

  var byDate = useMemo(function() {
    var out = {};
    pagedEvs.forEach(function(e) {
      var d = e.date || "Unknown";
      if (!out[d]) out[d] = [];
      out[d].push(e);
    });
    return out;
  }, [pagedEvs]);

  // Per-page dish→category classification, deduped per unique dish name (many
  // events share the same package dishes) instead of re-scanning RECIPE_DB once
  // per dish per event.
  var evStatsById = useMemo(function() {
    var catCache = {};
    function catIdCached(name) {
      if (!(name in catCache)) catCache[name] = getCatIdForDish(name) || "other";
      return catCache[name];
    }
    var out = {};
    pagedEvs.forEach(function(ev) {
      var menu = ev.menu || [];
      if (menu.length === 0 && ev.menuPackage && MENU_PACKAGES[ev.menuPackage]) {
        menu = MENU_PACKAGES[ev.menuPackage];
      }
      var byCat = {};
      menu.forEach(function(name) {
        var catId = catIdCached(name);
        byCat[catId] = (byCat[catId] || 0) + 1;
      });
      out[ev.id] = { total: menu.length, byCat: byCat, menu: menu };
    });
    return out;
  // eslint-disable-next-line
  }, [pagedEvs, pkgListVer]);

  function menuStats(ev) {
    return evStatsById[ev.id] || { total: 0, byCat: {}, menu: [] };
  }

  // ════════════════════════════════════════════════════════════
  // PACKAGES TAB STATE (5b)
  // ════════════════════════════════════════════════════════════
  var [selPkg, setSelPkg] = useState(null);

  // Package lock — once an admin locks a package, its own definition (dishes,
  // sections, pricing) can't be edited by anyone, admins included, until it's
  // unlocked with the shared package_unlock_code (Access Manager). Does NOT
  // affect any event/proposal already built from this package — only this
  // template. pkgEditable replaces isAdmin for every control that actually
  // mutates the selected package; isAdmin alone still gates things unrelated
  // to a specific package (creating a brand-new one, Duplicate, which clones
  // into a fresh unlocked copy rather than touching the locked original).
  var pkgLock = selPkg ? getPackageLock(selPkg) : { locked: false, locked_by: null, locked_at: null };
  var pkgEditable = isAdmin && !pkgLock.locked;

  useEffect(function() {
    var h = function() {
      setPkgListVer(function(v) { return v + 1; });
      if (selPkg && !dirty) setEditorSections(getSectionsForPackage(selPkg) || []);
    };
    window.addEventListener('ambria:menu-packages-refreshed', h);
    // Also re-render on any DISH_MASTER / RECIPE_DB / DISH_HINDI_MAP / DISH_CAT_MAP
    // change — a dish rename, section change, veg toggle or Hindi edit from
    // DishLibrary (or from any other open tab/device via realtime) needs to
    // flow into the Packages tab's rendered dish names/pills WITHOUT a page
    // refresh. Same handler, same re-pull of the open package's sections.
    var unsubDish = onDishDataChange(h);
    return function() {
      window.removeEventListener('ambria:menu-packages-refreshed', h);
      unsubDish();
    };
  }, [selPkg, dirty]);

  var pkgNames = Object.keys(MENU_PACKAGES).sort();
  var filteredPkgNames = (function(){
    var q = pkgSearchQ.trim().toLowerCase();
    return q ? pkgNames.filter(function(p){ return p.toLowerCase().indexOf(q) !== -1; }) : pkgNames;
  })();

  function pkgSummary(pkg) {
    var dishes = MENU_PACKAGES[pkg] || [];
    var sections = getSectionsForPackage(pkg);
    return { dishCount: dishes.length, sectionCount: sections.length };
  }

  function pkgUsageCount(pkg) {
    return safeArr(events).filter(function(e) { return e.menuPackage === pkg && e.date >= TODAY; }).length;
  }

  // ── Local editor state (5c — no writes yet, wires up in 5d) ────────
  var [editorSections, setEditorSections] = useState([]);
  var [dirty, setDirty]                   = useState(false);
  // Tells App.jsx's auto-reload-onto-a-new-build check (lib/unsavedWork.js)
  // this screen has real unsaved work right now — this editor requires an
  // explicit Save click (no more autosave), so `dirty` can sit true far
  // longer than any other screen's. Cleared on unmount too, so navigating
  // away from this tab (which already blocks/discards dirty edits itself,
  // see switchPkg/discardChanges) never leaves a stale flag behind.
  useEffect(function(){
    setUnsavedWork('menuPackages', dirty);
    return function(){ setUnsavedWork('menuPackages', false); };
  }, [dirty]);
  // What this tab last loaded/saved for the CURRENT selPkg — compared against
  // the live DB row right before every save (see savePackage) so a second
  // admin/tab's save in between can't be silently overwritten by this tab's
  // now-stale editorSections. Holds {dishes, sections} JSON strings, or null
  // before the first load.
  var lastKnownPkgRef = useRef(null);
  var [pkgConflict, setPkgConflict] = useState(null); // {remoteSections, remoteDishes} | null
  // Always-current mirror of editorSections, readable from inside an
  // in-flight savePackage()'s async continuation — see the staleness check
  // there. A plain closure over editorSections only ever sees the snapshot
  // from the render that called savePackage, never what's been typed since.
  var editorSectionsRef = useRef(null);
  editorSectionsRef.current = editorSections;
  // V89 — dnd-kit's SortableContext takes its `items` array by reference; a
  // brand-new array (from `.map()`) on every render — even one that only
  // edited a dish inside ONE section, leaving every section's id/order
  // untouched — reads to dnd-kit as "the sortable set changed", which
  // re-measures and was resetting this list's own scroll position back to
  // the top on literally any edit. Keying the memo off the joined id string
  // (not the array/object reference) keeps the SAME array identity across
  // renders unless a section is actually added, removed, or reordered.
  var sectionIdsKey = editorSections.map(function(s) { return s.id; }).join('|');
  var sectionIds = useMemo(function() { return sectionIdsKey ? sectionIdsKey.split('|') : []; }, [sectionIdsKey]);
  var [addDishInput, setAddDishInput]     = useState({}); // { [secId]: "text" }
  // V74: inline dish-name edit — renames the string within this package's section
  // only (same as typing a new name into "+ Add dish"); does not touch the master
  // catalogue/recipe, so a rename that doesn't match a real dish name will just
  // show "Unmapped" until it matches (or is added to the catalogue).
  var [editingDish, setEditingDish]       = useState(null); // { secId, name } | null
  var [editDishValue, setEditDishValue]   = useState('');
  // V74: sections collapse to just their header row by default — expand on click.
  // Keyed by section id; absent/false = collapsed. Resets naturally on package
  // switch since a new package's section ids won't match any stale keys here.
  var [expandedSecs, setExpandedSecs]     = useState({});
  function toggleSecExpanded(secId) {
    setExpandedSecs(function(p) { var n = { ...p }; if (n[secId]) delete n[secId]; else n[secId] = true; return n; });
  }
  // Dish search within the open package — sections with no match collapse out
  // of view entirely and matching sections force-expand, so a 34-section
  // package doesn't need manual expand-and-scan to find one dish.
  var [pkgDishQ, setPkgDishQ] = useState('');
  // V75: section header row was getting crowded (link badge, resync, unlink, SOP
  // default, sales dept…) — those all moved into a per-section settings modal.
  var [secSettingsOpen, setSecSettingsOpen] = useState(null); // section id, or null
  var [subSecSettingsOpen, setSubSecSettingsOpen] = useState(null); // V94: { secId, subId } | null
  // V73: catalogue section picker — bring dish_catalogue_sections into a package
  var [catalogueSections, setCatalogueSections] = useState([]); // { id, name, dept, sales_dept, sop_category_hint, dishes:[names] }
  var [catPickerOpen, setCatPickerOpen]         = useState(false);
  var [catPickerLoading, setCatPickerLoading]   = useState(false);
  // V74: linkback badge/resync/unlink — cache of catalogue_section_id -> name
  var [catSecNames, setCatSecNames]             = useState({});
  var [resyncing, setResyncing]                 = useState({}); // { [secId]: true }


  useEffect(function() {
    if (selPkg) {
      var loaded = getSectionsForPackage(selPkg) || [];
      // V66 reconcile: if flat dishes[] contains dishes missing from sections
      // (legacy pre-sections data), park them in an "Other" section so the
      // user sees the full package. Save will re-flatten and make both consistent.
      var flat = MENU_PACKAGES[selPkg] || [];
      // Baseline for the conflict check in savePackage — captured from what
      // this tab just loaded, BEFORE the orphan-reconciliation below mutates
      // `loaded` with a local-only, not-yet-saved change.
      lastKnownPkgRef.current = { sections: JSON.stringify(loaded), dishes: JSON.stringify(flat) };
      var inSections = {};
      loaded.forEach(function(s) {
        (s.dishes || []).forEach(function(d) { inSections[d] = true; });
        (s.subsections || []).forEach(function(sub) { (sub.dishes || []).forEach(function(d) { inSections[d] = true; }); });
      });
      var orphans = flat.filter(function(d) { return !inSections[d]; });
      if (orphans.length > 0) {
        var existingOther = loaded.find(function(s) { return (s.name || '').toLowerCase() === 'other' || s.sop_category === ''; });
        if (existingOther) {
          existingOther.dishes = (existingOther.dishes || []).concat(orphans);
        } else {
          loaded = loaded.concat([{ id: 'sec_recon_' + Date.now(), name: 'Other', sop_category: '', dishes: orphans }]);
        }
        console.warn('[MenuPackages] Reconciled ' + orphans.length + ' orphan dish(es) into "Other" section for package "' + selPkg + '". Save to persist.');
      }
      setEditorSections(loaded);
      setDirty(orphans.length > 0);  // mark dirty so user sees the save prompt and can confirm
      setAddDishInput({});
      setSelectedDishes({});
    } else {
      setEditorSections([]);
      setDirty(false);
      setAddDishInput({});
      setSelectedDishes({});
    }

  }, [selPkg]);

  // V74: resolve catalogue_section_id -> name for the 🔗 badge tooltip.
  // Fetches only ids not already cached; cache persists across package switches.
  useEffect(function() {
    var missing = [];
    editorSections.forEach(function(s) {
      if (s.catalogue_section_id && !catSecNames[s.catalogue_section_id]) missing.push(s.catalogue_section_id);
    });
    missing = Array.from(new Set(missing));
    if (missing.length === 0) return;
    (async function() {
      try {
        var res = await supabase.from('dish_catalogue_sections').select('id, name').in('id', missing);
        if (res.error) throw res.error;
        setCatSecNames(function(prev) {
          var next = { ...prev };
          (res.data || []).forEach(function(r) { next[r.id] = r.name; });
          return next;
        });
      } catch (e) { console.error('Failed to resolve catalogue section names:', e); }
    })();
  }, [editorSections]);

  function genSecId() { return 'sec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6); }

  // V66: bulk-move selection helpers
  function toggleDishSelect(dishName) {
    setSelectedDishes(function(prev) {
      var next = {};
      Object.keys(prev).forEach(function(k) { next[k] = prev[k]; });
      if (next[dishName]) delete next[dishName]; else next[dishName] = true;
      return next;
    });
  }
  function clearDishSelect() { setSelectedDishes({}); }
  // Select/deselect every dish in ONE section or subsection's own (already
  // search-filtered) visible list at once — additive against whatever's
  // already picked elsewhere, same merge pattern toggleDishSelect itself
  // uses, so selecting this section never clears another section's picks.
  // A toggle: deselects this exact list when every one of its dishes is
  // already picked, otherwise selects whatever of it isn't picked yet.
  function toggleSelectAllInList(dishNames) {
    if (!dishNames || dishNames.length === 0) return;
    setSelectedDishes(function(prev) {
      var allPicked = dishNames.every(function(n) { return !!prev[n]; });
      var next = {};
      Object.keys(prev).forEach(function(k) { next[k] = prev[k]; });
      dishNames.forEach(function(n) { if (allPicked) delete next[n]; else next[n] = true; });
      return next;
    });
  }
  // Flat, indented option list for the bulk "Move to" picker — a subsection
  // is a valid move target exactly like its parent, just addressed by its
  // own id (same shape DishSectionsEditor's flatSectionOptions uses).
  function flatPkgSectionOptions() {
    var out = [];
    (editorSections || []).forEach(function(s) {
      out.push({ id: s.id, label: s.name || T2('(unnamed)') });
      (s.subsections || []).forEach(function(sub) {
        out.push({ id: sub.id, label: '— ' + (sub.name || T2('(unnamed)')) });
      });
    });
    return out;
  }

  function bulkMoveToSection(targetSecId) {
    if (!targetSecId || !pkgEditable) return;
    var names = Object.keys(selectedDishes);
    if (names.length === 0) return;
    var picked = {}; names.forEach(function(n) { picked[n] = true; });
    setEditorSections(function(prev) {
      // Strip picked dishes from every section AND every subsection — spread
      // the rest of each through untouched. This used to rebuild every
      // section as a bare {id, name, sop_category, dishes}, which silently
      // dropped sales_dept, catalogue_section_id (the catalogue link) and
      // subsections off EVERY section in the package on any bulk move, not
      // just the ones actually touched. It also never reached into
      // subsections at all, so a picked dish already living in one could
      // end up duplicated once appended to its new target.
      var stripped = prev.map(function(s) {
        return {
          ...s,
          dishes: (s.dishes || []).filter(function(n) { return !picked[n]; }),
          subsections: (s.subsections || []).map(function(sub) {
            return { ...sub, dishes: (sub.dishes || []).filter(function(n) { return !picked[n]; }) };
          }),
        };
      });
      // Append picked (in original picked order) to the target, skipping
      // duplicates. Target is either a top-level section or one of its
      // subsections — check both.
      return stripped.map(function(s) {
        if (s.id === targetSecId) {
          var have = {}; (s.dishes || []).forEach(function(n) { have[n] = true; });
          var toAdd = names.filter(function(n) { return !have[n]; });
          return { ...s, dishes: (s.dishes || []).concat(toAdd) };
        }
        var subIdx = (s.subsections || []).findIndex(function(sub) { return sub.id === targetSecId; });
        if (subIdx === -1) return s;
        var nextSubs = s.subsections.slice();
        var sub = nextSubs[subIdx];
        var have2 = {}; (sub.dishes || []).forEach(function(n) { have2[n] = true; });
        var toAdd2 = names.filter(function(n) { return !have2[n]; });
        nextSubs[subIdx] = { ...sub, dishes: (sub.dishes || []).concat(toAdd2) };
        return { ...s, subsections: nextSubs };
      });
    });
    setSelectedDishes({});
    setDirty(true);
  }

  // Bulk counterpart to removeDishFromSection/removeDishFromSubsection —
  // strips every picked dish out of every section AND every subsection,
  // reusing the exact same spread-preserving shape bulkMoveToSection's own
  // strip step already uses (a bare {id,name,sop_category,dishes} rebuild
  // here would silently drop sales_dept/catalogue_section_id/subsections off
  // every section in the package, not just the ones actually touched).
  function bulkRemoveSelected() {
    if (!pkgEditable) return;
    var names = Object.keys(selectedDishes);
    if (names.length === 0) return;
    if (!window.confirm(T2('Remove') + ' ' + names.length + ' ' + T2('dish(es) from this package?'))) return;
    var picked = {}; names.forEach(function(n) { picked[n] = true; });
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        return {
          ...s,
          dishes: (s.dishes || []).filter(function(n) { return !picked[n]; }),
          subsections: (s.subsections || []).map(function(sub) {
            return { ...sub, dishes: (sub.dishes || []).filter(function(n) { return !picked[n]; }) };
          }),
        };
      });
    });
    setSelectedDishes({});
    setDirty(true);
  }

  function addSection() {
    var newId = genSecId();
    setEditorSections(function(prev) {
      return [...prev, { id: newId, name: 'New section', sop_category: '', sales_dept: 'kit', dishes: [] }];
    });
    setExpandedSecs(function(p) { return { ...p, [newId]: true }; }); // V74: new section starts expanded, not hidden
    setDirty(true);
  }

  // Active dishes currently linked to one catalogue section, via
  // dish_section_links (the real many-to-many join table) — querying
  // dishes_master.section_id/sort_in_section here instead used to read a
  // column that stopped being written the moment that migration shipped,
  // so it quietly returned a permanently frozen membership list: a dish
  // moved or added to a section afterward never showed up (resync below
  // kept reporting "Already in sync" forever, not because it was, but
  // because it could never see the change at all). getAllDishes() already
  // carries each dish's real section_ids/section_sort, hydrated from
  // dish_section_links and kept live by realtime — no separate query
  // needed. Sorted by that section's own sort_order (the Sections tab's
  // own drag-reorder).
  function liveDishesInCatalogueSection(catSectionId) {
    if (!catSectionId || !getAllDishes) return [];
    var rows = getAllDishes({ includeInactive: false })
      .filter(function(d) { return (d.section_ids || []).indexOf(catSectionId) !== -1; })
      .map(function(d) { return { name: d.dish_name, sort: (d.section_sort && d.section_sort[catSectionId] != null) ? d.section_sort[catSectionId] : 0 }; });
    rows.sort(function(a, b) { return (a.sort - b.sort) || a.name.localeCompare(b.name); });
    return rows.map(function(r) { return r.name; });
  }

  // V73: fetch catalogue sections + their dishes once, cached for the session.
  async function loadCatalogueForPicker() {
    if (catalogueSections.length > 0 || catPickerLoading) return;
    setCatPickerLoading(true);
    try {
      var secRes = await supabase.from('dish_catalogue_sections')
        .select('id, name, dept, sales_dept, sop_category_hint, sort_order, parent_section_id')
        .order('sort_order', { ascending: true });
      if (secRes.error) throw secRes.error;
      var allDishRows = getAllDishes ? getAllDishes({ includeInactive: false }) : [];
      var bySection = {};
      allDishRows.forEach(function(d) {
        (d.section_ids || []).forEach(function(sid) {
          if (!bySection[sid]) bySection[sid] = [];
          bySection[sid].push({ name: d.dish_name, sort: (d.section_sort && d.section_sort[sid] != null) ? d.section_sort[sid] : 0 });
        });
      });
      Object.keys(bySection).forEach(function(k) {
        bySection[k].sort(function(a, b) { return (a.sort - b.sort) || a.name.localeCompare(b.name); });
      });
      var enriched = (secRes.data || []).map(function(s) {
        return { ...s, dishes: (bySection[s.id] || []).map(function(d) { return d.name; }) };
      });
      // sort_order used to only rank a section among its own dept's rows
      // (DishSectionsEditor split into 4 dept tabs, each renumbering
      // independently), which was the actual cause of this picker showing
      // sections interleaved out of order. Fixed at the source: that editor
      // is now one combined list with a genuinely global sort_order (it
      // self-heals any pre-existing per-dept duplicates into a clean global
      // sequence the first time it loads), so this query's own ORDER BY is
      // already correct — no client-side re-sort needed here.
      setCatalogueSections(enriched);
    } catch (e) {
      alert('Failed to load catalogue sections: ' + e.message);
    } finally { setCatPickerLoading(false); }
  }

  // V73: append a package section pre-populated from a catalogue section.
  // Stores catalogue_section_id linkback for future features (badge, resync, etc.).
  // V85 — catalogueSections is flat (dish_catalogue_sections rows, now
  // including subsections since the Dish Library can nest them). Order for
  // display as parent, then its own subsections right after (indented) —
  // otherwise a subsection looks like just another ordinary top-level
  // section, indistinguishable from a real parent.
  function orderedCatalogueOptions() {
    var top = catalogueSections.filter(function(s) { return !s.parent_section_id; });
    var subsByParent = {};
    catalogueSections.forEach(function(s) {
      if (s.parent_section_id) { (subsByParent[s.parent_section_id] = subsByParent[s.parent_section_id] || []).push(s); }
    });
    var out = [];
    top.forEach(function(s) {
      out.push(s);
      (subsByParent[s.id] || []).forEach(function(sub) { out.push({ ...sub, __isSub: true }); });
    });
    return out;
  }

  function addSectionFromCatalogue(catSec) {
    var newId = genSecId();
    // If this is a top-level catalogue section, bring its own subsections
    // (and their dishes) along too — the whole nested structure carries over
    // in one click instead of having to rebuild it by hand in the package.
    // catalogue_section_id: sub.id — without this, every subsection brought
    // in this way started permanently unlinked from its own catalogue row
    // (only the TOP-level section above got a real link). Found via an
    // architecture audit: 314 live subsections across all 24 packages had no
    // catalogue link at all, reproducing on every use of this exact button.
    var subs = catSec.parent_section_id ? [] : catalogueSections
      .filter(function(s) { return s.parent_section_id === catSec.id; })
      .map(function(sub) { return { id: genSubId(), name: sub.name, dishes: sub.dishes.slice(), catalogue_section_id: sub.id }; });
    setEditorSections(function(prev) {
      return [...prev, {
        id: newId,
        name: catSec.name,
        sop_category: catSec.sop_category_hint || '',
        sales_dept: catSec.sales_dept || 'kit', // quick-fill default from the catalogue section — editable per package after
        dishes: catSec.dishes.slice(),
        catalogue_section_id: catSec.id,
        subsections: subs,
      }];
    });
    setExpandedSecs(function(p) { return { ...p, [newId]: true }; }); // V74: new section starts expanded
    setDirty(true);
    setCatPickerOpen(false);
  }

  // V74: pull any new dishes added to the catalogue section since this package
  // section was created/last resynced. Appends only — never reorders or removes.
  async function resyncSection(sec) {
    if (!sec.catalogue_section_id || resyncing[sec.id]) return;
    setResyncing(function(p) { return { ...p, [sec.id]: true }; });
    try {
      var liveNames = liveDishesInCatalogueSection(sec.catalogue_section_id);
      var have = {}; (sec.dishes || []).forEach(function(d) { have[d] = true; });
      var toAdd = liveNames.filter(function(n) { return !have[n]; });
      if (toAdd.length === 0) { alert(T2('Already in sync')); return; }
      setEditorSections(function(prev) {
        return prev.map(function(s) { return s.id === sec.id ? { ...s, dishes: (s.dishes || []).concat(toAdd) } : s; });
      });
      setDirty(true);
      alert(T2('Added') + ' ' + toAdd.length + ' ' + T2('dish(es) from catalogue'));
    } catch (e) {
      alert(T2('Resync failed') + ': ' + (e.message || e));
    } finally {
      setResyncing(function(p) { var n = { ...p }; delete n[sec.id]; return n; });
    }
  }
  function unlinkSection(secId) {
    setEditorSections(function(prev) { return prev.map(function(s) { return s.id === secId ? { ...s, catalogue_section_id: null } : s; }); });
    setDirty(true);
  }
  // V76: attach an EXISTING (hand-built) section to a catalogue section, without
  // touching its current dish list — non-destructive alternative to recreating the
  // section via "From catalogue". Enables catalogue-browse + pre-select in proposals.
  function linkSectionToCatalogue(secId, catSecId) {
    setEditorSections(function(prev) { return prev.map(function(s) { return s.id === secId ? { ...s, catalogue_section_id: catSecId || null } : s; }); });
    setDirty(true);
  }
  function renameSection(secId, newName) {
    setEditorSections(function(prev) { return prev.map(function(s) { return s.id === secId ? { ...s, name: newName } : s; }); });
    setDirty(true);
  }
  function setSectionCategory(secId, catName) {
    setEditorSections(function(prev) { return prev.map(function(s) { return s.id === secId ? { ...s, sop_category: catName } : s; }); });
    setDirty(true);
  }
  // V75: which Proposal-builder dept tab this section's dishes show up under —
  // set explicitly per package section (independent of any catalogue section's
  // own sales_dept, which is just a quick-fill convenience for building packages).
  function setSectionDept(secId, deptId) {
    setEditorSections(function(prev) { return prev.map(function(s) { return s.id === secId ? { ...s, sales_dept: deptId } : s; }); });
    setDirty(true);
  }
  function deleteSection(secId) {
    var sec = editorSections.find(function(s) { return s.id === secId; });
    if (!sec) return;
    if (sec.dishes.length > 0 && !window.confirm('Delete section "' + (sec.name||'') + '" with ' + sec.dishes.length + ' dishes? Dishes will be removed from this package (but stay in the Dish Library).')) return;
    setEditorSections(function(prev) { return prev.filter(function(s) { return s.id !== secId; }); });
    setDirty(true);
  }
  // One-click wipe of every section in the package, instead of clicking the
  // per-section × one at a time — same "dishes stay in the Dish Library"
  // guarantee as a single deleteSection, just for all of them at once. Not
  // persisted until Save, so Discard is still the undo if this was a
  // mis-click. Gated by its own modal (clearSectionsConfirmOpen, rendered
  // below) rather than window.confirm — a native confirm is one Enter-press
  // away from going through on muscle memory alone; the modal names every
  // section about to go and requires an explicit click on its own button.
  var [clearSectionsConfirmOpen, setClearSectionsConfirmOpen] = useState(false);
  function clearAllSections() {
    if (!pkgEditable || editorSections.length === 0) return;
    setClearSectionsConfirmOpen(true);
  }
  function confirmClearAllSections() {
    setEditorSections([]);
    setDirty(true);
    setClearSectionsConfirmOpen(false);
  }

  // ── Section drag-and-drop reorder (V74) ──────────────────────────
  // Sections live inside the sections JSONB on menu_packages, so reorder is
  // purely a local array move; existing savePackage() persists on Save click.
  var dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  function handleSectionDragEnd(event) {
    var active = event.active;
    var over = event.over;
    if (!over || active.id === over.id) return;
    setEditorSections(function(prev) {
      var oldIdx = prev.findIndex(function(s){ return s.id === active.id; });
      var newIdx = prev.findIndex(function(s){ return s.id === over.id; });
      if (oldIdx < 0 || newIdx < 0) return prev;
      return arrayMove(prev, oldIdx, newIdx);
    });
    setDirty(true);
  }
  // V74: reorder dishes within one section — lets the list match written-menu order.
  function handleDishDragEnd(secId, event) {
    var active = event.active;
    var over = event.over;
    if (!over || active.id === over.id) return;
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        var oldIdx = s.dishes.indexOf(active.id);
        var newIdx = s.dishes.indexOf(over.id);
        if (oldIdx < 0 || newIdx < 0) return s;
        return { ...s, dishes: arrayMove(s.dishes, oldIdx, newIdx) };
      });
    });
    setDirty(true);
  }
  function addDishToSection(secId, name) {
    var trimmed = (name || '').trim();
    if (!trimmed) return;
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        if (s.dishes.indexOf(trimmed) !== -1) return s;
        return { ...s, dishes: [...s.dishes, trimmed] };
      });
    });
    setAddDishInput(function(p) { return { ...p, [secId]: '' }; });
    setDirty(true);
  }
  function removeDishFromSection(secId, name) {
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, dishes: s.dishes.filter(function(d) { return d !== name; }) };
      });
    });
    setDirty(true);
  }

  // V85 — one level of subsections within a package section (e.g. Main Course
  // > Hyderabadi Cuisine, Amritsari Cuisine). Same {id,name,dishes} shape as a
  // section, just nested one level; never itself has further subsections.
  function genSubId() { return 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6); }
  function addSubsection(secId) {
    var name = (window.prompt(T2('New subsection name:')) || '').trim();
    if (!name) return;
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, subsections: (s.subsections || []).concat([{ id: genSubId(), name: name, dishes: [] }]) };
      });
    });
    setDirty(true);
  }
  function renameSubsection(secId, subId, newName) {
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, subsections: (s.subsections || []).map(function(sub) { return sub.id === subId ? { ...sub, name: newName } : sub; }) };
      });
    });
    setDirty(true);
  }
  function deleteSubsection(secId, subId) {
    var sec = editorSections.find(function(s) { return s.id === secId; });
    var sub = sec && (sec.subsections || []).find(function(x) { return x.id === subId; });
    if (!sub) return;
    if (sub.dishes.length > 0 && !window.confirm('Delete subsection "' + (sub.name || '') + '" with ' + sub.dishes.length + ' dish(es)? They\'ll move back to "' + (sec.name || '') + '" directly (not removed from the package).')) return;
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        var have = {}; (s.dishes || []).forEach(function(d) { have[d] = true; });
        var reclaimed = (sub.dishes || []).filter(function(d) { return !have[d]; });
        return { ...s, dishes: (s.dishes || []).concat(reclaimed), subsections: (s.subsections || []).filter(function(x) { return x.id !== subId; }) };
      });
    });
    setDirty(true);
  }
  function addDishToSubsection(secId, subId, name) {
    var trimmed = (name || '').trim();
    if (!trimmed) return;
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, subsections: (s.subsections || []).map(function(sub) {
          if (sub.id !== subId) return sub;
          if (sub.dishes.indexOf(trimmed) !== -1) return sub;
          return { ...sub, dishes: [...sub.dishes, trimmed] };
        }) };
      });
    });
    setAddDishInput(function(p) { return { ...p, [subId]: '' }; });
    setDirty(true);
  }
  function removeDishFromSubsection(secId, subId, name) {
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, subsections: (s.subsections || []).map(function(sub) {
          return sub.id === subId ? { ...sub, dishes: sub.dishes.filter(function(d) { return d !== name; }) } : sub;
        }) };
      });
    });
    setDirty(true);
  }
  // V94 — a subsection can carry its own sales_dept/catalogue_section_id,
  // same as a top-level section (setSectionDept/linkSectionToCatalogue/
  // unlinkSection/resyncSection above) — e.g. "Aerated Drinks" under
  // "Beverages" routed to the bev tab and pooling its own catalogue section,
  // independently of its parent. A null sales_dept here (the "— inherit
  // parent —" option) falls back to the parent's own dept at read time —
  // see dishNameToPkgDept in useMenuItemGrouping.js / eventItems.js.
  function updateSubsection(secId, subId, patch) {
    setEditorSections(function(prev) {
      return prev.map(function(s) {
        if (s.id !== secId) return s;
        return { ...s, subsections: (s.subsections || []).map(function(sub) {
          return sub.id === subId ? { ...sub, ...patch } : sub;
        }) };
      });
    });
    setDirty(true);
  }
  function setSubsectionDept(secId, subId, deptId) { updateSubsection(secId, subId, { sales_dept: deptId || null }); }
  function linkSubsectionToCatalogue(secId, subId, catSecId) { updateSubsection(secId, subId, { catalogue_section_id: catSecId || null }); }
  function unlinkSubsection(secId, subId) { updateSubsection(secId, subId, { catalogue_section_id: null }); }
  async function resyncSubsection(sec, sub) {
    var resyncKey = sec.id + ':' + sub.id;
    if (!sub.catalogue_section_id || resyncing[resyncKey]) return;
    setResyncing(function(p) { return { ...p, [resyncKey]: true }; });
    try {
      var liveNames = liveDishesInCatalogueSection(sub.catalogue_section_id);
      var have = {}; (sub.dishes || []).forEach(function(d) { have[d] = true; });
      var toAdd = liveNames.filter(function(n) { return !have[n]; });
      if (toAdd.length === 0) { alert(T2('Already in sync')); return; }
      updateSubsection(sec.id, sub.id, { dishes: (sub.dishes || []).concat(toAdd) });
      alert(T2('Added') + ' ' + toAdd.length + ' ' + T2('dish(es) from catalogue'));
    } catch (e) {
      alert(T2('Resync failed') + ': ' + (e.message || e));
    } finally {
      setResyncing(function(p) { var n = { ...p }; delete n[resyncKey]; return n; });
    }
  }
  // subId is optional — present when renaming a dish inside a subsection
  // rather than the section's own direct dish list.
  function startEditDish(secId, name, subId) { setEditingDish({ secId: secId, subId: subId || null, name: name }); setEditDishValue(name); }
  function cancelEditDish() { setEditingDish(null); setEditDishValue(''); }
  function commitEditDish() {
    if (!editingDish) return;
    var secId = editingDish.secId, subId = editingDish.subId, oldName = editingDish.name;
    var newName = (editDishValue || '').trim();
    if (!newName || newName === oldName) { cancelEditDish(); return; }
    var sec = editorSections.find(function(s) { return s.id === secId; });
    if (subId) {
      var sub = sec && (sec.subsections || []).find(function(s) { return s.id === subId; });
      if (sub && sub.dishes.indexOf(newName) !== -1) { alert('"' + newName + '" ' + T2('is already in this subsection.')); return; }
      setEditorSections(function(prev) {
        return prev.map(function(s) {
          if (s.id !== secId) return s;
          return { ...s, subsections: (s.subsections || []).map(function(sb) {
            return sb.id !== subId ? sb : { ...sb, dishes: sb.dishes.map(function(d) { return d === oldName ? newName : d; }) };
          }) };
        });
      });
    } else {
      if (sec && sec.dishes.indexOf(newName) !== -1) { alert('"' + newName + '" ' + T2('is already in this section.')); return; }
      setEditorSections(function(prev) {
        return prev.map(function(s) {
          if (s.id !== secId) return s;
          return { ...s, dishes: s.dishes.map(function(d) { return d === oldName ? newName : d; }) };
        });
      });
    }
    setDirty(true);
    cancelEditDish();
  }
  function discardChanges() {
    if (!selPkg) return;
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    setEditorSections(getSectionsForPackage(selPkg));
    setDirty(false);
    setAddDishInput({});
  }
  function getDishType(name) {
    if (!name) return 'unmapped';
    if (resolveDishStore(name)) return 'inventory';
    if (findRecipeForDish(name)) return 'sop';
    return 'unmapped';
  }

  // V74: forces a re-render with no data reload — for badges/dots computed live from
  // module-level caches (DISH_MASTER, RECIPE_DB, DISH_STORE_MAP) that this component
  // doesn't hold as React state. Bump after any write to those caches (veg toggle,
  // SOP/Inventory/no-SOP mapping) instead of re-deriving editorSections from source,
  // which would silently discard unsaved section/dish edits still sitting in local state.
  var [dishCacheTick, setDishCacheTick] = useState(0);
  async function cycleDishVeg(dishName, current) {
    if (!pkgEditable) return;
    var next = current == null ? 'veg' : current === 'veg' ? 'nonveg' : current === 'nonveg' ? 'egg' : null;
    try {
      var res = await supabase.from('dishes_master').upsert({ dish_name: dishName, diet: next }, { onConflict: 'dish_name' });
      if (res.error) throw res.error;
      upsertDishMaster(dishName, { diet: next });
      setDishCacheTick(function(v) { return v + 1; });
    } catch (e) { alert('Update failed: ' + (e.message || e)); }
  }

  // ── Save / lifecycle (5d) ─────────────────────────────────────────
  var [saving, setSaving] = useState(false);

  // Strip client-only cruft before persisting. Keeps id (stable ref).
  // THIS is the authoritative list of fields a package section/subsection
  // can have. It's a field whitelist, not a spread, so adding a new field
  // to a section anywhere else in the app means adding it here too — miss
  // that and every autosave from this editor silently strips the new field
  // back off on the next save. The exact same whitelist shape in
  // DishLibrary.jsx's applyRenameToPackages and DishMappingModal.jsx's
  // handleAddToPackage/handleRemoveFromPackage already caused real data loss
  // this way (2026-10-30) before those were switched to spread-based
  // reconstruction — this one can't use that trick (it's the serializer
  // deciding what's valid, not a cascade copying an existing row), so keep
  // it in sync by hand instead.
  function serializeSections(secs) {
    return (secs || []).map(function(s) {
      var out = {
        id: s.id || genSecId(),
        name: (s.name || '').trim() || 'Untitled',
        sop_category: s.sop_category || '',
        sales_dept: s.sales_dept || 'kit',
        dishes: (s.dishes || []).map(function(d) { return (d || '').trim(); }).filter(Boolean),
        subsections: (s.subsections || []).map(function(sub) {
          var subOut = {
            id: sub.id || genSubId(),
            name: (sub.name || '').trim() || 'Untitled',
            dishes: (sub.dishes || []).map(function(d) { return (d || '').trim(); }).filter(Boolean)
          };
          if (sub.sales_dept) subOut.sales_dept = sub.sales_dept;
          if (sub.catalogue_section_id) subOut.catalogue_section_id = sub.catalogue_section_id;
          return subOut;
        }).filter(function(sub) { return sub.name && sub.name !== 'Untitled' || sub.dishes.length > 0; })
      };
      if (s.catalogue_section_id) out.catalogue_section_id = s.catalogue_section_id;
      return out;
    });
  }

  function clearMenuPackageCaches() {
    try {
      localStorage.removeItem('ambria_menu_packages');
      localStorage.removeItem('ambria_cfg_menu_packages');
    } catch(e) {}
  }

  // Autosave (below) fires ~1.2s after the user stops editing — easily long
  // enough for a second admin/tab to have saved this SAME package in between,
  // especially on a shared "Luxury Veg"-style package several people touch.
  // Blindly writing this tab's editorSections would silently replace their
  // save with this tab's, dropping whatever they'd changed (e.g. a
  // catalogue-section link/resync this tab never loaded). Re-check the live
  // row right before writing unless `force` says the user already confirmed
  // the overwrite.
  async function savePackage(force) {
    if (!selPkg || saving) return;
    if (pkgLock.locked) return; // locked — nothing should have gone dirty in the first place
    if (!force && lastKnownPkgRef.current) {
      try {
        var checkRes = await supabase.from('menu_packages').select('sections, dishes').eq('name', selPkg).single();
        if (checkRes.error) throw checkRes.error;
        var remoteSections = Array.isArray(checkRes.data.sections) ? checkRes.data.sections
          : (typeof checkRes.data.sections === 'string' ? JSON.parse(checkRes.data.sections || '[]') : []);
        var remoteDishes = Array.isArray(checkRes.data.dishes) ? checkRes.data.dishes
          : (typeof checkRes.data.dishes === 'string' ? JSON.parse(checkRes.data.dishes || '[]') : []);
        if (JSON.stringify(remoteSections) !== lastKnownPkgRef.current.sections || JSON.stringify(remoteDishes) !== lastKnownPkgRef.current.dishes) {
          setPkgConflict({ remoteSections: remoteSections, remoteDishes: remoteDishes });
          return;
        }
      } catch (e) {
        console.warn('[MenuPackages] conflict check failed, saving anyway:', e);
      }
    }
    // Snapshot the exact array this save is persisting — compared against
    // editorSectionsRef.current once the write round-trips back (see below).
    var sectionsAtSaveStart = editorSections;
    var serialized = serializeSections(editorSections);
    var flatDishes = flattenSectionsToDishes(serialized);
    setSaving(true);
    try {
      // Read the row back post-write rather than caching the local `serialized`
      // object verbatim: Postgres's jsonb storage re-orders object keys (by key
      // length, then lexically) on every round trip, so a future conflict
      // check's live SELECT never comes back byte-identical to this tab's own
      // pre-write JS object even when nothing else touched the row —
      // JSON.stringify saw that as "changed elsewhere" on every second-and-later
      // autosave in the same editing session, even with only one person editing.
      // Caching the string the DB itself just handed back keeps the baseline in
      // the same canonical form the next live check will compare against.
      var res = await supabase.from('menu_packages')
        .update({ dishes: flatDishes, sections: serialized })
        .eq('name', selPkg)
        .select('sections, dishes')
        .single();
      if (res.error) throw res.error;
      setPackageSections(selPkg, serialized, flatDishes);
      lastKnownPkgRef.current = { sections: JSON.stringify(res.data.sections), dishes: JSON.stringify(res.data.dishes) };

      clearMenuPackageCaches();
      await refreshMenuPackages();
      // This write takes two round trips (the conflict check above, then this
      // update+select) — easily long enough for someone to keep typing (e.g.
      // renaming a section) after clicking Save but before it's actually
      // finished writing. Blindly writing the serialized/trimmed snapshot
      // back here used to stomp whatever they'd typed in that window with
      // this save's now-stale copy, which is exactly what made renaming feel
      // like it was fighting the keyboard. Only sync editorSections back
      // from the save if nothing has changed since it started; otherwise
      // leave their newer text alone — it's still marked dirty, so Save
      // stays enabled for them to click again.
      if (editorSectionsRef.current === sectionsAtSaveStart) {
        setEditorSections(serialized);
        setDirty(false);
      }
    } catch (e) {
      console.error('savePackage failed:', e);
      alert('Save failed: ' + (e.message || e));
    } finally {
      setSaving(false);
    }
  }

  // "Reload their version" — discard this tab's unsaved edits and pick up
  // whatever the other save actually wrote, instead of fighting it.
  function discardForRemotePkg() {
    if (!pkgConflict) return;
    setEditorSections(pkgConflict.remoteSections);
    lastKnownPkgRef.current = { sections: JSON.stringify(pkgConflict.remoteSections), dishes: JSON.stringify(pkgConflict.remoteDishes) };
    setDirty(false);
    setPkgConflict(null);
  }

  // V98 — explicit Save only, by request: V80's 1.2s-after-you-stop-typing
  // autosave is gone. editorSections now only ever persists from a direct
  // click on the Save button (or the conflict modal's own explicit
  // "Overwrite"/savePackage(true) path) — nothing fires on its own anymore.

  // Switching packages while an edit is still unsaved would otherwise
  // silently drop it (the editor reloads from source on selPkg change) — now
  // that there's no autosave left to flush first, block the switch instead
  // of saving on the user's behalf, same as createPackage/duplicatePackage/
  // lockSelectedPackage/deletePackage already do.
  // Returns whether the switch actually happened — callers that also jump to
  // the Packages tab (onJumpToPackage below) need to know, so a blocked jump
  // doesn't still flip the tab over to show the OLD, still-dirty package as
  // if the jump had succeeded.
  function switchPkg(name) {
    if (dirty && selPkg && selPkg !== name) { alert('Save or discard current changes first.'); return false; }
    setSelPkg(name);
    setPkgDishQ('');
    return true;
  }

  async function createPackage() {
    if (dirty) { alert('Save or discard current changes first.'); return; }
    var name = (window.prompt('New package name:') || '').trim();
    if (!name) return;
    if (MENU_PACKAGES[name]) { alert('A package named "' + name + '" already exists.'); return; }
    setSaving(true);
    try {
      var newId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2);
      // A plain insert, not an upsert — the client-side MENU_PACKAGES[name]
      // check above can be stale if another admin just created the same name;
      // an upsert with onConflict:'name' would then silently reassign that
      // EXISTING package's id to this freshly generated one, orphaning
      // anything that referenced the old id. A genuine name collision should
      // fail loudly here, not clobber the other package's identity.
      var res = await supabase.from('menu_packages')
        .insert({ id: newId, name: name, dishes: [], sections: [], is_active: true });
      if (res.error) {
        if (res.error.code === '23505') { alert('A package named "' + name + '" already exists.'); return; }
        throw res.error;
      }
      setPackageSections(name, [], []);
      clearMenuPackageCaches();
      await refreshMenuPackages();
      setSelPkg(name);
    } catch (e) {
      console.error('createPackage failed:', e);
      alert('Create failed: ' + (e.message || e));
    } finally {
      setSaving(false);
    }
  }

  async function duplicatePackage() {
    if (!selPkg) return;
    if (dirty) { alert('Save or discard current changes first.'); return; }
    var suggested = selPkg + ' (copy)';
    var name = (window.prompt('Duplicate as:', suggested) || '').trim();
    if (!name) return;
    if (MENU_PACKAGES[name]) { alert('A package named "' + name + '" already exists.'); return; }
    var srcSections = getSectionsForPackage(selPkg);
    // Regenerate ids so the copy has independent stable refs
    var copySections = srcSections.map(function(s) { return { ...s, id: genSecId(), dishes: s.dishes.slice() }; });
    var serialized = serializeSections(copySections);
    var flatDishes = flattenSectionsToDishes(serialized);
    setSaving(true);
    try {
      var newId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2);
      // Plain insert, same reasoning as createPackage above — a stale
      // name-collision check must fail loudly on a genuine conflict, not
      // silently reassign an existing package's id via upsert's onConflict.
      var res = await supabase.from('menu_packages')
        .insert({ id: newId, name: name, dishes: flatDishes, sections: serialized, is_active: true,
          no_auto_select_overrides: MENU_PACKAGE_NO_AUTO_OVERRIDES[selPkg] || {},
          alt_group_overrides: MENU_PACKAGE_ALT_GROUP_OVERRIDES[selPkg] || {} });
      if (res.error) {
        if (res.error.code === '23505') { alert('A package named "' + name + '" already exists.'); return; }
        throw res.error;
      }
      setPackageSections(name, serialized, flatDishes);
      clearMenuPackageCaches();
      await refreshMenuPackages();
      setSelPkg(name);
    } catch (e) {
      console.error('duplicatePackage failed:', e);
      alert('Duplicate failed: ' + (e.message || e));
    } finally {
      setSaving(false);
    }
  }

  async function deletePackage() {
    if (!selPkg) return;
    if (pkgLock.locked) { alert('This package is locked. Unlock it first.'); return; }
    if (dirty) { alert('Save or discard current changes first.'); return; }
    var usage = pkgUsageCount(selPkg);
    var warn = 'Permanently delete package "' + selPkg + '"?';
    if (usage > 0) warn += '\n\n⚠ ' + usage + ' upcoming function(s) still reference this package. Their existing menus stay intact, but they will lose the package link.';
    warn += '\n\nThis is a HARD delete — the row is removed from Supabase and cannot be restored.';
    if (!window.confirm(warn)) return;
    setSaving(true);
    try {
      var res = await supabase.from('menu_packages')
        .delete()
        .eq('name', selPkg);
      if (res.error) throw res.error;
      delete MENU_PACKAGES[selPkg];
      delete MENU_PACKAGE_SECTIONS[selPkg];
      clearMenuPackageCaches();
      await refreshMenuPackages();
      setSelPkg(null);
    } catch (e) {
      console.error('deletePackage failed:', e);
      alert('Delete failed: ' + (e.message || e));
    } finally {
      setSaving(false);
    }
  }

  // ── Package lock (V95) ─────────────────────────────────────────────
  // Locking needs no code — any admin can freeze a package they just
  // finished. Unlocking does, so a frozen package stays frozen for anyone
  // who doesn't know the shared code, admins included. No code configured
  // yet (Access Manager's Package Unlock Code is blank) falls back to a
  // plain confirmation, same fallback pattern as the FP re-open code.
  var [pkgUnlockPrompt, setPkgUnlockPrompt] = useState(null); // { attempt, error } | null
  var [pkgLockSaving, setPkgLockSaving] = useState(false);
  async function lockSelectedPackage() {
    if (!selPkg || pkgLock.locked || pkgLockSaving) return;
    if (dirty) { alert('Save or discard current changes first.'); return; }
    setPkgLockSaving(true);
    try {
      await setPackageLock(selPkg, true, currentUser?.name || null);
      // A pending bulk-move selection is itself a half-finished edit —
      // clear it along with the lock so the (now-hidden) toolbar can't be
      // left pointing at stale picks.
      setSelectedDishes({});
    } catch (e) {
      alert('Could not lock: ' + (e.message || e));
    } finally {
      setPkgLockSaving(false);
    }
  }
  function openUnlockPrompt() {
    if (!selPkg || !pkgLock.locked) return;
    setPkgUnlockPrompt({ attempt: '', error: '' });
  }
  async function confirmUnlockSelectedPackage() {
    if (!selPkg || pkgLockSaving) return;
    var required = (APP_SETTINGS.package_unlock_code || '').trim();
    if (required) {
      var typed = ((pkgUnlockPrompt && pkgUnlockPrompt.attempt) || '').trim();
      if (typed !== required) {
        setPkgUnlockPrompt(function(p) { return { ...(p || { attempt: '' }), error: 'Wrong code.' }; });
        return;
      }
    } else if (!window.confirm('Unlock package "' + selPkg + '"?')) {
      return;
    }
    setPkgLockSaving(true);
    try {
      await setPackageLock(selPkg, false, null);
      setPkgUnlockPrompt(null);
    } catch (e) {
      alert('Could not unlock: ' + (e.message || e));
    } finally {
      setPkgLockSaving(false);
    }
  }

  // ── CSV import / export (5e) ──────────────────────────────────────
  var [csvOpen, setCsvOpen]         = useState(false);
  var [csvRows, setCsvRows]         = useState([]);
  var [csvOpsItems, setCsvOpsItems] = useState([]);
  var [csvFile, setCsvFile]         = useState('');
  var [csvErrors, setCsvErrors]     = useState([]);
  var [csvLoading, setCsvLoading]   = useState(false);
  var [csvSaving, setCsvSaving]     = useState(false);

  function exportCurrentPackage() {
    if (!selPkg) return;
    var sections = getSectionsForPackage(selPkg);
    var lines = ['package,section,dish,type,sop_category,ops_item,qty_per_cover,hindi'];
    sections.forEach(function(sec) {
      sec.dishes.forEach(function(d) {
        var store = resolveDishStore(d);
        var hi = resolveDishHindi(d) || '';
        var type = store ? 'inventory' : (findRecipeForDish(d) ? 'sop' : '');
        lines.push(csvRow([
          selPkg, sec.name, d, type,
          sec.sop_category || '',
          store ? (store.ops_item_name || '') : '',
          store ? (store.qty_per_cover || '') : '',
          hi
        ]));
      });
    });
    downloadCSV(selPkg.replace(/[^\w]+/g, '_') + '.csv', lines.join('\n'));
  }

  async function openCsvImport() {
    setCsvOpen(true); setCsvRows([]); setCsvFile(''); setCsvErrors([]);
    setCsvLoading(true);
    try {
      var items = await getCateringStoreItemsCached();
      setCsvOpsItems(items || []);
    } catch (e) {
      console.warn('Ops items fetch failed — inventory rows will import as unmatched:', e);
      setCsvOpsItems([]);
    } finally {
      setCsvLoading(false);
    }
    // Needed for resolveCsvCatalogueSectionId (dishes_master.section_id
    // resolution) — a no-op if already cached. Never blocks the import flow:
    // on failure a dish just imports with no section_id, same as before this
    // was added.
    try { await loadCatalogueForPicker(); } catch (e) { console.warn('Catalogue sections fetch failed — CSV-imported dishes will import without section_id:', e); }
  }
  function closeCsvImport() { if (!csvSaving) setCsvOpen(false); }

  function resolveCsvRow(row, opsItems) {
    var status = 'ok'; var note = ''; var opsMatch = null;
    if (row.type === 'inventory' && row.ops_item) {
      var target = row.ops_item.toLowerCase().trim();
      opsMatch = opsItems.find(function(it) { return (it.name || '').toLowerCase().trim() === target; });
      if (!opsMatch) {
        var loose = opsItems.filter(function(it) {
          var n = (it.name || '').toLowerCase();
          return n.indexOf(target) !== -1 || target.indexOf(n) !== -1;
        });
        if (loose.length === 1) { opsMatch = loose[0]; status = 'fuzzy'; note = 'Loose match — verify.'; }
        else if (loose.length > 1) { status = 'ambiguous'; note = loose.length + ' possible ops matches.'; }
        else { status = 'unmatched'; note = 'Ops item not found. Imports without inventory mapping.'; }
      }
    } else if (row.type === 'sop' && !findRecipeForDish(row.dish)) {
      status = 'pending'; note = 'No SOP recipe — imports, map later in Dish library.';
    }
    return { ...row, status: status, note: note, opsMatch: opsMatch };
  }

  function handleCsvFile(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    setCsvFile(f.name); setCsvErrors([]);
    var reader = new FileReader();
    reader.onload = function() {
      var rows = parseCSV(reader.result);
      if (rows.length < 2) { setCsvErrors(['CSV empty or has no data rows.']); setCsvRows([]); return; }
      var headers = rows[0].map(function(h) { return (h || '').toString().trim().toLowerCase().replace(/\s+/g, '_'); });
      var missing = ['package', 'section', 'dish'].filter(function(r) { return headers.indexOf(r) === -1; });
      if (missing.length) { setCsvErrors(['Missing required column(s): ' + missing.join(', ')]); setCsvRows([]); return; }
      var idx = {}; headers.forEach(function(h, i) { idx[h] = i; });
      var errs = [];
      var parsed = rows.slice(1).map(function(r, rowIdx) {
        function get(col) { return idx[col] != null ? (r[idx[col]] || '').trim() : ''; }
        var t = get('type').toLowerCase();
        var type = (t === 'inventory' || t === 'inv') ? 'inventory' : (t === 'sop') ? 'sop' : '';
        var qty = get('qty_per_cover');
        var qtyNum = qty ? parseFloat(qty) : null;
        if (qty && (isNaN(qtyNum) || qtyNum <= 0)) errs.push('Row ' + (rowIdx + 2) + ': invalid qty_per_cover "' + qty + '"');
        return {
          rowIdx: rowIdx + 2,
          package: get('package'), section: get('section'), dish: get('dish'),
          type: type, sop_category: get('sop_category'),
          ops_item: get('ops_item'), qty: qtyNum, hindi: get('hindi'),
        };
      }).filter(function(r) { return r.package && r.section && r.dish; });
      setCsvRows(parsed.map(function(r) { return resolveCsvRow(r, csvOpsItems); }));
      setCsvErrors(errs);
    };
    reader.onerror = function() { setCsvErrors(['Could not read file.']); };
    reader.readAsText(f);
  }

  function downloadCsvTemplate() {
    var text = 'package,section,dish,type,sop_category,ops_item,qty_per_cover,hindi\n' +
      'Pearl Veg,Beverages,Fresh Lime Soda,sop,Beverages,,,फ्रेश लाइम सोडा\n' +
      'Pearl Veg,Beverages,Bisleri 500ml,inventory,,Bisleri 500ml,1,\n' +
      'Pearl Veg,Salads,Kachumber Salad,sop,Salads,,,कचूमर सलाद\n';
    downloadCSV('menu_package_template.csv', text);
  }

  function csvPackagesAffected() {
    var m = {}; csvRows.forEach(function(r) { m[r.package] = (m[r.package] || 0) + 1; });
    return Object.keys(m).map(function(p) { return { name: p, rowCount: m[p], existing: !!MENU_PACKAGES[p] }; });
  }

  async function commitCsvImport() {
    if (csvSaving || csvRows.length === 0) return;
    var pkgs = csvPackagesAffected();
    var existing = pkgs.filter(function(p) { return p.existing; }).map(function(p) { return p.name; });
    var lockedNames = pkgs.filter(function(p) { return p.existing && getPackageLock(p.name).locked; }).map(function(p) { return p.name; });
    var warn = 'Import ' + csvRows.length + ' rows into ' + pkgs.length + ' package(s)?';
    if (existing.length > 0) warn += '\n\n⚠ REPLACES existing packages: ' + existing.join(', ') + '. Sections/dishes not in the CSV will be removed from these packages.';
    if (lockedNames.length > 0) warn += '\n\n🔒 Locked, will be SKIPPED: ' + lockedNames.join(', ') + '. Unlock first to include them.';
    warn += '\n\nInventory mappings and Hindi are written for resolved rows. Ops items not found → dish imports without inventory mapping (can map later in Dish library).';
    if (!window.confirm(warn)) return;

    setCsvSaving(true);
    var subStepIssues = {}; // dish name -> true, for rows whose Hindi/store-mapping sub-write failed
    try {
      // 1. Group CSV rows into per-package section structures (preserves
      // order). A package already on file has its EXISTING sections passed
      // in — buildCsvImportSections reuses a matching section's real id/
      // sales_dept/subsections instead of minting fresh ones on every
      // re-import (see csvImportSection.js's header for the bug this fixes).
      var byPkg = buildCsvImportSections(csvRows, function(pkgName) {
        return MENU_PACKAGES[pkgName] ? getSectionsForPackage(pkgName) : [];
      });
      // A locked package's own definition can't be touched by anyone until
      // unlocked — CSV import is a bulk write straight onto menu_packages
      // and used to go around that guard entirely (it's the only mutation
      // path here that spans many packages in one go, not just the
      // currently-open one, so the per-control pkgEditable gates elsewhere
      // in this file never saw it). Drop locked packages from the import
      // set before any write happens; every other package in the same CSV
      // still imports normally.
      var lockedSkippedNames = [];
      Object.keys(byPkg).forEach(function(pkgName) {
        if (getPackageLock(pkgName).locked) { lockedSkippedNames.push(pkgName); delete byPkg[pkgName]; }
      });

      // 2. Ensure every dish exists in dishes_master, via the same shared
      // helper every other "add a new dish" entry point uses — this also
      // resolves and writes a real section_id from the CSV's own section/
      // sop_category text when it matches exactly one catalogue section
      // (never guessed; see csvImportSection.js). catId is intentionally
      // left null: CSV import never created a dish_categories tag or an
      // empty recipe stub before this fix either, deferring that to a
      // later manual "map in Dish library" step, same as a 'sop' row with
      // no SOP recipe already does.
      var firstRowForDish = {};
      csvRows.forEach(function(r) { if (!firstRowForDish[r.dish]) firstRowForDish[r.dish] = r; });
      for (var name in firstRowForDish) {
        var catalogueSectionId = resolveCsvCatalogueSectionId(firstRowForDish[name], catalogueSections);
        var lib = await createCustomDishInLibrary(supabase, name, null, catalogueSectionId);
        if (lib.masterError) subStepIssues[name] = true;
      }

      // 3. Hindi mappings (batch upsert)
      var hindiRows = csvRows.filter(function(r) { return r.hindi; });
      if (hindiRows.length > 0) {
        var seen = {}; var hindiUpsert = [];
        hindiRows.forEach(function(r) { if (!seen[r.dish]) { seen[r.dish] = true; hindiUpsert.push({ dish_name: r.dish, hi: r.hindi }); } });
        var hRes = await supabase.from('dish_hindi_map').upsert(hindiUpsert, { onConflict: 'dish_name' });
        if (hRes.error) { console.warn('dish_hindi_map upsert', hRes.error); hindiUpsert.forEach(function(r) { subStepIssues[r.dish_name] = true; }); }
        else hindiUpsert.forEach(function(r) { upsertDishHindi(r.dish_name, r.hi); });
      }

      // 4. Inventory store mappings (only rows resolved to an Ops item)
      var invRows = csvRows.filter(function(r) { return r.type === 'inventory' && r.opsMatch; });
      if (invRows.length > 0) {
        var seenInv = {}; var storeUpsert = [];
        invRows.forEach(function(r) {
          if (seenInv[r.dish]) return; seenInv[r.dish] = true;
          storeUpsert.push({
            dish_name: r.dish,
            ops_item_id: r.opsMatch.id,
            ops_inventory_id: r.opsMatch.inventory_id || null,  // V64: stable prefix key — survives Ops rebuilds
            ops_item_name: r.opsMatch.name || '',
            ops_item_hindi: r.opsMatch.name_hindi || null,
            ops_item_unit: r.opsMatch.unit || 'Pieces',
            qty_per_cover: r.qty || 1,
            updated_at: new Date().toISOString(),
          });
        });
        var sRes = await supabase.from('dish_store_map').upsert(storeUpsert, { onConflict: 'dish_name' });
        if (sRes.error) { console.warn('dish_store_map upsert', sRes.error); storeUpsert.forEach(function(r) { subStepIssues[r.dish_name] = true; }); }
        else storeUpsert.forEach(function(r) {
          upsertDishStoreMap(r.dish_name, {
            ops_item_id: r.ops_item_id, ops_inventory_id: r.ops_inventory_id,
            ops_item_name: r.ops_item_name, ops_item_hindi: r.ops_item_hindi || '',
            ops_item_unit: r.ops_item_unit, qty_per_cover: r.qty_per_cover,
          });
        });
      }

      // 5. Upsert each package (menu_packages) — dishes[] + sections
      for (var pkgName in byPkg) {
        var pkgSections = byPkg[pkgName];
        var flatDishes = flattenSectionsToDishes(pkgSections);
        if (MENU_PACKAGES[pkgName]) {
          var uRes = await supabase.from('menu_packages')
            .update({ dishes: flatDishes, sections: pkgSections, is_active: true })
            .eq('name', pkgName);
          if (uRes.error) throw uRes.error;
        } else {
          var iRes = await supabase.from('menu_packages')
            .upsert({ name: pkgName, dishes: flatDishes, sections: pkgSections, is_active: true }, { onConflict: 'name' });
          if (iRes.error) throw iRes.error;
        }
        setPackageSections(pkgName, pkgSections, flatDishes);
      }

      clearMenuPackageCaches();
      await refreshMenuPackages();
      var issueCount = Object.keys(subStepIssues).length;
      var doneMsg = 'Import complete: ' + csvRows.length + ' rows into ' + Object.keys(byPkg).length + ' package(s).';
      if (lockedSkippedNames.length > 0) doneMsg += ' Skipped (locked): ' + lockedSkippedNames.join(', ') + '.';
      if (issueCount > 0) doneMsg += ' Note: ' + issueCount + ' row(s) had Hindi name or store-mapping save issues — check console for details.';
      alert(doneMsg);
      setCsvOpen(false);
      if (byPkg[selPkg]) { setEditorSections(getSectionsForPackage(selPkg)); setDirty(false); }
    } catch (e) {
      console.error('CSV import failed:', e);
      alert('Import failed: ' + (e.message || e));
    } finally {
      setCsvSaving(false);
    }
  }

  // ════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════
  var TABS = [
    { v: "events",   icon: "clipboard", l: T2("Build menu") },
  ];
  if (canEditPackages) TABS.push({ v: "packages", icon: "box", l: T2("Packages") });
  TABS.push({ v: "library",  icon: "book",      l: T2("Dish library") });
  if (isAdmin) TABS.push({ v: "pricing", icon: "sliders", l: T2("Pricing") });

  return (
    <div>
      {/* Tabs. Pills on their own rather than a row of emoji over a rule — the
          emoji were the only thing distinguishing them and they read as text.
          On a phone they scroll sideways as one line instead of wrapping to a
          second — four pills wrapped 2+2 read as a broken layout, not a tab bar. */}
      <div style={{ display: "flex", gap: 10, marginBottom: 18,
        flexWrap: isMobile ? "nowrap" : "wrap",
        overflowX: isMobile ? "auto" : undefined,
        WebkitOverflowScrolling: isMobile ? "touch" : undefined,
        paddingBottom: isMobile ? 2 : undefined }}>
        {TABS.map(function(t) {
          var on = mainTab === t.v;
          return <button key={t.v} onClick={function() { setMainTab(t.v); setSelEvId(null); }}
            className={on ? undefined : "kh-calnav"}
            style={{ display: "inline-flex", alignItems: "center", gap: 9, padding: isMobile ? "10px 16px" : "11px 20px",
              borderRadius: 999, flexShrink: 0,
              fontFamily: K.fontBody, fontSize: 13, fontWeight: on ? 700 : 600, cursor: "pointer", whiteSpace: "nowrap",
              background: on ? K.brand : "#FFFFFF", color: on ? "#FFFFFF" : K.textBody,
              border: "1px solid " + (on ? K.brand : K.cardWarmLine),
              boxShadow: on ? K.shadowCard : "none" }}>
            <Icon name={t.icon} size={15} strokeWidth={1.9} />{t.l}
          </button>;
        })}
      </div>


      {/* ════════════════════════════════════════════════════════ */}
      {/* BUILD MENU TAB                                          */}
      {/* ════════════════════════════════════════════════════════ */}
      {mainTab === "events" && !selEv && (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, background: K.cardWarm, border: "1px solid " + K.cardWarmLine, borderRadius: 12, padding: "8px 14px", flex: isMobile ? "1 1 100%" : "0 1 260px", minWidth: 0 }}>
              <Icon name="search" size={15} strokeWidth={1.8} />
              <input type="text" value={evSearch} placeholder={T2("Search guest or venue...")}
                onChange={function(e){ setEvSearch(e.target.value); setEvPage(1); }}
                style={{ border: "none", outline: "none", background: "transparent", flex: 1, minWidth: 0, fontSize: 13, fontFamily: K.fontBody, color: K.hdrTitle }} />
              {evSearch && (
                <button onClick={function(){ setEvSearch(""); setEvPage(1); }} title={T2("Clear")}
                  style={{ border: "none", background: "transparent", color: K.hdrMeta, cursor: "pointer", display: "flex", padding: 0 }}>
                  <Icon name="close" size={14} strokeWidth={2} />
                </button>
              )}
            </span>
            {!evSearch && (
              <span style={{ display: "flex", alignItems: "center", gap: 8, background: K.cardWarm, border: "1px solid " + K.cardWarmLine, borderRadius: 12, padding: "8px 14px" }}>
                <Icon name="calendarDays" size={15} strokeWidth={1.8} />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: K.hdrMeta }}>{T2("From")}</span>
                <input type="date" value={evFromDate}
                  onChange={function(e){ setEvFromDate(e.target.value || TODAY); setEvPage(1); }}
                  style={{ border: "1px solid " + K.cardWarmLine, borderRadius: 8, padding: "5px 8px", fontSize: 13, fontFamily: K.fontBody, color: K.hdrTitle, background: "#fff" }} />
              </span>
            )}
            {!evSearch && evFromDate !== TODAY && (
              <button onClick={function(){ setEvFromDate(TODAY); setEvPage(1); }}
                style={{ padding: "8px 14px", borderRadius: 999, background: "#fff", border: "1px solid " + K.cardWarmLine, color: K.textBody, fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>
                {T2("Reset to today")}
              </button>
            )}
          </div>

          {Object.keys(byDate).length === 0 && (
            <div style={{ textAlign: "center", padding: 40, color: C.muted, fontSize: 13 }}>
              {evSearch ? T2("No functions match your search") : (evFromDate < TODAY ? T2("No functions found from that date") : T2("No upcoming functions"))}
            </div>
          )}
          {Object.entries(byDate).map(function(entry) {
            var date = entry[0]; var evs = entry[1];
            var isToday = date === TODAY;
            var isTmrw = date === TOMORROW;
            // The date moved onto each card as a tile. As a heading above every
            // group it repeated itself down the page and cost a row each time.
            var d = new Date(date + "T00:00");
            var tone = isToday ? { bg: K.brand, fg: "#FFFFFF", spine: K.brand }
                     : isTmrw ? { bg: K.warnBg, fg: K.warn, spine: K.warn }
                     : { bg: "#FFFFFF", fg: K.hdrMeta, spine: "transparent" };
            return (
              <div key={date}>
                {evs.map(function(ev) {
                  var stats = menuStats(ev);
                  var hasMenu = stats.total > 0;
                  var isLms = !!ev.lms_source;
                  var fpSt = fpStatusFor(ev);
                  return (
                    <div key={ev.id} style={{ position: "relative", marginBottom: 12 }}>
                    <button onClick={function() { setSelEvId(ev.id); }}
                      className="kh-evcard kh-cardart-sm"
                      style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "stretch" : "center",
                        gap: isMobile ? 12 : 16, width: "100%", textAlign: "left",
                        position: "relative", backgroundColor: K.cardWarm, border: "1px solid " + K.cardWarmLine,
                        borderRadius: 18, padding: isMobile ? "14px 36px 14px 16px" : "16px 20px", marginBottom: 0, cursor: "pointer",
                        overflow: "hidden", boxShadow: K.shadowCard }}>
                      {/* Urgency as a spine, so today and tomorrow are findable
                          without reading a date on every card. */}
                      <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, background: tone.spine }} />

                      <span style={{ display: "flex", alignItems: "center", gap: 16, minWidth: 0, flex: 1 }}>
                      <span style={{ width: 62, height: 62, borderRadius: 16, flexShrink: 0, background: tone.bg,
                        border: "1px solid " + (isToday ? K.brand : K.cardWarmLine),
                        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                        <span style={{ fontFamily: K.fontBody, fontSize: 22, fontWeight: 700, lineHeight: 1,
                          fontVariantNumeric: "tabular-nums", color: tone.fg }}>{d.getDate()}</span>
                        <span style={{ fontFamily: K.fontBody, fontSize: 10, fontWeight: 700, marginTop: 3,
                          textTransform: "uppercase", letterSpacing: 0.6, color: tone.fg }}>{d.toLocaleString("en", { month: "short" })}</span>
                      </span>

                      <span style={{ minWidth: 0, flex: 1 }}>
                        {/* The top-right overlay (Print Menu + FP buttons,
                            below) paints over this row's right edge since it
                            has no z-index relation to the card's own layout —
                            it used to be one ~60px "FP" pill, now it's ~104px
                            with the added Print Menu icon, which was enough
                            to actually hide the Today/FP-status badges on a
                            narrow phone instead of just trimming blank space.
                            Reserving real padding here, not just on the card
                            itself, keeps this first line clear of it. */}
                        <span style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap", paddingRight: isMobile ? 96 : 112 }}>
                          <span style={{ fontFamily: K.fontBody, fontSize: 16, fontWeight: 700, color: K.hdrTitle }}>{ev.guest || T2("Function")}</span>
                          {isToday && <span style={{ padding: "3px 10px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 10.5,
                            fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase",
                            background: K.brandBg, color: K.brandText, border: "1px solid " + K.brandBorder }}>{T2("Today")}</span>}
                          {isTmrw && <span style={{ padding: "3px 10px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 10.5,
                            fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase",
                            background: K.warnBg, color: K.warn, border: "1px solid " + K.warnBorder }}>{T2("Tomorrow")}</span>}
                          {isLms && <span style={{ padding: "3px 9px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 10.5,
                            fontWeight: 700, background: "#FFFFFF", color: K.hdrMeta, border: "1px solid " + K.cardWarmLine }}>LMS</span>}
                          <span style={{ padding: "3px 10px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 10.5,
                            fontWeight: 700, background: fpSt.bg, color: fpSt.color, border: "1px solid " + fpSt.border, whiteSpace: "nowrap" }}>
                            {T2("FP")}: {fpSt.label}
                          </span>
                          {(function(){
                            // Small in-house Restro bookings (<50 pax at
                            // "Ambria Restro"/"AR") carry a "From Restro
                            // Kitchen" pill — same rule the public FP hub
                            // uses. Venue-set stays in sync with the
                            // public-fp-view edge fn's RESTRO_VENUE_VALUES.
                            var _rv = String(ev.venue || '').trim().toLowerCase();
                            var isSmallRestro = (_rv === 'ambria restro' || _rv === 'ar') && (Number(ev.pax) || 0) < 50;
                            if (!isSmallRestro) return null;
                            return (
                              <span style={{ padding: "3px 10px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 10.5,
                                fontWeight: 700, background: "#FFF4E0", color: "#8A5A00", border: "1px solid #F1C66A", whiteSpace: "nowrap" }}>
                                {T2("From Restro Kitchen")}
                              </span>
                            );
                          })()}
                          {fpByFor(ev) && (
                            <span style={{ fontFamily: K.fontBody, fontSize: 11, color: K.hdrMeta, fontStyle: "italic" }}>
                              {fpByFor(ev)}
                            </span>
                          )}
                        </span>
                        {/* Icons instead of middot separators — four facts run
                            together by dots read as one long string. */}
                        <span style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 7,
                          fontFamily: K.fontBody, fontSize: 12.5, color: K.hdrMeta }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="building" size={13} strokeWidth={1.9} />{ev.venue || "—"}</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="clock" size={13} strokeWidth={1.9} />{ev.time || T2("TBD")}</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="users" size={13} strokeWidth={1.9} />{ev.pax || "?"} {T2("pax")}</span>
                          {ev.menuPackage && <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="plate" size={13} strokeWidth={1.9} />{describeEventMenu(ev)}</span>}
                          {isMobile && !hasMenu && <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: K.warn, fontWeight: 700 }}>
                            <Icon name="alert" size={13} strokeWidth={2} />{T2("No menu yet")}</span>}
                        </span>
                        {/* The per-category chip breakdown is dropped on mobile —
                            a function with a dozen categories turned every card
                            into a scroll of its own; the full breakdown is still
                            one tap away inside the editor. */}
                        {hasMenu && !isMobile && (
                          <span style={{ display: "flex", gap: 7, marginTop: 10, flexWrap: "wrap" }}>
                            {Object.entries(stats.byCat).sort(function(a, b) { return a[0].localeCompare(b[0]); }).map(function(e2) {
                              var catId = e2[0]; var count = e2[1];
                              var cat = RECIPE_DB.cats.find(function(c) { return c.id === catId; });
                              return <span key={catId} style={{ display: "inline-flex", alignItems: "center", gap: 6,
                                fontFamily: K.fontBody, fontSize: 11.5, fontWeight: 600, padding: "5px 11px", borderRadius: 999,
                                background: "#FFFFFF", border: "1px solid " + K.cardWarmLine, color: K.textBody }}>
                                {cat ? cat.icon + " " : ""}{cat ? cat.name : catId}
                                <b style={{ fontVariantNumeric: "tabular-nums", color: K.hdrTitle }}>{count}</b>
                              </span>;
                            })}
                          </span>
                        )}
                      </span>
                      </span>

                      {/* On mobile the "No menu yet" flag moved into the meta
                          line above (it was its own trailing row before,
                          which — once the dish count next to it was removed —
                          left a tall empty strip at the end of every card).
                          The chevron rides along as a bottom-right corner
                          marker instead of a row of its own. */}
                      {isMobile ? (
                        <span style={{ position: "absolute", right: 16, bottom: 14, color: K.textFaint, display: "flex" }}>
                          <Icon name="chevronR" size={17} strokeWidth={2.1} />
                        </span>
                      ) : (
                        <span style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, justifyContent: "flex-end" }}>
                        <span style={{ textAlign: "right" }}>
                          {!hasMenu &&
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "7px 13px", borderRadius: 999,
                                fontFamily: K.fontBody, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap",
                                background: K.warnBg, color: K.warn, border: "1px solid " + K.warnBorder }}>
                                <Icon name="alert" size={13} strokeWidth={2} />{T2("No menu yet")}
                              </span>}
                        </span>
                        <span style={{ flexShrink: 0, color: K.textFaint, display: "flex" }}><Icon name="chevronR" size={17} strokeWidth={2.1} /></span>
                        </span>
                      )}
                    </button>
                    {/* A peek at this event's Function Plan without leaving the
                        list for the full item-builder — top-right, same corner
                        the SOP cards use for their own overlaid actions.
                        Head Chef only gets this once sales has actually sent
                        it to kitchen — "Locked" alone is still sales' own
                        working copy, not dispatched yet. */}
                    {(() => {
                      // fpBlocked gates the Print Menu button too, not just FP —
                      // same reasoning: the dish list can still change before
                      // sales finalizes and sends the FP, so a kitchen-printed
                      // production sheet off an unsent FP could go stale before
                      // it's even used. (Booked Functions/Function Plans Hub
                      // don't role-gate either button at all — that's fine,
                      // their audience there is sales/admin, not Head Chef.)
                      var fpBlocked = isHeadChef && !fpSentToKitchen(ev);
                      return (
                        <span style={{ position: "absolute", top: 12, right: 16, display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <button onClick={function(e) { e.stopPropagation(); if (fpBlocked) return; setFpPrintMode('menu'); setFpViewEvId(ev.id); }}
                            disabled={fpBlocked}
                            title={fpBlocked ? T2("Not sent to kitchen yet") : T2("Print Menu")}
                            aria-label={T2("Print Menu")}
                            style={{ display: "inline-flex", alignItems: "center", gap: 6,
                              padding: "6px 10px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 11.5, fontWeight: 700,
                              background: "#FFFFFF", border: "1px solid " + K.cardWarmLine,
                              color: fpBlocked ? K.textFaint : K.hdrTitle, cursor: fpBlocked ? "not-allowed" : "pointer", opacity: fpBlocked ? 0.6 : 1 }}>
                            🖨
                          </button>
                          <button onClick={function(e) { e.stopPropagation(); if (fpBlocked) return; setFpPrintMode('fp'); setFpViewEvId(ev.id); }}
                            disabled={fpBlocked}
                            title={fpBlocked ? T2("Not sent to kitchen yet") : T2("View Function Plan") + " — " + fpSt.label}
                            style={{ display: "inline-flex", alignItems: "center", gap: 6,
                              padding: "6px 12px", borderRadius: 999, fontFamily: K.fontBody, fontSize: 11.5, fontWeight: 700,
                              background: fpBlocked ? "#FFFFFF" : fpSt.bg, border: "1px solid " + (fpBlocked ? K.cardWarmLine : fpSt.border),
                              color: fpBlocked ? K.textFaint : fpSt.color, cursor: fpBlocked ? "not-allowed" : "pointer", opacity: fpBlocked ? 0.6 : 1 }}>
                            <Icon name="clipboard" size={13} strokeWidth={2} />{T2("FP")}
                          </button>
                        </span>
                      );
                    })()}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {pagedEvs.length < allEvs.length && (
            <div style={{ textAlign: "center", marginTop: 8, marginBottom: 8 }}>
              <button onClick={function() { setEvPage(function(p) { return p + 1; }); }}
                style={{ padding: "10px 22px", borderRadius: 10, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                {T2("Show more")} ({allEvs.length - pagedEvs.length} {T2("more")})
              </button>
            </div>
          )}
        </div>
      )}

      {mainTab === "events" && selEv && (() => {
        var evLocked = !!(fpMap[selEv.id] && fpMap[selEv.id].locked);
        return (
        <div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}>
            <button onClick={function() { setSelEvId(null); }}
              style={{ padding: "8px 16px", borderRadius: 10, background: C.bg, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", minHeight: 36 }}>← {T2("Back")}</button>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: C.text }}>{selEv.guest}</div>
              <div style={{ fontSize: 12, color: C.muted }}>{selEv.venue} · {selEv.date} · {selEv.time || "TBD"} · {selEv.pax || "?"} pax</div>
            </div>
          </div>

          {evLocked && (
            <div style={{ marginBottom: 14, padding: "10px 16px", borderRadius: 10, background: C.greenBg, border: "1px solid " + C.greenBorder, color: C.green, fontSize: 12.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
              🔒 {T2("This event's Function Plan is locked — the menu can't be changed here until it's unlocked.")}
              <button onClick={function() { setFpViewEvId(selEv.id); }} style={{ marginLeft: "auto", background: "transparent", border: "none", color: "inherit", fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontSize: 12.5 }}>
                {T2("View Function Plan")}
              </button>
            </div>
          )}

          <MenuEditor
            selected={selEv.menu && selEv.menu.length > 0 ? selEv.menu : (selEv.menuPackage && MENU_PACKAGES[selEv.menuPackage] ? MENU_PACKAGES[selEv.menuPackage] : [])}
            onChange={function(dishes, delta) { saveMenu(dishes, delta); }}
            pkgName={selEv.menuPackage || ""}
            sectionOverrides={selEv.menu_section_overrides || {}}
            onSectionOverridesChange={function(next) { saveSectionOverrides(next); }}
            outsourcedDishes={selEv.outsourced_dishes || []}
            onOutsourcedChange={function(next) { saveOutsourced(next); }}
            locked={evLocked}
            lang={lang}
            event={selEv}
          />

          {pendingMenuDrop && (
            <div onClick={function() { setPendingMenuDrop(null); }}
              style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
              <div onClick={function(e) { e.stopPropagation(); }}
                style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: C.red, marginBottom: 8 }}>⚠ {T2("This can't be undone")}</div>
                <div style={{ fontSize: 13, color: C.text, marginBottom: 18, lineHeight: 1.5 }}>
                  {T2("This save would drop the menu from")} {pendingMenuDrop.prevCount} {T2("to")} {pendingMenuDrop.nextCount} {T2("dishes")}. {T2("Save anyway?")}
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button onClick={function() { setPendingMenuDrop(null); }}
                    style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                    {T2("Cancel")}
                  </button>
                  <button onClick={function() { commitMenu(pendingMenuDrop.dishes, pendingMenuDrop.delta); setPendingMenuDrop(null); }}
                    style={{ padding: "7px 16px", borderRadius: 8, background: C.red, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                    {T2("Save anyway")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* ════════════════════════════════════════════════════════ */}
      {/* PACKAGES TAB — 5b left rail                              */}
      {/* ════════════════════════════════════════════════════════ */}
      {mainTab === "packages" && canEditPackages && (
        <div style={{ display: "grid", gridTemplateColumns: "220px minmax(0, 1fr)", gap: 14, alignItems: "flex-start" }}>

          {/* TOOLBAR — spans both columns */}
          <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
            <div style={{ fontSize: 11, color: C.faint }}>{T2("Bulk-manage packages via CSV")}</div>
            {isAdmin && (
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={openCsvImport} disabled={saving || csvSaving}
                  style={{ padding: "6px 12px", borderRadius: 6, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 12, fontWeight: 600, cursor: (saving || csvSaving) ? "not-allowed" : "pointer" }}>⬆ {T2("Import CSV")}</button>
                <button onClick={exportCurrentPackage} disabled={!selPkg || saving}
                  title={!selPkg ? T2("Select a package first") : T2("Export current package as CSV")}
                  style={{ padding: "6px 12px", borderRadius: 6, background: C.surface, border: "1px solid " + C.border, color: selPkg ? C.text : C.faint, fontSize: 12, fontWeight: 600, cursor: (!selPkg || saving) ? "not-allowed" : "pointer", opacity: (!selPkg || saving) ? 0.6 : 1 }}>⬇ {T2("Export CSV")}</button>
              </div>
            )}
          </div>

          {/* LEFT RAIL — package list. Bounded height + its own scrollbar, matching the
              right pane, so both columns are independently scrollable and stay visually
              consistent regardless of list length (V74). */}
          <div style={{ background: C.bg, borderRadius: 12, border: "1px solid " + C.border, maxHeight: "calc(100vh - 200px)", display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 10px 8px", flexShrink: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5 }}>{T2("Packages")} ({pkgNames.length})</div>
            </div>
            <div style={{ padding: "0 10px 8px", flexShrink: 0 }}>
              <input type="text" value={pkgSearchQ} onChange={function(e){ setPkgSearchQ(e.target.value); }}
                placeholder={"🔍 " + T2("Search packages…")}
                style={{ width: "100%", fontSize: 12, padding: "6px 9px", border: "1px solid " + C.border, borderRadius: 6, background: C.surface, color: C.text, boxSizing: "border-box" }} />
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: "0 10px 10px", display: "flex", flexDirection: "column", gap: 2 }}>
              {pkgNames.length === 0 && (
                <div style={{ padding: "12px 8px", fontSize: 12, color: C.muted, textAlign: "center" }}>{T2("No packages yet")}</div>
              )}
              {pkgNames.length > 0 && filteredPkgNames.length === 0 && (
                <div style={{ padding: "12px 8px", fontSize: 12, color: C.muted, textAlign: "center" }}>{T2("No packages match")} "{pkgSearchQ.trim()}"</div>
              )}
              {filteredPkgNames.map(function(pkg) {
                var s = pkgSummary(pkg);
                var usage = pkgUsageCount(pkg);
                var isSel = selPkg === pkg;
                return (
                  <button key={pkg} onClick={function() { switchPkg(pkg); }}
                    style={{
                      textAlign: "left",
                      padding: "8px 10px",
                      borderRadius: 6,
                      background: isSel ? C.surface : "transparent",
                      border: "1px solid " + (isSel ? C.border : "transparent"),
                      cursor: "pointer",
                      color: C.text,
                    }}>
                    <div style={{ fontSize: 13, fontWeight: isSel ? 700 : 500, lineHeight: 1.3 }}>{pkg}</div>
                    <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                      {s.sectionCount} {T2("sections")} · {s.dishCount} {T2("dishes")}
                      {usage > 0 && <span style={{ marginLeft: 6, color: C.green }}>· {usage} {T2("upcoming")}</span>}
                    </div>
                  </button>
                );
              })}

              {isAdmin && (
                <button onClick={createPackage} disabled={saving}
                  style={{ marginTop: 8, padding: "8px 10px", borderRadius: 6, border: "1px dashed " + C.border, background: "transparent", textAlign: "center", fontSize: 12, color: C.text, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.5 : 1 }}>
                  + {T2("New package")}
                </button>
              )}
            </div>
          </div>

          {/* RIGHT PANE — bounded height + flex column: header and Save bar are
              non-scrolling chrome, only the sections list (below) scrolls in its own
              box. This is a structural fix, not a CSS-sticky trick (V74). */}
          <div style={{ background: C.surface, borderRadius: 12, border: "1px solid " + C.border, minHeight: 300, maxHeight: "calc(100vh - 200px)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {!selPkg && (
              <div style={{ padding: "60px 20px", textAlign: "center" }}>
                <div style={{ fontSize: 32, marginBottom: 10 }}>📦</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: C.text, marginBottom: 4 }}>{T2("Select a package to view")}</div>
                <div style={{ fontSize: 12, color: C.muted }}>{T2("Full editor arrives in 5c")}</div>
              </div>
            )}

            {selPkg && (function() {
              var totalDishes = editorSections.reduce(function(n, sec) { return n + sec.dishes.length; }, 0);
              var usage = pkgUsageCount(selPkg);
              var catOptions = (RECIPE_DB.cats || []).map(function(c) { return c.name; }).sort();
              var allDishNames = getAllDishes ? getAllDishes({ includeInactive: false }).map(function(d) { return d.dish_name; }) : [];
              return (
                <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
                  {/* Header — non-scrolling chrome. A pinned/sticky version was attempted three
                      times (plain sticky+negative margins, a bounded local scrollbox, plain
                      sticky with no margins) and each still showed dishes from the SAME section
                      splitting across the header — some rows above it, some below — which
                      wasn't explainable by scroll-container ambiguity or margin math. This
                      structural approach (header lives outside the scrolling area entirely,
                      only the sections list below scrolls) sidesteps that bug class instead of
                      fighting CSS sticky again. */}
                  <div style={{ padding: "16px 18px 14px", borderBottom: "1px solid " + C.borderLight, flexShrink: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 17, fontWeight: 700, color: C.text, fontFamily: "var(--font-display)" }}>{selPkg}</div>
                      <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                        {editorSections.length} {T2("sections")} · {totalDishes} {T2("dishes")}{usage > 0 && " · " + T2("used by") + " " + usage + " " + T2("upcoming")}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                      {saving && (
                        <span style={{ fontSize: 10, color: C.muted, padding: "2px 6px", borderRadius: 8, background: C.bg, border: "1px solid " + C.border, fontWeight: 600 }}>⏳ {T2("Saving…")}</span>
                      )}
                      {dirty && !saving && (
                        <span style={{ fontSize: 10, color: C.amber, padding: "2px 6px", borderRadius: 8, background: C.amberBg, border: "1px solid " + C.amberBorder, fontWeight: 600 }}>● {T2("Unsaved changes")}</span>
                      )}
                      {!dirty && !saving && (
                        <span style={{ fontSize: 10, color: C.green, padding: "2px 6px", borderRadius: 8, background: C.greenBg, border: "1px solid " + C.greenBorder, fontWeight: 600 }}>✓ {T2("saved")}</span>
                      )}
                      {pkgLock.locked && (
                        <span title={pkgLock.locked_by ? T2("Locked by") + " " + pkgLock.locked_by : T2("Locked")}
                          style={{ fontSize: 10, color: C.red, padding: "2px 6px", borderRadius: 8, background: C.redBg, border: "1px solid " + C.redBorder, fontWeight: 600 }}>🔒 {T2("Locked")}</span>
                      )}
                      {(function(){
                        // Icon-only buttons, grouped by how often you'd reach for
                        // them (build / package / destructive) with a thin
                        // divider between groups, instead of one long row of
                        // labeled buttons all reading at the same weight — the
                        // mockup the user picked ("Option B", grouped icons).
                        var iconBtn = { width: 28, height: 28, display: "inline-flex", alignItems: "center", justifyContent: "center",
                          borderRadius: 6, border: "1px solid " + C.border, background: C.surface, color: C.text, fontSize: 13, cursor: "pointer" };
                        var dangerBtn = { ...iconBtn, border: "1px solid " + C.redBorder, color: C.red };
                        var disabledStyle = function(base, isDisabled) { return { ...base, cursor: isDisabled ? "not-allowed" : base.cursor, opacity: isDisabled ? 0.5 : 1 }; };

                        var saveDiscardGroup = [];
                        if (dirty && isAdmin) {
                          saveDiscardGroup.push(
                            <button key="save" onClick={function(){ savePackage(); }} disabled={saving}
                              style={{ padding: "4px 10px", borderRadius: 5, background: C.wine, border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1 }}>💾 {T2("Save")}</button>
                          );
                          saveDiscardGroup.push(
                            <button key="discard" onClick={discardChanges} disabled={saving}
                              style={{ padding: "4px 9px", borderRadius: 5, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 11, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.6 : 1 }}>{T2("Discard")}</button>
                          );
                        }

                        var buildGroup = [];
                        if (pkgEditable) {
                          buildGroup.push(
                            <button key="addsec" onClick={addSection} title={T2("Add new section")} style={iconBtn}>➕</button>
                          );
                          buildGroup.push(
                            <button key="fromcat" onClick={function(){ setCatPickerOpen(true); loadCatalogueForPicker(); }}
                              title={T2("Pull a section (and its dishes) in from the master catalogue")} style={iconBtn}>📚</button>
                          );
                        }

                        var packageGroup = [];
                        if (isAdmin) {
                          packageGroup.push(
                            <button key="dup" onClick={duplicatePackage} disabled={saving || dirty}
                              title={dirty ? T2("Save changes first") : T2("Duplicate package — clones into a new, unlocked copy")}
                              style={disabledStyle(iconBtn, saving || dirty)}>⧉</button>
                          );
                        }
                        if (isAdmin && !pkgLock.locked) {
                          packageGroup.push(
                            <button key="lock" onClick={lockSelectedPackage} disabled={saving || dirty || pkgLockSaving}
                              title={dirty ? T2("Save changes first") : T2("Lock this package — freezes it until unlocked with the code")}
                              style={disabledStyle(iconBtn, saving || dirty || pkgLockSaving)}>🔒</button>
                          );
                        }
                        if (isAdmin && pkgLock.locked) {
                          packageGroup.push(
                            <button key="unlock" onClick={openUnlockPrompt} disabled={pkgLockSaving}
                              title={T2("Unlock this package")} style={disabledStyle(iconBtn, pkgLockSaving)}>🔓</button>
                          );
                        }

                        var destructiveGroup = [];
                        if (pkgEditable && editorSections.length > 0) {
                          destructiveGroup.push(
                            <button key="clear" onClick={clearAllSections}
                              title={T2("Remove every section from this package in one go — dishes stay in the Dish Library")}
                              style={dangerBtn}>🧹</button>
                          );
                        }
                        if (pkgEditable) {
                          destructiveGroup.push(
                            <button key="del" onClick={deletePackage} disabled={saving || dirty}
                              title={dirty ? T2("Save changes first") : T2("Delete package")}
                              style={disabledStyle(dangerBtn, saving || dirty)}>🗑</button>
                          );
                        }

                        var groups = [saveDiscardGroup, buildGroup, packageGroup, destructiveGroup].filter(function(g){ return g.length > 0; });
                        return groups.map(function(group, gi){
                          return (
                            <React.Fragment key={'actgrp' + gi}>
                              {gi > 0 && <span style={{ width: 1, alignSelf: "stretch", background: C.border, margin: "0 2px" }} />}
                              <span style={{ display: "flex", gap: 5, alignItems: "center" }}>{group}</span>
                            </React.Fragment>
                          );
                        });
                      })()}
                    </div>
                  </div>

                  <div style={{ marginTop: 10, position: 'relative', maxWidth: 320 }}>
                    <input value={pkgDishQ} onChange={function(e) { setPkgDishQ(e.target.value); }}
                      placeholder={T2('Search dishes in this package…')}
                      style={{ width: '100%', padding: '7px 28px 7px 28px', borderRadius: 6, border: '1px solid ' + C.border, background: C.surface, fontSize: 12.5, color: C.text, boxSizing: 'border-box' }} />
                    <span style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', fontSize: 12, color: C.muted }}>🔍</span>
                    {pkgDishQ && (
                      <button onClick={function() { setPkgDishQ(''); }} title={T2('Clear search')}
                        style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: C.muted, fontSize: 14, cursor: 'pointer', padding: 2, lineHeight: 1 }}>×</button>
                    )}
                  </div>

                  {/* V66: Bulk-move toolbar — no longer needs position:sticky; it now lives
                      inside the non-scrolling header chrome, always visible already. */}
                  {pkgEditable && (function() {
                    var pickedNames = Object.keys(selectedDishes);
                    if (pickedNames.length === 0) return null;
                    return (
                      <div style={{ marginTop: 10, padding: '10px 14px', background: C.blueBg, border: '1.5px solid ' + C.blueBorder, borderRadius: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: C.blue }}>{pickedNames.length} {T2('selected')}</span>
                        <span style={{ fontSize: 12, color: C.muted }}>· {T2('Move to')}:</span>
                        <select value=""
                          onChange={function(e) { var v = e.target.value; if (v) bulkMoveToSection(v); e.target.value = ''; }}
                          style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid ' + C.blueBorder, background: C.surface, fontSize: 12, color: C.text, cursor: 'pointer', fontWeight: 600 }}>
                          <option value="">— {T2('pick section')} —</option>
                          {flatPkgSectionOptions().map(function(o) {
                            return <option key={o.id} value={o.id}>{o.label}</option>;
                          })}
                        </select>
                        <button onClick={bulkRemoveSelected}
                          title={T2('Remove selected dishes from this package')}
                          style={{ padding: '5px 12px', borderRadius: 6, background: C.surface, border: '1px solid ' + C.redBorder, color: C.red, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                          🗑 {T2('Remove')}
                        </button>
                        <button onClick={clearDishSelect}
                          style={{ marginLeft: 'auto', padding: '5px 12px', borderRadius: 6, background: 'transparent', border: '1px solid ' + C.border, color: C.muted, fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                          {T2('Clear')}
                        </button>
                      </div>
                    );
                  })()}
                  </div>

                  {/* Sections — the scrolling region. Bounded by the RIGHT PANE's own
                      maxHeight via flex:1 + overflowY:auto (V74). */}
                  <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {editorSections.length === 0 && (
                      <div style={{ padding: "40px 20px", textAlign: "center", background: C.bg, border: "1.5px dashed " + C.border, borderRadius: 10 }}>
                        <div style={{ fontSize: 12, color: C.muted }}>{T2("No sections. Click + Section to add one.")}</div>
                      </div>
                    )}

                    {(function() {
                      var pkgQ = pkgDishQ.trim().toLowerCase();
                      if (pkgQ && editorSections.every(function(sec) { return sec.dishes.every(function(d) { return d.toLowerCase().indexOf(pkgQ) === -1; }); })) {
                        return (
                          <div style={{ padding: "30px 20px", textAlign: "center", background: C.bg, border: "1.5px dashed " + C.border, borderRadius: 10 }}>
                            <div style={{ fontSize: 12, color: C.muted }}>{T2("No dishes match")} "{pkgDishQ.trim()}"</div>
                          </div>
                        );
                      }
                      return null;
                    })()}

                    <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={handleSectionDragEnd}>
                    <SortableContext items={sectionIds} strategy={verticalListSortingStrategy}>
                    {editorSections.map(function(sec) {
                      var pkgQ = pkgDishQ.trim().toLowerCase();
                      var secMatchCount = pkgQ ? sec.dishes.filter(function(d) { return d.toLowerCase().indexOf(pkgQ) !== -1; }).length : sec.dishes.length;
                      if (pkgQ && secMatchCount === 0) return null; // no match in this section while searching — hide it
                      var isExpanded = pkgQ ? true : !!expandedSecs[sec.id]; // force-open while searching; V74: collapsed by default otherwise
                      // "Select all" scope — only whatever's actually visible under the
                      // current search, same list secMatchCount itself counts.
                      var visibleSecDishes = pkgQ ? sec.dishes.filter(function(d) { return d.toLowerCase().indexOf(pkgQ) !== -1; }) : sec.dishes;
                      var allSecPicked = visibleSecDishes.length > 0 && visibleSecDishes.every(function(d) { return !!selectedDishes[d]; });
                      return (
                        <SortableSection key={sec.id} id={sec.id} disabled={!pkgEditable}>
                        {function(dnd) { return (
                        <div ref={dnd.setNodeRef} style={{ ...dnd.style, border: "1px solid " + C.border, borderRadius: 10, background: C.surface, marginBottom: 10 }}>
                          {/* Section header — always visible; click anywhere on the row (except
                              the controls) to expand/collapse (V74) */}
                          <div onClick={function(e) { if (e.target.closest('[data-noexpand]')) return; toggleSecExpanded(sec.id); }}
                            title={isExpanded ? T2("Collapse section") : T2("Expand section")}
                            style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: C.bg, borderRadius: isExpanded ? "10px 10px 0 0" : 10, borderBottom: isExpanded ? "1px solid " + C.border : "none", flexWrap: "wrap", cursor: "pointer" }}>
                            <span style={{ color: C.muted, fontSize: 11, width: 14, textAlign: "center", flexShrink: 0, userSelect: "none" }}>
                              {isExpanded ? "▾" : "▸"}
                            </span>
                            {pkgEditable && (
                              <span data-noexpand {...dnd.attributes} {...dnd.listeners}
                                title={T2("Drag to reorder")}
                                style={{ cursor: dnd.isDragging ? 'grabbing' : 'grab', color: C.muted, fontSize: 14, padding: '0 4px', userSelect: 'none', touchAction: 'none' }}>⋮⋮</span>
                            )}
                            <input data-noexpand
                              value={sec.name}
                              onChange={function(e) { renameSection(sec.id, e.target.value); }}
                              onClick={function(e) { e.stopPropagation(); }}
                              placeholder={T2("Section name")}
                              disabled={!pkgEditable}
                              style={{ padding: "4px 8px", borderRadius: 5, border: "1px solid " + C.border, background: C.surface, fontSize: 13, fontWeight: 600, color: C.text, minWidth: 140, flex: "0 1 auto" }}
                            />
                            {sec.catalogue_section_id && (
                              <span title={T2("Linked to catalogue section") + (catSecNames[sec.catalogue_section_id] ? ": " + catSecNames[sec.catalogue_section_id] : "")}
                                style={{ fontSize: 11, fontWeight: 600, padding: "2px 6px", borderRadius: 8, background: C.blueBg, color: C.blue, border: "1px solid " + C.blueBorder, cursor: "default" }}>
                                🔗
                              </span>
                            )}
                            <button data-noexpand onClick={function() { setSecSettingsOpen(sec.id); loadCatalogueForPicker(); }}
                              title={T2("Section settings")}
                              style={{ padding: "3px 7px", borderRadius: 8, background: C.bg, border: "1px solid " + C.border, color: C.muted, cursor: "pointer", fontSize: 13, lineHeight: 1 }}>
                              ⚙
                            </button>
                            {pkgEditable && visibleSecDishes.length > 0 && (
                              <button data-noexpand onClick={function() { toggleSelectAllInList(visibleSecDishes); }}
                                title={allSecPicked ? T2("Deselect all dishes in this section") : T2("Select all dishes in this section")}
                                style={{ padding: "3px 7px", borderRadius: 8, background: allSecPicked ? C.blueBg : C.bg, border: "1px solid " + (allSecPicked ? C.blueBorder : C.border), color: allSecPicked ? C.blue : C.muted, cursor: "pointer", fontSize: 11, fontWeight: 600, lineHeight: 1 }}>
                                {allSecPicked ? "☑" : "☐"} {T2("All")}
                              </button>
                            )}
                            <span style={{ fontSize: 11, color: C.muted, marginLeft: "auto" }}>{pkgQ ? (secMatchCount + " / " + sec.dishes.length) : sec.dishes.length} {T2("dishes")}</span>
                            {pkgEditable && (
                              <button data-noexpand onClick={function() { deleteSection(sec.id); }}
                                title={T2("Delete section")}
                                style={{ padding: "2px 8px", background: "transparent", border: "none", color: C.red, cursor: "pointer", fontSize: 16, lineHeight: 1 }}>×</button>
                            )}
                          </div>

                          {/* Dishes — hidden while collapsed */}
                          {isExpanded && (
                          <div>
                            {sec.dishes.length === 0 && (
                              <div style={{ padding: "10px 14px", fontSize: 11, color: C.faint, fontStyle: "italic" }}>{T2("No dishes in this section")}</div>
                            )}
                            <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={function(event) { handleDishDragEnd(sec.id, event); }}>
                            <SortableContext items={sec.dishes} strategy={verticalListSortingStrategy}>
                            {sec.dishes.map(function(d) {
                              if (pkgQ && d.toLowerCase().indexOf(pkgQ) === -1) return null;
                              var type = getDishType(d);
                              var hi = resolveDishHindi(d);
                              var store = type === 'inventory' ? resolveDishStore(d) : null;
                              var sopRecipe = type === 'sop' ? findRecipeForDish(d) : null;
                              var badgeBg = type === 'inventory' ? '#E1F5EE' : type === 'sop' ? '#EAF3DE' : '#FCEBEB';
                              var badgeC  = type === 'inventory' ? '#0F6E56' : type === 'sop' ? '#3B6D11' : '#A32D2D';
                              var badgeLbl = type === 'inventory' ? T2('Inventory') : type === 'sop' ? 'SOP' : T2('Unmapped');
                              var diet = resolveDishDiet(d); // 'veg'|'nonveg'|'egg'|'jain'|null — dishCacheTick forces re-read
                              // 'jain' (set only from the separate Sales Catalogue screen, never
                              // from this veg/non-veg/egg cycle) still needs a real color/label
                              // instead of rendering as an invisible dot.
                              var dietColor = diet === 'veg' ? C.green : diet === 'nonveg' ? C.red : diet === 'egg' ? C.egg : (diet ? C.muted : null);
                              var dietLabel = diet === 'veg' ? T2("Veg") : diet === 'nonveg' ? T2("Non-veg") : diet === 'egg' ? T2("Egg") : (diet || T2("Unclassified"));
                              var dietNext = diet === 'veg' ? T2("non-veg") : diet === 'nonveg' ? T2("egg") : diet ? T2("clear") : T2("veg");
                              var isPicked = !!selectedDishes[d];
                              var isEditingThis = !!editingDish && !editingDish.subId && editingDish.secId === sec.id && editingDish.name === d;
                              return (
                                <SortableDish key={d} id={d} disabled={!pkgEditable}>
                                {function(dnd2) { return (
                                <div ref={dnd2.setNodeRef} style={{ ...dnd2.style, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 14px", borderTop: "1px solid " + C.borderLight, gap: 8, cursor: 'pointer', background: isPicked ? C.blueBg : (dnd2.isDragging ? C.bg : 'transparent') }}
                                  onClick={function(e) { if (e.target.closest('[data-nomap]')) return; setMappingDish(d); }}
                                  title={T2('Click to edit Hindi / SOP / Inventory mapping')}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0, flex: 1 }}>
                                    {pkgEditable && (
                                      <span data-nomap {...dnd2.attributes} {...dnd2.listeners}
                                        title={T2("Drag to reorder")}
                                        style={{ cursor: dnd2.isDragging ? 'grabbing' : 'grab', color: C.faint, fontSize: 12, padding: '0 2px', userSelect: 'none', touchAction: 'none', flexShrink: 0 }}>⋮⋮</span>
                                    )}
                                    {pkgEditable && (
                                      <input data-nomap type="checkbox" checked={isPicked}
                                        onChange={function() { toggleDishSelect(d); }}
                                        onClick={function(e) { e.stopPropagation(); }}
                                        style={{ margin: 0, cursor: 'pointer', flexShrink: 0 }} />
                                    )}
                                    {pkgEditable ? (
                                      <button data-nomap onClick={function() { cycleDishVeg(d, diet); }}
                                        title={dietLabel + ' — click to mark ' + dietNext}
                                        style={{ width: 10, height: 10, borderRadius: "50%", flexShrink: 0, padding: 0, cursor: "pointer",
                                          background: dietColor || "transparent",
                                          border: diet == null ? "1.5px solid " + C.faint : "none" }} />
                                    ) : (
                                      diet != null && (
                                        <span title={dietLabel}
                                          style={{ width: 10, height: 10, borderRadius: "50%", flexShrink: 0, background: dietColor }}></span>
                                      )
                                    )}
                                    {isEditingThis ? (
                                      <input data-nomap autoFocus value={editDishValue}
                                        onChange={function(e) { setEditDishValue(e.target.value); }}
                                        onClick={function(e) { e.stopPropagation(); }}
                                        onBlur={commitEditDish}
                                        onKeyDown={function(e) { if (e.key === 'Enter') { e.currentTarget.blur(); } if (e.key === 'Escape') { cancelEditDish(); } }}
                                        style={{ fontSize: 13, color: C.text, padding: "2px 6px", borderRadius: 4, border: "1px solid " + C.blueBorder, background: C.surface, minWidth: 140 }} />
                                    ) : (
                                      <span style={{ fontSize: 13, color: C.text }}>{d}</span>
                                    )}
                                    {pkgEditable && !isEditingThis && (
                                      <button data-nomap onClick={function(e) { e.stopPropagation(); startEditDish(sec.id, d); }}
                                        title={T2("Rename in this package")}
                                        style={{ padding: "1px 4px", background: "transparent", border: "none", color: C.faint, cursor: "pointer", fontSize: 11, lineHeight: 1, flexShrink: 0 }}>✎</button>
                                    )}
                                    {hi && <span style={{ fontSize: 11, color: C.muted }}>{hi}</span>}
                                    {store && <span style={{ fontSize: 11, color: '#0F6E56' }}>→ {store.qty_per_cover} {store.ops_item_unit}/pax</span>}
                                    {sopRecipe && <span title={T2('Mapped SOP recipe') + (sopRecipe.cat ? ' · ' + sopRecipe.cat.name : '')} style={{ fontSize: 11, color: C.muted, fontStyle: 'italic' }}>→ {sopRecipe.n}</span>}
                                    <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 4, background: badgeBg, color: badgeC }}>{badgeLbl}</span>
                                  </div>
                                  {pkgEditable && (
                                    <button data-nomap onClick={function() { removeDishFromSection(sec.id, d); }}
                                      title={T2("Remove")}
                                      style={{ padding: "2px 8px", background: "transparent", border: "none", color: C.muted, cursor: "pointer", fontSize: 16, lineHeight: 1, flexShrink: 0 }}>×</button>
                                  )}
                                </div>
                                ); }}
                                </SortableDish>
                              );
                            })}
                            </SortableContext>
                            </DndContext>

                            {/* Add dish row */}
                            {pkgEditable && (
                              <div style={{ padding: "8px 12px", borderTop: "1px solid " + C.borderLight, background: C.bg, borderRadius: "0 0 10px 10px" }}>
                                <div style={{ display: "flex", gap: 6 }}>
                                  <input
                                    list={"dishopts_" + sec.id}
                                    value={addDishInput[sec.id] || ''}
                                    onChange={function(e) { setAddDishInput(function(p) { return { ...p, [sec.id]: e.target.value }; }); }}
                                    onKeyDown={function(e) { if (e.key === 'Enter') { addDishToSection(sec.id, addDishInput[sec.id] || ''); } }}
                                    placeholder={T2("+ Add dish (type or pick)…")}
                                    style={{ flex: 1, padding: "5px 8px", borderRadius: 5, border: "1px solid " + C.border, background: C.surface, fontSize: 12, color: C.text, minWidth: 0 }}
                                  />
                                  <datalist id={"dishopts_" + sec.id}>
                                    {allDishNames.map(function(n) { return <option key={n} value={n} />; })}
                                  </datalist>
                                  <button onClick={function() { addDishToSection(sec.id, addDishInput[sec.id] || ''); }}
                                    style={{ padding: "5px 12px", borderRadius: 5, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>{T2("Add")}</button>
                                </div>
                              </div>
                            )}

                            {/* V85 — Subsections (one level deep, e.g. Main Course > Hyderabadi Cuisine) */}
                            {(sec.subsections || []).map(function(sub) {
                              var visibleSubDishes = pkgQ ? sub.dishes.filter(function(d) { return d.toLowerCase().indexOf(pkgQ) !== -1; }) : sub.dishes;
                              var allSubPicked = visibleSubDishes.length > 0 && visibleSubDishes.every(function(d) { return !!selectedDishes[d]; });
                              return (
                                <div key={sub.id} style={{ margin: "0 12px 10px", border: "1px solid " + C.borderLight, borderRadius: 8, background: C.bg, overflow: "hidden" }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", background: C.darkCard }}>
                                    <span style={{ color: C.faint, fontSize: 11 }}>↳</span>
                                    <input
                                      value={sub.name}
                                      onChange={function(e) { renameSubsection(sec.id, sub.id, e.target.value); }}
                                      placeholder={T2("Subsection name")}
                                      disabled={!pkgEditable}
                                      style={{ padding: "3px 7px", borderRadius: 5, border: "1px solid " + C.border, background: C.surface, fontSize: 12, fontWeight: 600, color: C.text, minWidth: 120, flex: "0 1 auto" }}
                                    />
                                    {sub.catalogue_section_id && (
                                      <span title={T2("Linked to catalogue section") + (catSecNames[sub.catalogue_section_id] ? ": " + catSecNames[sub.catalogue_section_id] : "")}
                                        style={{ fontSize: 11, fontWeight: 600, padding: "2px 6px", borderRadius: 8, background: C.blueBg, color: C.blue, border: "1px solid " + C.blueBorder, cursor: "default" }}>
                                        🔗
                                      </span>
                                    )}
                                    <button onClick={function() { setSubSecSettingsOpen({ secId: sec.id, subId: sub.id }); loadCatalogueForPicker(); }}
                                      title={T2("Subsection settings")}
                                      style={{ padding: "2px 6px", borderRadius: 7, background: C.surface, border: "1px solid " + C.border, color: C.muted, cursor: "pointer", fontSize: 12, lineHeight: 1 }}>
                                      ⚙
                                    </button>
                                    {pkgEditable && visibleSubDishes.length > 0 && (
                                      <button onClick={function() { toggleSelectAllInList(visibleSubDishes); }}
                                        title={allSubPicked ? T2("Deselect all dishes in this subsection") : T2("Select all dishes in this subsection")}
                                        style={{ padding: "2px 6px", borderRadius: 7, background: allSubPicked ? C.blueBg : C.surface, border: "1px solid " + (allSubPicked ? C.blueBorder : C.border), color: allSubPicked ? C.blue : C.muted, cursor: "pointer", fontSize: 11, fontWeight: 600, lineHeight: 1 }}>
                                        {allSubPicked ? "☑" : "☐"} {T2("All")}
                                      </button>
                                    )}
                                    <span style={{ fontSize: 11, color: C.muted, marginLeft: "auto" }}>{sub.dishes.length} {T2("dishes")}</span>
                                    {pkgEditable && (
                                      <button onClick={function() { deleteSubsection(sec.id, sub.id); }}
                                        title={T2("Delete subsection")}
                                        style={{ padding: "2px 8px", background: "transparent", border: "none", color: C.red, cursor: "pointer", fontSize: 15, lineHeight: 1 }}>×</button>
                                    )}
                                  </div>
                                  {sub.dishes.length === 0 && (
                                    <div style={{ padding: "8px 12px", fontSize: 11, color: C.faint, fontStyle: "italic" }}>{T2("No dishes in this subsection")}</div>
                                  )}
                                  {sub.dishes.map(function(d) {
                                    if (pkgQ && d.toLowerCase().indexOf(pkgQ) === -1) return null;
                                    var type = getDishType(d);
                                    var hi = resolveDishHindi(d);
                                    var store = type === 'inventory' ? resolveDishStore(d) : null;
                                    var sopRecipe = type === 'sop' ? findRecipeForDish(d) : null;
                                    var badgeBg = type === 'inventory' ? '#E1F5EE' : type === 'sop' ? '#EAF3DE' : '#FCEBEB';
                                    var badgeC  = type === 'inventory' ? '#0F6E56' : type === 'sop' ? '#3B6D11' : '#A32D2D';
                                    var badgeLbl = type === 'inventory' ? T2('Inventory') : type === 'sop' ? 'SOP' : T2('Unmapped');
                                    var diet = resolveDishDiet(d);
                                    var dietColor = diet === 'veg' ? C.green : diet === 'nonveg' ? C.red : diet === 'egg' ? C.egg : (diet ? C.muted : null);
                                    var dietLabel = diet === 'veg' ? T2("Veg") : diet === 'nonveg' ? T2("Non-veg") : diet === 'egg' ? T2("Egg") : (diet || T2("Unclassified"));
                                    var dietNext = diet === 'veg' ? T2("non-veg") : diet === 'nonveg' ? T2("egg") : diet ? T2("clear") : T2("veg");
                                    var isPicked = !!selectedDishes[d];
                                    var isEditingThis = !!editingDish && editingDish.subId === sub.id && editingDish.secId === sec.id && editingDish.name === d;
                                    return (
                                      <div key={d} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 12px", borderTop: "1px solid " + C.borderLight, gap: 8, cursor: 'pointer' }}
                                        onClick={function(e) { if (e.target.closest('[data-nomap]')) return; setMappingDish(d); }}
                                        title={T2('Click to edit Hindi / SOP / Inventory mapping')}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0, flex: 1 }}>
                                          {pkgEditable && (
                                            <input data-nomap type="checkbox" checked={isPicked}
                                              onChange={function() { toggleDishSelect(d); }}
                                              onClick={function(e) { e.stopPropagation(); }}
                                              style={{ margin: 0, cursor: 'pointer', flexShrink: 0 }} />
                                          )}
                                          {pkgEditable ? (
                                            <button data-nomap onClick={function(e) { e.stopPropagation(); cycleDishVeg(d, diet); }}
                                              title={dietLabel + ' — click to mark ' + dietNext}
                                              style={{ width: 10, height: 10, borderRadius: "50%", flexShrink: 0, padding: 0, cursor: "pointer",
                                                background: dietColor || "transparent",
                                                border: diet == null ? "1.5px solid " + C.faint : "none" }} />
                                          ) : (
                                            diet != null && (
                                              <span title={dietLabel}
                                                style={{ width: 10, height: 10, borderRadius: "50%", flexShrink: 0, background: dietColor }}></span>
                                            )
                                          )}
                                          {isEditingThis ? (
                                            <input data-nomap autoFocus value={editDishValue}
                                              onChange={function(e) { setEditDishValue(e.target.value); }}
                                              onClick={function(e) { e.stopPropagation(); }}
                                              onBlur={commitEditDish}
                                              onKeyDown={function(e) { if (e.key === 'Enter') { e.currentTarget.blur(); } if (e.key === 'Escape') { cancelEditDish(); } }}
                                              style={{ fontSize: 12, color: C.text, padding: "2px 6px", borderRadius: 4, border: "1px solid " + C.blueBorder, background: C.surface, minWidth: 120 }} />
                                          ) : (
                                            <span style={{ fontSize: 12, color: C.text }}>{d}</span>
                                          )}
                                          {pkgEditable && !isEditingThis && (
                                            <button data-nomap onClick={function(e) { e.stopPropagation(); startEditDish(sec.id, d, sub.id); }}
                                              title={T2("Rename in this package")}
                                              style={{ padding: "1px 4px", background: "transparent", border: "none", color: C.faint, cursor: "pointer", fontSize: 11, lineHeight: 1, flexShrink: 0 }}>✎</button>
                                          )}
                                          {hi && <span style={{ fontSize: 11, color: C.muted }}>{hi}</span>}
                                          {store && <span style={{ fontSize: 11, color: '#0F6E56' }}>→ {store.qty_per_cover} {store.ops_item_unit}/pax</span>}
                                          {sopRecipe && <span title={T2('Mapped SOP recipe') + (sopRecipe.cat ? ' · ' + sopRecipe.cat.name : '')} style={{ fontSize: 11, color: C.muted, fontStyle: 'italic' }}>→ {sopRecipe.n}</span>}
                                          <span style={{ fontSize: 10, fontWeight: 600, padding: "2px 6px", borderRadius: 4, background: badgeBg, color: badgeC }}>{badgeLbl}</span>
                                        </div>
                                        {pkgEditable && (
                                          <button data-nomap onClick={function(e) { e.stopPropagation(); removeDishFromSubsection(sec.id, sub.id, d); }}
                                            title={T2("Remove")}
                                            style={{ padding: "1px 7px", background: "transparent", border: "none", color: C.muted, cursor: "pointer", fontSize: 14, lineHeight: 1, flexShrink: 0 }}>×</button>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {pkgEditable && (
                                    <div style={{ display: "flex", gap: 6, padding: "6px 10px", borderTop: "1px solid " + C.borderLight }}>
                                      <input
                                        list={"dishopts_" + sec.id}
                                        value={addDishInput[sub.id] || ''}
                                        onChange={function(e) { setAddDishInput(function(p) { return { ...p, [sub.id]: e.target.value }; }); }}
                                        onKeyDown={function(e) { if (e.key === 'Enter') { addDishToSubsection(sec.id, sub.id, addDishInput[sub.id] || ''); } }}
                                        placeholder={T2("+ Add dish…")}
                                        style={{ flex: 1, padding: "4px 7px", borderRadius: 5, border: "1px solid " + C.border, background: C.surface, fontSize: 11, color: C.text, minWidth: 0 }}
                                      />
                                      <button onClick={function() { addDishToSubsection(sec.id, sub.id, addDishInput[sub.id] || ''); }}
                                        style={{ padding: "4px 10px", borderRadius: 5, background: C.green, border: "none", color: "#fff", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{T2("Add")}</button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                            {pkgEditable && (
                              <div style={{ padding: "0 12px 10px" }}>
                                <button onClick={function() { addSubsection(sec.id); }}
                                  style={{ padding: "5px 12px", borderRadius: 6, background: "transparent", border: "1px dashed " + C.border, color: C.muted, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
                                  + {T2("Add subsection")}
                                </button>
                              </div>
                            )}
                          </div>
                          )}
                        </div>
                        ); }}
                        </SortableSection>
                      );
                    })}
                    </SortableContext>
                    </DndContext>
                  </div>
                  </div>

                </div>
              );
            })()}
          </div>

        </div>
      )}

      {/* ════════════════════════════════════════════════════════ */}
      {/* DISH LIBRARY TAB — 5a placeholder (built in step 6)     */}
      {/* ════════════════════════════════════════════════════════ */}
      {mainTab === "library" && (
        <DishLibrary
          lang={lang}
          currentUser={currentUser}
          onJumpToPackage={canEditPackages ? function(pkgName) { if (switchPkg(pkgName)) setMainTab("packages"); } : undefined}
        />
      )}

      {/* ════════════════════════════════════════════════════════ */}
      {/* PRICING TAB — admin-only add-on pricing backend (V90)    */}
      {/* ════════════════════════════════════════════════════════ */}
      {mainTab === "pricing" && isAdmin && (
        <PricingConfigView lang={lang} currentUser={currentUser} />
      )}

      {/* V73: Catalogue section picker modal */}
      {catPickerOpen && (
        <div onClick={function(){ setCatPickerOpen(false); }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={function(e){ e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 640, width: '100%', maxHeight: '80vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: C.text }}>{T2('Pick a catalogue section')}</span>
              <span style={{ flex: 1 }} />
              <button onClick={function(){ setCatPickerOpen(false); }}
                style={{ background: 'transparent', border: 0, cursor: 'pointer', fontSize: 20, color: C.muted, padding: '2px 8px', lineHeight: 1 }}>×</button>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>
              {T2('All dishes in the picked section will be added to this package. You can remove any afterwards.')}
            </div>
            {catPickerLoading && <div style={{ padding: 30, textAlign: 'center', color: C.muted, fontSize: 12 }}>{T2('Loading…')}</div>}
            {!catPickerLoading && catalogueSections.length === 0 && (
              <div style={{ padding: 30, textAlign: 'center', color: C.muted, fontSize: 12 }}>
                {T2('No catalogue sections found. Set them up in Dish Library → Sections first.')}
              </div>
            )}
            {!catPickerLoading && orderedCatalogueOptions().map(function(s){
              var alreadyLinked = editorSections.some(function(ex){ return ex.catalogue_section_id === s.id; });
              var effDept = s.sales_dept || 'kit';
              return (
                <div key={s.id}
                  onClick={function(){ if (!alreadyLinked) addSectionFromCatalogue(s); }}
                  style={{ padding: '10px 12px', marginLeft: s.__isSub ? 24 : 0, marginBottom: 6, borderRadius: 8, border: '1px solid ' + C.border, background: alreadyLinked ? C.bg : C.surface, cursor: alreadyLinked ? 'not-allowed' : 'pointer', opacity: alreadyLinked ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{s.__isSub ? '↳ ' : ''}{s.name}</div>
                    <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                      {s.dishes.length} {T2('dishes')}
                      {effDept !== 'kit' && <> · <span style={{ color: '#7A5B12', fontWeight: 600 }}>→ {effDept.toUpperCase()} tab</span></>}
                      {s.sop_category_hint && <> · SOP: {s.sop_category_hint}</>}
                    </div>
                  </div>
                  {alreadyLinked && <span style={{ fontSize: 10, color: C.muted, fontStyle: 'italic' }}>{T2('already added')}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* V75: Section settings modal — SOP default, sales dept, catalogue link management.
          Moved out of the header row so it doesn't get crowded with selects/buttons. */}
      {secSettingsOpen && (function(){
        var sec = editorSections.find(function(s) { return s.id === secSettingsOpen; });
        if (!sec) return null;
        var catOptions = (RECIPE_DB.cats || []).map(function(c) { return c.name; }).sort();
        return (
          <div onClick={function(){ setSecSettingsOpen(null); }}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
            <div onClick={function(e){ e.stopPropagation(); }}
              style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: '100%', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: C.text }}>⚙ {sec.name || T2('Section settings')}</span>
                <span style={{ flex: 1 }} />
                <button onClick={function(){ setSecSettingsOpen(null); }}
                  style={{ background: 'transparent', border: 0, cursor: 'pointer', fontSize: 20, color: C.muted, padding: '2px 8px', lineHeight: 1 }}>×</button>
              </div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>{T2('SOP / Inventory default')}</div>
                <select value={sec.sop_category || ''}
                  onChange={function(e) { setSectionCategory(sec.id, e.target.value); }}
                  disabled={!pkgEditable}
                  style={{ width: '100%', padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.blueBorder, background: C.blueBg, fontSize: 12, color: C.blue, fontWeight: 600, cursor: pkgEditable ? "pointer" : "default" }}>
                  <option value="">— {T2("pick default")} —</option>
                  {catOptions.map(function(c) { return <option key={c} value={c}>SOP · {c}</option>; })}
                  <option value="__inventory__">{T2("Inventory (Stores)")}</option>
                </select>
              </div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>{T2('Proposal builder tab')}</div>
                <select value={sec.sales_dept || 'kit'}
                  onChange={function(e) { setSectionDept(sec.id, e.target.value); }}
                  disabled={!pkgEditable}
                  style={{ width: '100%', padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.goldBorder, background: C.goldBg, fontSize: 12, color: C.gold, fontWeight: 600, cursor: pkgEditable ? "pointer" : "default" }}>
                  {SALES_DEPTS.map(function(d) { return <option key={d.id} value={d.id}>{d.icon} {d.name}</option>; })}
                </select>
                <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>{T2("Which dept tab this section's dishes show up under when building a proposal from this package.")}</div>
              </div>

              {sec.catalogue_section_id ? (
                <div style={{ padding: "10px 12px", borderRadius: 8, background: C.bg, border: "1px solid " + C.border }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.text, marginBottom: 6 }}>
                    🔗 {T2('Linked to catalogue section')}{catSecNames[sec.catalogue_section_id] ? ': ' + catSecNames[sec.catalogue_section_id] : ''}
                  </div>
                  {pkgEditable && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button onClick={function() { resyncSection(sec); }} disabled={!!resyncing[sec.id]}
                        style={{ flex: 1, padding: "7px 10px", borderRadius: 7, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 12, fontWeight: 600, cursor: resyncing[sec.id] ? "wait" : "pointer" }}>
                        {resyncing[sec.id] ? T2('Syncing…') : '↻ ' + T2('Resync from catalogue')}
                      </button>
                      <button onClick={function() { if (window.confirm(T2("Unlink this section from the catalogue? Dishes stay, but future resyncs stop."))) { unlinkSection(sec.id); setSecSettingsOpen(null); } }}
                        style={{ padding: "7px 10px", borderRadius: 7, background: "transparent", border: "1px solid " + C.border, color: C.red, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                        {T2('Unlink')}
                      </button>
                    </div>
                  )}
                </div>
              ) : pkgEditable && (
                <div style={{ padding: "10px 12px", borderRadius: 8, background: C.bg, border: "1px dashed " + C.border }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.text, marginBottom: 2 }}>{T2('Not linked to a catalogue section')}</div>
                  <div style={{ fontSize: 10, color: C.faint, marginBottom: 8 }}>
                    {T2("Link this section so proposals can browse the full catalogue list here, with this section's own dishes pre-selected. Its current dishes stay as-is.")}
                  </div>
                  <select value=""
                    onChange={function(e) { var v = e.target.value; if (v) linkSectionToCatalogue(sec.id, v); }}
                    disabled={catPickerLoading}
                    style={{ width: '100%', padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface, fontSize: 12, color: C.text, fontWeight: 600, cursor: catPickerLoading ? "wait" : "pointer" }}>
                    <option value="">{catPickerLoading ? T2('Loading…') : '— ' + T2('pick catalogue section') + ' —'}</option>
                    {orderedCatalogueOptions().map(function(s) { return <option key={s.id} value={s.id}>{s.__isSub ? '— ' : ''}{s.name} ({s.dishes.length} {T2('dishes')})</option>; })}
                  </select>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* V94: Subsection settings modal — same sales-dept + catalogue-link
          mapping as a top-level section (above), one level down. No SOP/
          Inventory default here — a subsection doesn't carry its own
          sop_category, it stays a pure dish grouping for that purpose. */}
      {subSecSettingsOpen && (function() {
        var sec = editorSections.find(function(s) { return s.id === subSecSettingsOpen.secId; });
        var sub = sec && (sec.subsections || []).find(function(x) { return x.id === subSecSettingsOpen.subId; });
        if (!sec || !sub) return null;
        var resyncKey = sec.id + ':' + sub.id;
        return (
          <div onClick={function(){ setSubSecSettingsOpen(null); }}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
            <div onClick={function(e){ e.stopPropagation(); }}
              style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 420, width: '100%', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: C.text }}>⚙ {sub.name || T2('Subsection settings')}</span>
                <span style={{ flex: 1 }} />
                <button onClick={function(){ setSubSecSettingsOpen(null); }}
                  style={{ background: 'transparent', border: 0, cursor: 'pointer', fontSize: 20, color: C.muted, padding: '2px 8px', lineHeight: 1 }}>×</button>
              </div>
              <div style={{ fontSize: 11, color: C.faint, marginBottom: 14 }}>{T2('Under')} "{sec.name}"</div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, marginBottom: 4 }}>{T2('Proposal builder tab')}</div>
                <select value={sub.sales_dept || ''}
                  onChange={function(e) { setSubsectionDept(sec.id, sub.id, e.target.value); }}
                  disabled={!pkgEditable}
                  style={{ width: '100%', padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.goldBorder, background: C.goldBg, fontSize: 12, color: C.gold, fontWeight: 600, cursor: pkgEditable ? "pointer" : "default" }}>
                  <option value="">{'— ' + T2('inherit from') + ' "' + sec.name + '" (' + (SALES_DEPT_MAP[sec.sales_dept || 'kit'] || {}).name + ') —'}</option>
                  {SALES_DEPTS.map(function(d) { return <option key={d.id} value={d.id}>{d.icon} {d.name}</option>; })}
                </select>
                <div style={{ fontSize: 10, color: C.faint, marginTop: 4 }}>{T2("Which dept tab this subsection's dishes show up under — leave on inherit to just follow the parent section.")}</div>
              </div>

              {sub.catalogue_section_id ? (
                <div style={{ padding: "10px 12px", borderRadius: 8, background: C.bg, border: "1px solid " + C.border }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.text, marginBottom: 6 }}>
                    🔗 {T2('Linked to catalogue section')}{catSecNames[sub.catalogue_section_id] ? ': ' + catSecNames[sub.catalogue_section_id] : ''}
                  </div>
                  {pkgEditable && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button onClick={function() { resyncSubsection(sec, sub); }} disabled={!!resyncing[resyncKey]}
                        style={{ flex: 1, padding: "7px 10px", borderRadius: 7, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 12, fontWeight: 600, cursor: resyncing[resyncKey] ? "wait" : "pointer" }}>
                        {resyncing[resyncKey] ? T2('Syncing…') : '↻ ' + T2('Resync from catalogue')}
                      </button>
                      <button onClick={function() { if (window.confirm(T2("Unlink this subsection from the catalogue? Dishes stay, but future resyncs stop."))) { unlinkSubsection(sec.id, sub.id); setSubSecSettingsOpen(null); } }}
                        style={{ padding: "7px 10px", borderRadius: 7, background: "transparent", border: "1px solid " + C.border, color: C.red, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                        {T2('Unlink')}
                      </button>
                    </div>
                  )}
                </div>
              ) : pkgEditable && (
                <div style={{ padding: "10px 12px", borderRadius: 8, background: C.bg, border: "1px dashed " + C.border }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: C.text, marginBottom: 2 }}>{T2('Not linked to a catalogue section')}</div>
                  <div style={{ fontSize: 10, color: C.faint, marginBottom: 8 }}>
                    {T2("Link this subsection so proposals can browse the full catalogue list here, with its current dishes pre-selected. Its current dishes stay as-is.")}
                  </div>
                  <select value=""
                    onChange={function(e) { var v = e.target.value; if (v) linkSubsectionToCatalogue(sec.id, sub.id, v); }}
                    disabled={catPickerLoading}
                    style={{ width: '100%', padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface, fontSize: 12, color: C.text, fontWeight: 600, cursor: catPickerLoading ? "wait" : "pointer" }}>
                    <option value="">{catPickerLoading ? T2('Loading…') : '— ' + T2('pick catalogue section') + ' —'}</option>
                    {orderedCatalogueOptions().map(function(s) { return <option key={s.id} value={s.id}>{s.__isSub ? '— ' : ''}{s.name} ({s.dishes.length} {T2('dishes')})</option>; })}
                  </select>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* V66: Shared dish mapping modal — opens on dish row click from Packages tab */}
      <DishMappingModal
        dishName={mappingDish}
        pkgName={selPkg}
        lang={lang}
        currentUser={currentUser}
        onClose={function() { setMappingDish(''); }}
        onChange={function() {
          // Bug fix: this used to call setEditorSections(getSectionsForPackage(selPkg)),
          // which reloads sections from the last SAVED state — silently discarding any
          // unsaved local edits (a just-added section, a rename, a reorder...) the moment
          // you mapped a dish's SOP/Inventory/no-SOP status. The SOP/Inventory/Unmapped
          // badge is computed live from getDishType(d) on every render regardless, so all
          // that's actually needed is a re-render — never touch editorSections here.
          setDishCacheTick(function(v) { return v + 1; });
        }}
        onJumpToPackage={canEditPackages ? function(pkgName) { setMappingDish(''); if (switchPkg(pkgName)) setMainTab("packages"); } : undefined}
        allowDeactivate={false}
      />

      {/* ════════════════════════════════════════════════════════ */}
      {/* CSV IMPORT MODAL                                        */}
      {/* ════════════════════════════════════════════════════════ */}
      {csvOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={closeCsvImport}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 820, width: "100%", maxHeight: "85vh", overflow: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: C.text }}>{T2("Import menu packages from CSV")}</div>
              <button onClick={closeCsvImport} disabled={csvSaving}
                style={{ background: "transparent", border: "none", color: C.muted, fontSize: 20, cursor: csvSaving ? "not-allowed" : "pointer", padding: 4 }}>×</button>
            </div>

            <div style={{ border: "1.5px dashed " + C.border, borderRadius: 10, padding: 20, textAlign: "center", background: C.bg, marginBottom: 12 }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>📄</div>
              <label style={{ display: "inline-block", padding: "8px 16px", borderRadius: 6, background: C.wine, color: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {csvFile ? T2("Choose different file") : T2("Choose CSV file")}
                <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} style={{ display: "none" }} />
              </label>
              {csvFile && <div style={{ fontSize: 12, color: C.muted, marginTop: 8 }}>{csvFile}</div>}
              <div style={{ fontSize: 11, color: C.faint, marginTop: 8 }}>{T2("Required")}: package, section, dish</div>
              <div style={{ fontSize: 11, color: C.faint }}>{T2("Optional")}: type (sop/inventory), sop_category, ops_item, qty_per_cover, hindi</div>
            </div>

            <div style={{ display: "flex", gap: 6, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={downloadCsvTemplate}
                style={{ padding: "5px 10px", borderRadius: 6, background: C.bg, border: "1px solid " + C.border, color: C.text, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>⬇ {T2("Download template")}</button>
              {csvLoading && <span style={{ fontSize: 11, color: C.muted }}>{T2("Loading Ops items…")}</span>}
              {!csvLoading && csvOpsItems.length > 0 && <span style={{ fontSize: 11, color: C.faint }}>{csvOpsItems.length} {T2("Ops items available for matching")}</span>}
            </div>

            {csvErrors.length > 0 && (
              <div style={{ padding: "8px 12px", borderRadius: 6, background: C.redBg, border: "1px solid " + C.redBorder, color: C.red, fontSize: 12, marginBottom: 12 }}>
                {csvErrors.map(function(er, i) { return <div key={i}>⚠ {er}</div>; })}
              </div>
            )}

            {csvRows.length > 0 && (function() {
              var pkgs = csvPackagesAffected();
              var okCount       = csvRows.filter(function(r) { return r.status === 'ok'; }).length;
              var fuzzyCount    = csvRows.filter(function(r) { return r.status === 'fuzzy'; }).length;
              var badCount      = csvRows.filter(function(r) { return r.status === 'unmatched' || r.status === 'ambiguous'; }).length;
              var pendingCount  = csvRows.filter(function(r) { return r.status === 'pending'; }).length;
              return (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                    {T2("Preview")} · {csvRows.length} {T2("rows")} · {pkgs.length} {T2("package(s)")}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10, fontSize: 11 }}>
                    {okCount > 0       && <span style={{ padding: "2px 8px", borderRadius: 10, background: C.greenBg, color: C.green, fontWeight: 600 }}>✓ {okCount} ok</span>}
                    {fuzzyCount > 0    && <span style={{ padding: "2px 8px", borderRadius: 10, background: C.amberBg, color: C.amber, fontWeight: 600 }}>~ {fuzzyCount} fuzzy</span>}
                    {badCount > 0      && <span style={{ padding: "2px 8px", borderRadius: 10, background: C.redBg, color: C.red, fontWeight: 600 }}>⚠ {badCount} unmatched</span>}
                    {pendingCount > 0  && <span style={{ padding: "2px 8px", borderRadius: 10, background: C.bg, color: C.muted, fontWeight: 600 }}>⏳ {pendingCount} SOP pending</span>}
                  </div>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 10 }}>
                    {pkgs.map(function(p) {
                      return <span key={p.name} style={{ fontSize: 10, padding: "2px 6px", borderRadius: 10, background: p.existing ? C.amberBg : C.greenBg, color: p.existing ? C.amber : C.green, fontWeight: 600 }}>
                        {p.name} · {p.rowCount} {T2("rows")} · {p.existing ? T2("REPLACES existing") : T2("new")}
                      </span>;
                    })}
                  </div>
                  <div style={{ border: "1px solid " + C.border, borderRadius: 8, overflow: "hidden", fontSize: 11, maxHeight: 300, overflowY: "auto" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 0.6fr 1fr 0.8fr", padding: "6px 8px", background: C.bg, color: C.muted, fontWeight: 700, position: "sticky", top: 0 }}>
                      <div>{T2("Package")}</div><div>{T2("Section")}</div><div>{T2("Dish")}</div><div>{T2("Type")}</div><div>{T2("Ops match")}</div><div>{T2("Status")}</div>
                    </div>
                    {csvRows.slice(0, 100).map(function(r, i) {
                      var statusColor = r.status === 'ok' ? C.green : r.status === 'fuzzy' ? C.amber : r.status === 'pending' ? C.muted : C.red;
                      return (
                        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 0.6fr 1fr 0.8fr", padding: "6px 8px", borderTop: "1px solid " + C.borderLight, color: C.text }}>
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.package}</div>
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.section}</div>
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.dish}{r.hindi && <span style={{ color: C.faint, marginLeft: 4 }}>· {r.hindi}</span>}</div>
                          <div>{r.type || <span style={{ color: C.faint }}>—</span>}</div>
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: r.opsMatch ? C.green : C.faint }}>
                            {r.opsMatch ? r.opsMatch.name : (r.ops_item || '—')}{r.qty ? ' · ' + r.qty : ''}
                          </div>
                          <div style={{ color: statusColor, fontWeight: 600 }} title={r.note}>{r.status}</div>
                        </div>
                      );
                    })}
                    {csvRows.length > 100 && (
                      <div style={{ padding: "6px 8px", borderTop: "1px solid " + C.borderLight, textAlign: "center", color: C.faint, fontSize: 10 }}>+ {csvRows.length - 100} {T2("more rows (not shown)")}</div>
                    )}
                  </div>
                </div>
              );
            })()}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14, paddingTop: 12, borderTop: "1px solid " + C.border }}>
              <button onClick={closeCsvImport} disabled={csvSaving}
                style={{ padding: "8px 16px", borderRadius: 6, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 12, fontWeight: 600, cursor: csvSaving ? "not-allowed" : "pointer" }}>{T2("Cancel")}</button>
              <button onClick={commitCsvImport} disabled={csvSaving || csvRows.length === 0}
                style={{ padding: "8px 16px", borderRadius: 6, background: C.wine, border: "none", color: "#fff", fontSize: 12, fontWeight: 600, cursor: (csvSaving || csvRows.length === 0) ? "not-allowed" : "pointer", opacity: (csvSaving || csvRows.length === 0) ? 0.5 : 1 }}>
                {csvSaving ? T2("Importing…") : T2("Import ") + csvRows.length + T2(" rows")}
              </button>
            </div>

          </div>
        </div>
      )}

      {fpViewEvId && (() => {
        // allEvs alone (checked first, keeps the common path cheap) is
        // filtered to evFromDate — a notification can point at an event that
        // filter is currently hiding, so fall back to the full list.
        var fpEv = allEvs.find(function(e) { return e.id === fpViewEvId; }) || safeArr(events).find(function(e) { return e.id === fpViewEvId; });
        if (!fpEv) { setFpViewEvId(null); setFpPrintMode('fp'); return null; }
        // Defense in depth against the card button's own gate above — covers
        // a stray openFPEventId deep link too, not just the button click.
        if (isHeadChef && !fpSentToKitchen(fpEv)) { setFpViewEvId(null); setFpPrintMode('fp'); return null; }
        return (
          <div style={{ position: "fixed", inset: 0, zIndex: 2000, background: C.bg, overflow: "auto" }}>
            <EventMenuBuilderView event={fpEv} onClose={function(){ setFpViewEvId(null); setFpPrintMode('fp'); loadFpStatuses(); }}
              lang={lang} currentUser={currentUser}
              autoOpenPrint={fpPrintMode === 'fp'} autoOpenMenuPrint={fpPrintMode === 'menu'}
              kitchenTracking={kitchenTracking} setKitchenTracking={setKitchenTracking} />
          </div>
        );
      })()}

      {/* Someone else saved this package since this tab loaded it — don't let
          autosave silently pick a winner. */}
      {pkgConflict && (
        <div onClick={function() { setPkgConflict(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 440, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.amber, marginBottom: 8 }}>⚠ {T2("This package changed elsewhere")}</div>
            <div style={{ fontSize: 13, color: C.text, marginBottom: 18, lineHeight: 1.5 }}>
              {T2("Someone (or another tab) saved")} "{selPkg}" {T2("since you opened it here. Overwriting now would discard their changes — e.g. a catalogue-section link or resync.")}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={discardForRemotePkg}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Reload their version")}
              </button>
              <button onClick={function() { setPkgConflict(null); savePackage(true); }}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.red, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                {T2("Overwrite anyway")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* "Clear all sections" confirmation — names every section about to go
          (not just a count) and requires an explicit click on its own red
          button, deliberately not window.confirm (one Enter-press away from
          going through on muscle memory). Still local-only: Save hasn't run
          yet, so Discard is the undo if this was a mistake. */}
      {clearSectionsConfirmOpen && (
        <div onClick={function() { setClearSectionsConfirmOpen(false); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 440, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.red, marginBottom: 8 }}>🧹 {T2("Clear all sections")}</div>
            <div style={{ fontSize: 13, color: C.text, marginBottom: 12, lineHeight: 1.5 }}>
              {T2("This removes all")} <strong>{editorSections.length} {T2("sections")}</strong> {T2("from")} "{selPkg}" — <strong>{editorSections.reduce(function(n, sec) { return n + sec.dishes.length; }, 0)} {T2("dishes")}</strong> {T2("in total. Dishes stay in the Dish Library; only this package's own section list is cleared.")}
            </div>
            <div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid " + C.border, borderRadius: 8, marginBottom: 16 }}>
              {editorSections.map(function(sec) {
                return (
                  <div key={sec.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", fontSize: 12, color: C.text, borderBottom: "1px solid " + C.borderLight }}>
                    <span>{sec.name || T2("(unnamed section)")}</span>
                    <span style={{ color: C.muted }}>{sec.dishes.length} {T2("dishes")}</span>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={function() { setClearSectionsConfirmOpen(false); }}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmClearAllSections}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.red, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                {T2("Remove all sections")}
              </button>
            </div>
          </div>
        </div>
      )}

      {pkgUnlockPrompt && (
        <div onClick={function() { if (!pkgLockSaving) setPkgUnlockPrompt(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }}
            style={{ background: C.surface, borderRadius: 12, padding: 20, maxWidth: 360, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 8 }}>🔓 {T2("Unlock")} "{selPkg}"</div>
            {(APP_SETTINGS.package_unlock_code || '').trim() ? (
              <>
                <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 10 }}>{T2("Enter the package unlock code (set in Access Manager).")}</div>
                <input autoFocus type="password" value={pkgUnlockPrompt.attempt}
                  onChange={function(e) { setPkgUnlockPrompt(function(p) { return { ...p, attempt: e.target.value, error: '' }; }); }}
                  onKeyDown={function(e) { if (e.key === 'Enter') confirmUnlockSelectedPackage(); }}
                  placeholder={T2("Code")}
                  style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 13, color: C.text, background: C.bg, boxSizing: "border-box", marginBottom: 6 }} />
                {pkgUnlockPrompt.error && <div style={{ fontSize: 11.5, color: C.red, marginBottom: 8 }}>{pkgUnlockPrompt.error}</div>}
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 14 }}>{T2("No unlock code is set yet — confirm to unlock.")}</div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button onClick={function() { setPkgUnlockPrompt(null); }} disabled={pkgLockSaving}
                style={{ padding: "7px 14px", borderRadius: 8, background: "transparent", border: "1px solid " + C.border, color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                {T2("Cancel")}
              </button>
              <button onClick={confirmUnlockSelectedPackage} disabled={pkgLockSaving}
                style={{ padding: "7px 16px", borderRadius: 8, background: C.green, border: "none", color: "#fff", fontSize: 12, fontWeight: 700, cursor: pkgLockSaving ? "wait" : "pointer", opacity: pkgLockSaving ? 0.6 : 1 }}>
                {pkgLockSaving ? T2("Unlocking…") : T2("Unlock")}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export { MenuPackagesView };