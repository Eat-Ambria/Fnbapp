// Ambria FnB — Dish Library (V63 standalone tab)
// Unified list of every dish across every package.
// - Summary strip (total / SOP / Inventory / Unmapped)
// - Filter chips + search
// - Row selection with bulk actions (auto-Hindi, delete unused)
// - Click row → detail modal (Hindi edit, SOP/Inventory mapping, deactivate)
// Props: lang, currentUser, onJumpToPackage?, refreshKey?
import React, { useState, useMemo, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../data/constants.js';
import { K, TONES, type as KT } from '../utils/theme.js';
import { Icon, KModal, KSheet, ModalWatermark } from './KitchenUI.jsx';
import { useIsMobile } from '../utils/useIsMobile.js';
import { T } from '../data/translations.js';
import DishSectionsEditor from './DishSectionsEditor.jsx';
import {
  getAllDishes, upsertDishMaster, deactivateDish,
  RECIPE_DB,
  resolveDishHindi, upsertDishHindi, DISH_HINDI_MAP,
  resolveDishStore, upsertDishStoreMap, DISH_STORE_MAP,
  DISH_NAME_MAP, packagesContainingDish, findRecipeForDish,
  getSectionsForPackage, setPackageSections, getCatIdForDish,
  onDishDataChange
} from '../data/recipeData.js';
import { MENU_PACKAGES } from '../data/menuPackages.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { getCateringStoreItemsCached, opsSupabase } from '../lib/opsSupabase.js';
import { transliterateName } from '../utils/helpers.js';
import DishMappingModal from './DishMappingModal.jsx';
import { renameOverrideKeys, renameOutsourced, ktKeyFor, classifyKtMove, formatMergeWarnings } from '../lib/dishRenameOps.js';

// One grid template shared by the "All dishes" table's header and every
// row, so a column added to one can never silently drift out of alignment
// with the other: checkbox / dish (veg dot inline) / hindi / status (type +
// maps-to merged) / sections / used-in / kebab.
// minmax(0, …) so a long pill or name can never widen its column in one row
// only (each row is its own grid - that was what knocked a row out of line).
const DISH_TABLE_GRID_COLS = '28px minmax(0,1.75fr) minmax(0,1fr) minmax(0,1.15fr) minmax(0,1.35fr) minmax(0,1.45fr) 36px';

// ═══ V74 duplicate-finder helpers ══════════════════════════════════
// Normalize: lowercase, strip punctuation, collapse whitespace. Keeps
// Devanagari range so Hindi names normalize sensibly too.
function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Token-set key — same words in any order collapse to the same key
function tokenSetKey(s) {
  var n = normalizeName(s);
  if (!n) return '';
  return n.split(' ').filter(Boolean).sort().join(' ');
}

// Bounded Levenshtein (cheap enough for ~500 dishes bucketed by first letter)
function levenshtein(a, b) {
  if (a === b) return 0;
  var m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  var prev = new Array(n + 1);
  var curr = new Array(n + 1);
  for (var j = 0; j <= n; j++) prev[j] = j;
  for (var i = 1; i <= m; i++) {
    curr[0] = i;
    for (var jj = 1; jj <= n; jj++) {
      var cost = a.charCodeAt(i - 1) === b.charCodeAt(jj - 1) ? 0 : 1;
      curr[jj] = Math.min(curr[jj - 1] + 1, prev[jj] + 1, prev[jj - 1] + cost);
    }
    var tmp = prev; prev = curr; curr = tmp;
  }
  return prev[n];
}

// Cluster candidates by four signals, highest confidence first.
// Each dish appears in AT MOST one cluster (first-hit wins).
// Input: enriched array with { dish_name, hindi, packages, type }
function findDuplicateClusters(dishes) {
  var clusters = [];
  var assigned = {}; // dish_name -> true

  // Signal 1 — exact after normalization (highest)
  var byNorm = {};
  dishes.forEach(function(d) {
    var k = normalizeName(d.dish_name);
    if (!k) return;
    (byNorm[k] = byNorm[k] || []).push(d);
  });
  Object.keys(byNorm).forEach(function(k) {
    if (byNorm[k].length < 2) return;
    clusters.push({ reason: 'Same after normalization', confidence: 'high', dishes: byNorm[k].slice() });
    byNorm[k].forEach(function(d) { assigned[d.dish_name] = true; });
  });

  // Signal 2 — same tokens, different order
  var byTok = {};
  dishes.forEach(function(d) {
    if (assigned[d.dish_name]) return;
    var k = tokenSetKey(d.dish_name);
    if (!k) return;
    (byTok[k] = byTok[k] || []).push(d);
  });
  Object.keys(byTok).forEach(function(k) {
    if (byTok[k].length < 2) return;
    clusters.push({ reason: 'Same words, reordered', confidence: 'high', dishes: byTok[k].slice() });
    byTok[k].forEach(function(d) { assigned[d.dish_name] = true; });
  });

  // Signal 3 — same Hindi (non-empty, case-insensitive)
  var byHi = {};
  dishes.forEach(function(d) {
    if (assigned[d.dish_name]) return;
    var h = String(d.hindi || '').trim().toLowerCase();
    if (!h) return;
    (byHi[h] = byHi[h] || []).push(d);
  });
  Object.keys(byHi).forEach(function(h) {
    if (byHi[h].length < 2) return;
    clusters.push({ reason: 'Same Hindi (' + byHi[h][0].hindi + ')', confidence: 'high', dishes: byHi[h].slice() });
    byHi[h].forEach(function(d) { assigned[d.dish_name] = true; });
  });

  // Signal 4 — edit distance ≤ 2, bucketed by first letter (medium)
  var byFirst = {};
  dishes.forEach(function(d) {
    if (assigned[d.dish_name]) return;
    var n = normalizeName(d.dish_name);
    if (!n) return;
    var f = n[0];
    (byFirst[f] = byFirst[f] || []).push({ orig: d, norm: n });
  });
  Object.keys(byFirst).forEach(function(f) {
    var bucket = byFirst[f];
    for (var i = 0; i < bucket.length; i++) {
      if (assigned[bucket[i].orig.dish_name]) continue;
      var group = [bucket[i].orig];
      for (var j = i + 1; j < bucket.length; j++) {
        if (assigned[bucket[j].orig.dish_name]) continue;
        if (Math.abs(bucket[i].norm.length - bucket[j].norm.length) > 2) continue;
        var dist = levenshtein(bucket[i].norm, bucket[j].norm);
        if (dist > 0 && dist <= 2) group.push(bucket[j].orig);
      }
      if (group.length >= 2) {
        clusters.push({ reason: '1–2 letters apart', confidence: 'medium', dishes: group });
        group.forEach(function(d) { assigned[d.dish_name] = true; });
      }
    }
  });

  return clusters;
}

// Default target = highest usage count, tie-broken alphabetically
function pickDefaultTarget(cluster) {
  var sorted = cluster.dishes.slice().sort(function(a, b) {
    var au = (a.packages || []).length;
    var bu = (b.packages || []).length;
    if (au !== bu) return bu - au;
    return a.dish_name.localeCompare(b.dish_name);
  });
  return sorted[0].dish_name;
}

// A merge that never resolved left the modal stuck on "Working…" forever with
// nothing in the console to explain why. Every merge step now logs when it
// starts/finishes and is capped at 15s — a step that's still pending past that
// throws a clear "which step, how long" error instead of hanging the UI.
function withStepTimeout(promise, label, ms) {
  var t = ms || 15000;
  var timer;
  console.log('[merge] ' + label + ' — starting');
  var t0 = Date.now();
  var timeoutP = new Promise(function(_, reject) {
    timer = setTimeout(function() { reject(new Error('Timed out after ' + t + 'ms: ' + label)); }, t);
  });
  return Promise.race([promise, timeoutP]).then(
    function(v) { clearTimeout(timer); console.log('[merge] ' + label + ' — done in ' + (Date.now() - t0) + 'ms'); return v; },
    function(e) { clearTimeout(timer); console.error('[merge] ' + label + ' — FAILED after ' + (Date.now() - t0) + 'ms:', e); throw e; }
  );
}
// ═══════════════════════════════════════════════════════════════════

function DishLibrary(props) {
  var lang           = props.lang || 'en';
  var currentUser    = props.currentUser || null;
  var onJumpToPackage= props.onJumpToPackage || function() {};
  var T2             = function(s) { return T(s, lang); };
  // editOverride comes from MenuPackagesView's "library" sub-tab granular
  // access check (Access Manager's role/staff sub_access) — when it's
  // actually set (true or false), it wins over the plain admin/head_chef
  // role check below, in both directions (it can grant edit to someone
  // who isn't admin/head_chef, or demote an admin/head_chef to view-only).
  // Undefined (the default, and the only value any OTHER caller of this
  // component passes) means "no override" — fall back to the role check.
  var isAdmin        = props.editOverride!==undefined ? props.editOverride : (currentUser && (currentUser.role === 'admin' || currentUser.role === 'head_chef'));
  // Kitchen team (head_chef, generic kitchen staff, and any section_* tablet
  // role) must not see the "Sections" sub-tab of Dish Library — per product
  // owner, catalogue section editing is a Sales/Admin concern.
  var _role          = currentUser && currentUser.role;
  var isKitchenTeam  = _role === 'head_chef' || _role === 'staff' || (typeof _role === 'string' && _role.indexOf('section_') === 0);

  // In-app confirm dialog (KModal) instead of window.confirm(), which does not
  // reliably pause for input in this app's runtime (see MEMORY.md). askConfirm()
  // returns a Promise<boolean>, so each call site stays a one-line guard:
  //   if (!(await askConfirm({ title, message, confirmLabel, confirmIcon, tone }))) return;
  var [confirmState, setConfirmState] = useState(null);
  // In-app 'New dish' name dialog (was window.prompt)
  var [newDishOpen, setNewDishOpen] = useState(false);
  var [newDishName, setNewDishName] = useState('');
  function askConfirm(o) {
    return new Promise(function(resolve) { setConfirmState({ ...o, resolve: resolve }); });
  }
  function answerConfirm(v) {
    var c = confirmState;
    setConfirmState(null);
    if (c) c.resolve(v);
  }

  // ── State ────────────────────────────────────────────────────────
  var [view, setView]         = useState('library'); // 'library' | 'sections'
  var [q, setQ]               = useState('');
  var [filter, setFilter]     = useState('all'); // all | sop | inv | unmapped — a dish's own TYPE bucket, mutually exclusive by construction
  // Independent of `filter` (and ANDed with it, same as dietFilter already is below)
  // so "unused dishes that are unmapped" or "used dishes that are mapped" can both
  // be expressed — unused/used is an orthogonal property of a dish (is it in any
  // package?), not another value of its type bucket.
  var [usageFilter, setUsageFilter] = useState('all'); // all | used | unused
  // Also independent of `filter` — a dish's SOP/recipe TYPE (sop/inv/unmapped)
  // and its menu-SECTION mapping are two different fields (DishMappingModal's
  // section picker is set even for a dish with no recipe at all), so "has no
  // section yet" needs its own ANDed toggle, not another `filter` value.
  var [sectionFilter, setSectionFilter] = useState('all'); // all | nosection
  // Also independent of `filter` and of `sectionFilter` — a dish's SOP
  // CATEGORY tag (dish_categories/catId, shown in the Status column) is a
  // third, separate taxonomy from both its recipe/store type and its
  // catalogue/menu section. "Unmapped" + "No SOP tag" together is how to
  // find dishes with genuinely nothing set up for them yet (no recipe, no
  // store link, no SOP category) — asked for live after the Status column
  // started surfacing the SOP tag instead of the menu section.
  var [sopTagFilter, setSopTagFilter] = useState('all'); // all | notag
  var [dietFilter, setDietFilter] = useState('all'); // all | veg | nonveg | egg | none (dot-colour legend)
  var [showRetired, setShowRetired] = useState(false);
  // Every filter group used to float on its own row (grew to 3 rows as
  // groups were added) — now tucked behind one toggle so the toolbar stays
  // a single line; the panel opens on demand instead of always taking space.
  var [filterPanelOpen, setFilterPanelOpen] = useState(false);
  var [localBump, setLocalBump]     = useState(0);
  var [selected, setSelected]       = useState({}); // { [dishName]: true }
  var [bulkSaving, setBulkSaving]   = useState(false);

  // Detail modal — most state now lives in DishMappingModal (V66)
  var [detailFor, setDetailFor] = useState('');
  // Which row's "⋯" quick-actions menu is open (dish name, or '') — the
  // table's merged-Status redesign (V98) replaces the old always-empty
  // trailing column with this.
  var [rowMenuFor, setRowMenuFor] = useState('');

  // Add new dish
  var [creating, setCreating] = useState(false);

  // Merge / Rename modal state
  var [mergeOpen, setMergeOpen]       = useState(false);
  var [mergeTarget, setMergeTarget]   = useState('');
  var [mergeSaving, setMergeSaving]   = useState(false);

  // V74 duplicate-finder modal state
  // dedupTargets/dedupSkipped/dedupResolved are keyed by a stable cluster
  // identity (clusterKey — the sorted dish names in it), not by array index.
  // findDuplicateClusters() re-runs from scratch every time the modal opens,
  // and a cluster resolved or skipped earlier can land at a different index
  // on the next run (a merge removes entries, shifting everything after it) —
  // index-keyed skip/resolved state would then silently apply to whatever
  // cluster happened to land on that same index instead. A content-based key
  // stays correct regardless of reordering, and (just as importantly) survives
  // the modal being closed and reopened instead of being wiped on every open.
  //
  // Reopening the SAME still-mounted modal isn't the only way this resets,
  // though: MenuPackagesView only mounts <DishLibrary> while its own "library"
  // tab is active (`mainTab === "library" && <DishLibrary .../>`), so simply
  // switching to another tab and back already unmounts/remounts this whole
  // component, and a page reload (including the PWA's own "Update Now",
  // which calls location.reload()) does too — a plain useState does not
  // survive either. dedupSkipped/dedupResolved are persisted to localStorage
  // so a skip decision actually stays skipped across both.
  var DEDUP_LS_KEY = 'ambria_dedup_decisions';
  function loadDedupDecisions() {
    try {
      var raw = JSON.parse(localStorage.getItem(DEDUP_LS_KEY) || '{}');
      return { skipped: raw.skipped || {}, resolved: raw.resolved || {} };
    } catch (e) { return { skipped: {}, resolved: {} }; }
  }
  function saveDedupDecisions(skipped, resolved) {
    try { localStorage.setItem(DEDUP_LS_KEY, JSON.stringify({ skipped: skipped, resolved: resolved })); } catch (e) {}
  }
  var [dedupOpen, setDedupOpen]         = useState(false);
  var [dedupClusters, setDedupClusters] = useState([]);
  var [dedupTargets, setDedupTargets]   = useState({});   // { [clusterKey]: dish_name }
  var [dedupSkipped, setDedupSkipped]   = useState(function(){ return loadDedupDecisions().skipped; });     // { [clusterKey]: true }
  var [dedupResolved, setDedupResolved] = useState(function(){ return loadDedupDecisions().resolved; });    // { [clusterKey]: 'merged' }
  var [dedupSavingIdx, setDedupSavingIdx] = useState(null); // idx currently merging
  function clusterKey(c) { return (c.dishes || []).map(function(d){ return d.dish_name; }).slice().sort().join('|'); }
  useEffect(function(){ saveDedupDecisions(dedupSkipped, dedupResolved); }, [dedupSkipped, dedupResolved]);

  // Live-refresh the library whenever DISH_MASTER / RECIPE_DB / DISH_HINDI_MAP /
  // DISH_NAME_MAP / DISH_CAT_MAP / DISH_STORE_MAP change from anywhere — a
  // DishMappingModal save elsewhere in the app, a Supabase realtime row, or a
  // write that only called upsertDishMaster without bumping localBump itself.
  // recipeData.js fires onDishDataChange AFTER it has already patched its maps
  // in-place, so by the time this bump re-runs the enriched useMemo, getAllDishes
  // returns the fresh snapshot.
  useEffect(function() {
    return onDishDataChange(function() {
      setLocalBump(function(n) { return n + 1; });
    });
  }, []);

  // Section id -> name, for the "Sections" column below — this table only
  // needs the name, not the full catalogue-section row shape DishSectionsEditor
  // loads for itself (a separate subscription on the same table is the
  // established pattern here, same as every other screen-level channel).
  var [sectionNameById, setSectionNameById] = useState({});
  useEffect(function(){
    var cancelled = false;
    function load() {
      fetchAllRows(function(){ return supabase.from('dish_catalogue_sections').select('id, name'); }).then(function(rows){
        if (cancelled) return;
        var m = {};
        (rows || []).forEach(function(s){ m[s.id] = s.name; });
        setSectionNameById(m);
      });
    }
    load();
    if (!supabase) return function(){ cancelled = true; };
    var ch = supabase.channel('dish_library_section_names_' + Date.now())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_catalogue_sections' }, load)
      .subscribe();
    return function(){ cancelled = true; supabase.removeChannel(ch); };
  }, []);

  // ── Data ─────────────────────────────────────────────────────────
  var enriched = useMemo(function() {
    // Sections tab doesn't use any of this — skip the per-dish package/Hindi/store
    // lookups entirely while it's the active view instead of paying for the flat
    // list's data on every keystroke over there too.
    if (view !== 'library') return [];
    var raw = getAllDishes({ includeInactive: showRetired });
    return raw.map(function(d) {
      var name = d.dish_name;
      var packages = packagesContainingDish(name);
      var store = resolveDishStore(name);
      var type = store ? 'inv'
               : (d.hasRecipe ? 'sop'
               : (d.explicitNone ? 'nosop' : 'unmapped'));
      return {
        dish_name: name,
        is_active: d.is_active !== false,
        hindi: resolveDishHindi(name) || '',
        packages: packages,
        isUnused: packages.length === 0,
        type: type,
        store: store,
        mappedTo: d.mappedTo || '',
        catName: d.catName || '',
        catId: d.catId || '',
        diet: d.diet || null,
        sections: (d.section_ids || []).map(function(id){ return sectionNameById[id]; }).filter(Boolean),
      };
    });
  }, [props.refreshKey, showRetired, localBump, view, sectionNameById]);

  var totals = useMemo(function() {
    var t = { total: enriched.length, sop: 0, inv: 0, unmapped: 0, unused: 0, used: 0, nosection: 0, notag: 0 };
    enriched.forEach(function(d) {
      if (d.type === 'sop') t.sop++;
      else if (d.type === 'inv') t.inv++;
      else if (d.type === 'unmapped') t.unmapped++;
      if (d.isUnused) t.unused++; else t.used++;
      if (d.sections.length === 0) t.nosection++;
      if (!d.catName) t.notag++;
    });
    return t;
  }, [enriched]);

  var filtered = useMemo(function() {
    var qL = q.trim().toLowerCase();
    return enriched.filter(function(d) {
      if (filter === 'sop' && d.type !== 'sop') return false;
      if (filter === 'inv' && d.type !== 'inv') return false;
      if (filter === 'unmapped' && d.type !== 'unmapped') return false;
      if (sectionFilter === 'nosection' && d.sections.length > 0) return false;
      if (sopTagFilter === 'notag' && d.catName) return false;
      if (usageFilter === 'unused' && !d.isUnused) return false;
      if (usageFilter === 'used' && d.isUnused) return false;
      if (dietFilter !== 'all') {
        if (dietFilter === 'none') { if (d.diet) return false; }
        else if (d.diet !== dietFilter) return false;
      }
      if (qL) {
        var nameHit = d.dish_name.toLowerCase().indexOf(qL) !== -1;
        var hindiHit = d.hindi && d.hindi.toLowerCase().indexOf(qL) !== -1;
        if (!nameHit && !hindiHit) return false;
      }
      return true;
    }).sort(function(a, b) { return a.dish_name.localeCompare(b.dish_name); });
  }, [enriched, q, filter, sectionFilter, sopTagFilter, usageFilter, dietFilter]);

  var selectedNames = Object.keys(selected).filter(function(k) { return selected[k]; });
  var selectedCount = selectedNames.length;
  var allFilteredSelected = filtered.length > 0 && filtered.every(function(d) { return selected[d.dish_name]; });

  // ── Bulk actions ─────────────────────────────────────────────────
  function toggleSelect(name) {
    setSelected(function(p) {
      var next = { ...p };
      if (next[name]) delete next[name]; else next[name] = true;
      return next;
    });
  }
  function selectAllFiltered() {
    setSelected(function(p) {
      var next = { ...p };
      if (allFilteredSelected) filtered.forEach(function(d) { delete next[d.dish_name]; });
      else filtered.forEach(function(d) { next[d.dish_name] = true; });
      return next;
    });
  }
  function clearSelection() { setSelected({}); }

  async function bulkDeleteUnused() {
    if (!isAdmin) return;
    var toDelete = selectedNames.filter(function(name) {
      var d = enriched.find(function(e) { return e.dish_name === name; });
      return d && d.isUnused && d.is_active;
    });
    var inUseCount = selectedNames.length - toDelete.length;
    if (toDelete.length === 0) { alert(T2('None of the selected dishes are unused (or all are already retired). Only unused dishes can be bulk-retired.')); return; }
    var msg = inUseCount > 0 ? inUseCount + T2(' selected dish(es) are still used in packages and will be skipped.') : T2('Retiring hides them from the library. You can restore them later.');
    if (!(await askConfirm({ title: T2('Retire ') + toDelete.length + T2(' unused dish(es)?'), message: msg, confirmLabel: T2('Retire unused'), confirmIcon: 'trash', tone: 'danger', icon: 'trash' }))) return;
    setBulkSaving(true);
    try {
      var res = await supabase.from('dishes_master').update({ is_active: false }).in('dish_name', toDelete);
      if (res.error) throw res.error;
      toDelete.forEach(function(name) { deactivateDish(name); });
      setSelected({});
      setLocalBump(function(n) { return n + 1; });
    } catch (e) { alert('Bulk retire failed: ' + e.message); }
    finally { setBulkSaving(false); }
  }

  async function bulkAutoHindi() {
    if (!isAdmin) return;
    var candidates = selectedNames.map(function(name) {
      var existing = DISH_HINDI_MAP[name];
      if (existing) return null;
      var hi = transliterateName(name);
      if (!hi || hi === name) return null;
      return { dish_name: name, hi: hi };
    }).filter(Boolean);
    if (candidates.length === 0) { alert(T2('Selected dishes already have Hindi, or transliteration produced no output.')); return; }
    if (!(await askConfirm({ title: T2('Auto-generate Hindi (Sanscript ITRANS) for ') + candidates.length + T2(' dish(es)?'), message: T2('Existing Hindi mappings are preserved.'), confirmLabel: T2('Auto-Hindi'), confirmIcon: 'globe', tone: 'info', icon: 'globe' }))) return;
    setBulkSaving(true);
    try {
      var res = await supabase.from('dish_hindi_map').upsert(candidates, { onConflict: 'dish_name' });
      if (res.error) throw res.error;
      candidates.forEach(function(r) { upsertDishHindi(r.dish_name, r.hi); });
      setSelected({});
      setLocalBump(function(n) { return n + 1; });
      alert(T2('Auto-Hindi complete: ') + candidates.length + T2(' dish(es) updated.'));
    } catch (e) { alert('Auto-Hindi failed: ' + e.message); }
    finally { setBulkSaving(false); }
  }

  // ── Menu-packages cascade helper ─────────────────────────────────
  // renameMap: { sourceName: targetName-or-null }. null = strip source, string = replace.
  // Rewrites menu_packages.dishes[] and menu_packages.sections[].dishes[] and syncs in-memory.
  async function applyRenameToPackages(renameMap) {
    var sources = Object.keys(renameMap);
    if (sources.length === 0) return { affected: 0 };
    // Find affected package names from live MENU_PACKAGES (any package containing any source)
    var affected = [];
    Object.keys(MENU_PACKAGES).forEach(function(pkg) {
      var list = MENU_PACKAGES[pkg] || [];
      for (var i = 0; i < sources.length; i++) {
        if (list.indexOf(sources[i]) !== -1) { affected.push(pkg); return; }
      }
    });
    if (affected.length === 0) return { affected: 0 };
    // Fetch fresh sections JSONB from Supabase for each affected package
    var fetchRes = await withStepTimeout(
      supabase.from('menu_packages').select('name, dishes, sections').in('name', affected),
      'fetch ' + affected.length + ' affected package(s)'
    );
    if (fetchRes.error) throw fetchRes.error;
    var pkgRows = fetchRes.data || [];
    var rewriteList = function(arr) {
      var out = [];
      var seen = {};
      (arr || []).forEach(function(name) {
        var nm = name in renameMap ? renameMap[name] : name;
        if (nm == null) return; // stripped
        if (seen[nm]) return;   // dedupe
        seen[nm] = true;
        out.push(nm);
      });
      return out;
    };
    // Rewrite each affected package — independent rows, so fire all updates together
    // instead of one sequential round trip per package (a dish used across most of the
    // menu could mean 8-10+ packages, each paying its own network latency in turn).
    await withStepTimeout(Promise.all(pkgRows.map(function(row) {
      var newDishes = rewriteList(row.dishes || []);
      // Keep every other field a section (or subsection) carries — sales_dept,
      // catalogue_section_id, subsections itself — this used to rebuild each
      // section as only {id, name, sop_category, dishes}, silently dropping
      // everything else a package had configured (confirmed to have wiped
      // subsections and dept/catalogue links on 3 live packages on 2026-10-30).
      // Subsections get the same dish-name rewrite as the top-level list so a
      // renamed dish living only inside one doesn't get missed.
      var newSections = (row.sections || []).map(function(sec) {
        return {
          ...sec,
          dishes: rewriteList(sec.dishes || []),
          subsections: (sec.subsections || []).map(function(sub) {
            return { ...sub, dishes: rewriteList(sub.dishes || []) };
          }),
        };
      });
      return supabase.from('menu_packages').update({ dishes: newDishes, sections: newSections }).eq('name', row.name)
        .then(function(uRes) {
          if (uRes.error) throw uRes.error;
          // Sync in-memory
          MENU_PACKAGES[row.name] = newDishes;
          try { setPackageSections(row.name, newSections, newDishes); } catch(e) {}
        });
    })), 'rewrite ' + pkgRows.length + ' package(s)');
    // Clear localStorage caches so next hydration is fresh
    try {
      localStorage.removeItem('ambria_menu_packages');
      localStorage.removeItem('ambria_cfg_menu_packages');
    } catch(e) {}
    return { affected: pkgRows.length };
  }

  // ── Bookings cascade helper ───────────────────────────────────────
  // A merge used to only rewrite the shared catalogue (dishes_master,
  // menu_packages) — every ALREADY-BOOKED function's own selected dishes
  // (event_items/proposal_items) kept the old, typo'd name forever, since
  // those rows are a per-event snapshot, not a live read of the catalogue.
  // The Function Plan print view reads event_items directly (not the
  // catalogue), so a merged-away dish name kept showing up there — on a
  // LOCKED FP too, since locking only gates the menu-builder's own write
  // handlers, never this table-level rename, which is a deliberate separate
  // correction path (fixing what a dish IS named, not changing the menu).
  // renameMap: { sourceName: targetName }. Returns { renamed, merged } counts.
  async function applyRenameToBookings(renameMap) {
    var sources = Object.keys(renameMap);
    if (sources.length === 0) return { renamed: 0, merged: 0 };
    var target = renameMap[sources[0]]; // performMergeCore only ever maps every source to the one same target
    var renamed = 0, merged = 0;
    var srcs = sources.filter(function(s){ return s !== target; }); // defensive; every caller already excludes the target
    var warnings = [];
    var overridesMoved = 0, outsourcedMoved = 0, ktMoved = 0;
    // Which events already had the TARGET dish selected before this merge —
    // needed below to decide whether the target's in-house/outsourced status
    // should win over a source's outsourced tag, same precedent as event_items'
    // own hasTarget. Must be taken before the loop below renames any source
    // rows to the target, or this snapshot would already see the merged state.
    var preTargetEvents = {};
    var preTargetRows = await withStepTimeout(
      fetchAllRows(function(){ return supabase.from('event_items').select('event_id').eq('dish_name', target).order('event_id'); }),
      'snapshot events already selecting "' + target + '"'
    );
    (preTargetRows || []).forEach(function(r){ preTargetEvents[r.event_id] = true; });

    // Matched by (fk, dish_name) rather than a surrogate id — proposal_items
    // has no `id` column at all (its primary key is proposal_id+dish_name),
    // which made every rename/merge throw here with "column proposal_items.id
    // does not exist" AFTER applyRenameToPackages had already written (confirmed
    // 2026-10-30: the thrown error aborted the merge, but the packages rewrite
    // a few lines above had already committed — see its own fix note above).
    var tables = [
      { name: 'event_items', fk: 'event_id' },
      { name: 'proposal_items', fk: 'proposal_id' },
    ];
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i].name, fk = tables[i].fk;
      var rowsRes = await withStepTimeout(
        supabase.from(table).select(fk + ', dish_name').in('dish_name', sources),
        'find ' + table + ' rows naming ' + sources.join(', ')
      );
      if (rowsRes.error) throw rowsRes.error;
      var rows = rowsRes.data || [];
      if (rows.length === 0) continue;
      var parentIds = Array.from(new Set(rows.map(function(r) { return r[fk]; })));
      // A parent (event/proposal) that ALREADY has the target dish selected
      // can't also get a renamed row — event_id/proposal_id + dish_name is
      // unique — so that source row is dropped instead of renamed; it was a
      // redundant duplicate selection of the same dish under two names.
      var existingRes = await withStepTimeout(
        supabase.from(table).select(fk).eq('dish_name', target).in(fk, parentIds),
        'check existing "' + target + '" rows in ' + table
      );
      if (existingRes.error) throw existingRes.error;
      var hasTarget = {};
      (existingRes.data || []).forEach(function(r) { hasTarget[r[fk]] = true; });
      // Grouped by source dish_name so each delete/update can be one batched
      // `.in(fk, [...])` call instead of a round trip per row.
      var toDeleteByName = {}, toRenameByName = {};
      rows.forEach(function(r) {
        var bucket = hasTarget[r[fk]] ? toDeleteByName : toRenameByName;
        (bucket[r.dish_name] = bucket[r.dish_name] || []).push(r[fk]);
      });
      var names;
      names = Object.keys(toDeleteByName);
      for (var j = 0; j < names.length; j++) {
        var delR = await withStepTimeout(
          supabase.from(table).delete().eq('dish_name', names[j]).in(fk, toDeleteByName[names[j]]),
          'drop ' + toDeleteByName[names[j]].length + ' duplicate ' + table + ' row(s)'
        );
        if (delR.error) throw delR.error;
        merged += toDeleteByName[names[j]].length;
      }
      names = Object.keys(toRenameByName);
      for (var k = 0; k < names.length; k++) {
        var renR = await withStepTimeout(
          supabase.from(table).update({ dish_name: target }).eq('dish_name', names[k]).in(fk, toRenameByName[names[k]]),
          'rename ' + toRenameByName[names[k]].length + ' ' + table + ' row(s)'
        );
        if (renR.error) throw renR.error;
        renamed += toRenameByName[names[k]].length;
      }
    }

    // events.menu — the Kitchen-only mirror array. Events with event_items
    // already initialized self-heal this from event_items on next app load
    // (see src/lib/eventItems.js), but an event not yet migrated to
    // event_items stores its kitchen list as this plain array directly, so
    // it needs its own rename pass too.
    var sourceSet = {};
    sources.forEach(function(s) { sourceSet[s] = true; });
    var evRows = await fetchAllRows(function() {
      return supabase.from('events').select('id, menu').not('menu', 'is', null);
    });
    var evUpdates = [];
    (evRows || []).forEach(function(ev) {
      // Captured here too (not just from event_items above) since an event
      // not yet migrated to event_items stores its kitchen dish list ONLY
      // as this array — evRows is read before this block rewrites anything.
      if (Array.isArray(ev.menu) && ev.menu.indexOf(target) !== -1) preTargetEvents[ev.id] = true;
      if (!Array.isArray(ev.menu) || ev.menu.length === 0) return;
      if (!ev.menu.some(function(n) { return sourceSet[n]; })) return;
      var seen = {};
      var nextMenu = [];
      ev.menu.forEach(function(n) {
        var nm = sourceSet[n] ? target : n;
        if (seen[nm]) return;
        seen[nm] = true;
        nextMenu.push(nm);
      });
      evUpdates.push({ id: ev.id, menu: nextMenu });
    });
    if (evUpdates.length > 0) {
      var evRes = await withStepTimeout(
        Promise.all(evUpdates.map(function(u) { return supabase.from('events').update({ menu: u.menu }).eq('id', u.id); })),
        'rename in ' + evUpdates.length + ' events.menu array(s)'
      );
      evRes.forEach(function(r) { if (r.error) throw r.error; });
    }

    // ── Step C: kitchen_tracking — runs right after events.menu, BEFORE
    // Steps A/B below. See MEMORY.md for the full reasoning: a chef's tap
    // landing in the short window between "menu now shows the target name"
    // and "progress moved" is safer to happen AFTER this step (it just gets
    // reported as a conflict, nothing lost) than before it (it would
    // silently recreate a source row that nothing else will ever look at
    // again) — so this must run as soon as possible after events.menu
    // actually changes what Kitchen shows, not after Steps A/B's unrelated
    // (and potentially slow, on a large catalogue) events/proposals scans,
    // which only widen that window for no benefit (an adversarial review
    // caught this — Steps A/B don't affect what Kitchen displays at all).
    for (var si = 0; si < srcs.length; si++) {
      var src = srcs[si];
      // Guard against a name that would collide with this table's own
      // special key shapes (a legacy position-based dish_key is just
      // "<evId>|<digits>", with no way to tell it apart from a real dish
      // named entirely in digits; a literal backslash would break the LIKE
      // escaping below). Flag for manual review rather than risk either.
      if (/^\d+$/.test(src) || /^\d+$/.test(target) || src.indexOf('\\') !== -1) {
        warnings.push({ kind: 'kt-skipped-name', name: src });
        continue;
      }
      var perEventRows = (await withStepTimeout(
        fetchAllRows(function(){ return supabase.from('kitchen_tracking').select('ev_id, dish_key, data, key_ts, client_write_ts').like('dish_key', '%|' + src).order('ev_id'); }),
        'find per-event kitchen_tracking rows for "' + src + '"'
      )).filter(function(r){ return r.dish_key === r.ev_id + '|' + src && r.ev_id.indexOf('__combined_') !== 0; });
      var combinedRows = (await withStepTimeout(
        fetchAllRows(function(){ return supabase.from('kitchen_tracking').select('ev_id, dish_key, data, key_ts, client_write_ts').eq('dish_key', 'dish|' + src); }),
        'find combined-bucket kitchen_tracking rows for "' + src + '"'
      )).filter(function(r){ return r.ev_id.indexOf('__combined_') === 0; });
      var srcRows = perEventRows.concat(combinedRows);
      if (srcRows.length === 0) continue;
      // Fetch any rows already at the target key, chunked so the .in() url
      // stays a sane length on a large merge. The .in().in() below filters
      // the cross product of these two lists, which CAN return extra rows
      // beyond the exact (ev_id, dish_key) pairs intended — but every
      // lookup below is keyed by a row's own real (ev_id, dish_key), never
      // by an assumed pairing from this chunk, so an extra row just goes
      // unused rather than ever causing a wrong match (verified by
      // adversarial review — do not "optimize" this into per-pair queries
      // without re-confirming that reasoning still holds).
      var toKeys = srcRows.map(function(r){ return ktKeyFor(r.ev_id, target); });
      var tgtByKey = {};
      for (var ci = 0; ci < toKeys.length; ci += 50) {
        var chunkEvIds = srcRows.slice(ci, ci + 50).map(function(r){ return r.ev_id; });
        var chunkKeys = toKeys.slice(ci, ci + 50);
        var tRes = await withStepTimeout(
          supabase.from('kitchen_tracking').select('ev_id, dish_key, data, key_ts').in('ev_id', chunkEvIds).in('dish_key', chunkKeys),
          'fetch existing target kitchen_tracking rows (chunk ' + (ci / 50 + 1) + ')'
        );
        if (tRes.error) throw tRes.error;
        (tRes.data || []).forEach(function(r){ tgtByKey[r.ev_id + '\u0000' + r.dish_key] = r; });
      }
      for (var ri = 0; ri < srcRows.length; ri++) {
        var srcRow = srcRows[ri];
        var toKey = ktKeyFor(srcRow.ev_id, target);
        var tgtRow = tgtByKey[srcRow.ev_id + '\u0000' + toKey] || null;
        var verdict = classifyKtMove(srcRow, tgtRow);
        if (verdict === 'conflict') {
          warnings.push({ kind: 'kt-conflict', ev_id: srcRow.ev_id, fromKey: srcRow.dish_key, toKey: toKey });
          continue;
        }
        await withStepTimeout((async function(){
          if (verdict === 'move') {
            // Never copy client_id from the source — the tablet that wrote
            // it would treat a copy bearing its own id as its own echo and
            // ignore the realtime INSERT, so it would never see its own
            // dish's progress show up under the new name.
            var ins = await supabase.from('kitchen_tracking').insert({
              ev_id: srcRow.ev_id, dish_key: toKey, data: srcRow.data || {},
              key_ts: srcRow.key_ts || {}, client_id: 'dish-merge', client_write_ts: srcRow.client_write_ts,
            });
            if (ins.error) {
              if (ins.error.code === '23505') { warnings.push({ kind: 'kt-conflict-race', ev_id: srcRow.ev_id, fromKey: srcRow.dish_key, toKey: toKey }); return; }
              throw ins.error;
            }
          }
          // Guarded delete — if a chef's tap changed this exact row between
          // our read and now, client_write_ts won't match and nothing is
          // deleted; both copies are then kept rather than risking the loss
          // of a tap that landed in that window.
          var delQ = supabase.from('kitchen_tracking').delete().eq('ev_id', srcRow.ev_id).eq('dish_key', srcRow.dish_key);
          delQ = srcRow.client_write_ts == null ? delQ.is('client_write_ts', null) : delQ.eq('client_write_ts', srcRow.client_write_ts);
          var del = await delQ.select('ev_id');
          if (del.error) throw del.error;
          if ((del.data || []).length === 0) { warnings.push({ kind: 'kt-source-changed', ev_id: srcRow.ev_id, fromKey: srcRow.dish_key }); return; }
          ktMoved++;
        })(), 'move kitchen_tracking ' + srcRow.ev_id + ' ' + src + '→' + target);
      }
    }

    // ── Step A: events.menu_section_overrides + events.outsourced_dishes ──
    // Neither is touched by anything above — a renamed dish's per-event
    // section tag and outsourced flag were being silently orphaned under the
    // old name forever. Scanned unfiltered (same as the events.menu scan
    // above) since both are JSONB and can't be queried by key/element via
    // .in(). events.menu is deliberately NOT re-selected or re-written here
    // (it's a TOAST-risk column for realtime — see MEMORY.md).
    var evMeta = await withStepTimeout(
      fetchAllRows(function(){ return supabase.from('events').select('id, menu_section_overrides, outsourced_dishes').order('id'); }),
      'scan events for section tags / outsourced flags'
    );
    var evCand = (evMeta || []).filter(function(e){
      var o = e.menu_section_overrides || {};
      var a = Array.isArray(e.outsourced_dishes) ? e.outsourced_dishes : [];
      return srcs.some(function(s){ return Object.prototype.hasOwnProperty.call(o, s) || a.indexOf(s) !== -1; });
    });
    if (evCand.length > 0) {
      var evTagRes = await withStepTimeout(
        Promise.all(evCand.map(async function(cand){
          // Re-read immediately before writing — same read-modify-write
          // discipline as menuItemOps.js's mergeOverridesForWrite, so this
          // doesn't clobber a concurrent edit to either column.
          var fresh = await supabase.from('events').select('id, menu_section_overrides, outsourced_dishes').eq('id', cand.id).single();
          if (fresh.error) throw fresh.error;
          var ov = renameOverrideKeys(fresh.data.menu_section_overrides || {}, srcs, target);
          var os = renameOutsourced(fresh.data.outsourced_dishes, srcs, target, !!preTargetEvents[cand.id]);
          if (ov.warning) warnings.push(Object.assign({ table: 'events', id: cand.id }, ov.warning));
          if (os.warning) warnings.push(Object.assign({ id: cand.id }, os.warning));
          if (!ov.changed && !os.changed) return null;
          var patch = {};
          if (ov.changed) { patch.menu_section_overrides = ov.next; overridesMoved++; }
          if (os.changed) { patch.outsourced_dishes = os.next; outsourcedMoved++; }
          var w = await supabase.from('events').update(patch).eq('id', cand.id);
          if (w.error) throw w.error;
          return null;
        })),
        'rewrite tags/outsourced on ' + evCand.length + ' event(s)',
        30000
      );
      void evTagRes;
    }

    // ── Step B: proposals.menu_section_overrides ── same idea, no outsourced column on proposals.
    var propMeta = await withStepTimeout(
      fetchAllRows(function(){ return supabase.from('proposals').select('id, menu_section_overrides').order('id'); }),
      'scan proposals for section tags'
    );
    var propCand = (propMeta || []).filter(function(p){
      var o = p.menu_section_overrides || {};
      return srcs.some(function(s){ return Object.prototype.hasOwnProperty.call(o, s); });
    });
    if (propCand.length > 0) {
      await withStepTimeout(
        Promise.all(propCand.map(async function(cand){
          var fresh = await supabase.from('proposals').select('id, menu_section_overrides').eq('id', cand.id).single();
          if (fresh.error) throw fresh.error;
          var ov = renameOverrideKeys(fresh.data.menu_section_overrides || {}, srcs, target);
          if (ov.warning) warnings.push(Object.assign({ table: 'proposals', id: cand.id }, ov.warning));
          if (!ov.changed) return null;
          overridesMoved++;
          var w = await supabase.from('proposals').update({ menu_section_overrides: ov.next }).eq('id', cand.id);
          if (w.error) throw w.error;
          return null;
        })),
        'rewrite tags on ' + propCand.length + ' proposal(s)',
        30000
      );
    }

    return { renamed: renamed, merged: merged, overridesMoved: overridesMoved, outsourcedMoved: outsourcedMoved, ktMoved: ktMoved, warnings: warnings };
  }

  // ── Rename / Merge ───────────────────────────────────────────────
  function openMerge() {
    if (selectedCount === 0) return;
    // Default target = first selected (alphabetical)
    var sorted = selectedNames.slice().sort();
    setMergeTarget(sorted[0]);
    setMergeOpen(true);
  }
  function closeMerge() {
    if (mergeSaving) return;
    setMergeOpen(false);
    setMergeTarget('');
  }
  // Core merge — reused by both confirmMerge (bulk-toolbar path) and the V74
  // dedup modal path. Does NOT prompt or alert — callers handle UX.
  // Returns { affected } (# of packages updated).
  async function performMergeCore(sources, target) {
    // 1. Ensure target row exists in dishes_master
    var insRes = await withStepTimeout(
      supabase.from('dishes_master').upsert({ dish_name: target, is_active: true }, { onConflict: 'dish_name', ignoreDuplicates: true }),
      'upsert target "' + target + '" in dishes_master'
    );
    if (insRes.error && insRes.error.code !== '23505') throw insRes.error;
    upsertDishMaster(target, { is_active: true });
    // 2. Delete source rows from side tables — 4 independent tables, fire together
    // instead of paying 4 sequential round trips for one merge.
    if (sources.length > 0) {
      var delResults = await withStepTimeout(
        Promise.all([
          supabase.from('dish_categories').delete().in('dish_name', sources),
          supabase.from('dish_hindi_map').delete().in('dish_name', sources),
          supabase.from('dish_store_map').delete().in('dish_name', sources),
          supabase.from('dish_name_map').delete().in('lms_name', sources),
        ]),
        'delete ' + sources.length + ' source dish(es) from side tables'
      );
      delResults.forEach(function(r) { if (r.error) throw r.error; });
      sources.forEach(function(s) {
        upsertDishHindi(s, '');
        upsertDishStoreMap(s, null);
        if (DISH_NAME_MAP[s]) delete DISH_NAME_MAP[s];
      });
      // 2b. Carry over every source dish's catalogue section membership(s)
      // to the target name (additive — ignoreDuplicates skips a section the
      // target is already in), then drop the sources' own rows. Without
      // this, a merged-away dish's dish_section_links rows would just sit
      // there pointing at a dish_name that no longer exists in
      // dishes_master, and the target would silently lose whatever
      // sections only the SOURCE had been tagged to.
      var sourceLinks = await withStepTimeout(
        supabase.from('dish_section_links').select('dish_name, section_id, sort_order').in('dish_name', sources),
        'load ' + sources.length + ' source dish(es)\' section memberships'
      );
      if (sourceLinks.error) throw sourceLinks.error;
      if (sourceLinks.data && sourceLinks.data.length > 0) {
        var carryResults = await withStepTimeout(
          Promise.all(sourceLinks.data.map(function(r) {
            return supabase.from('dish_section_links')
              .upsert({ dish_name: target, section_id: r.section_id, sort_order: r.sort_order }, { onConflict: 'dish_name,section_id', ignoreDuplicates: true });
          })),
          'carry over section memberships to "' + target + '"'
        );
        carryResults.forEach(function(r) { if (r.error) throw r.error; });
      }
      var delLinks = await withStepTimeout(
        supabase.from('dish_section_links').delete().in('dish_name', sources),
        'delete source dish(es)\' own section memberships'
      );
      if (delLinks.error) throw delLinks.error;
    }
    // 3. Rewrite menu_packages
    var renameMap = {};
    sources.forEach(function(s) { renameMap[s] = target; });
    var applyRes = await applyRenameToPackages(renameMap);
    var affected = applyRes.affected;
    // 3b. Rewrite already-booked functions/proposals that selected a source
    // name — otherwise the catalogue is fixed but every existing booking
    // (and its FP) keeps showing the typo forever.
    var bookingsRes = await applyRenameToBookings(renameMap);
    // 4. Delete source rows from dishes_master (last, so packages already rewritten)
    if (sources.length > 0) {
      var delMst = await withStepTimeout(
        supabase.from('dishes_master').delete().in('dish_name', sources),
        'delete ' + sources.length + ' source dish(es) from dishes_master'
      );
      if (delMst.error) throw delMst.error;
      sources.forEach(function(s) { deactivateDish(s); });
    }
    if (bookingsRes.warnings && bookingsRes.warnings.length > 0) {
      bookingsRes.warnings.forEach(function(w){ console.warn('[merge] REVIEW ' + w.kind, w); });
    }
    return {
      affected: affected, bookingsRenamed: bookingsRes.renamed, bookingsMerged: bookingsRes.merged,
      overridesMoved: bookingsRes.overridesMoved || 0, outsourcedMoved: bookingsRes.outsourcedMoved || 0,
      ktMoved: bookingsRes.ktMoved || 0, bookingsWarnings: bookingsRes.warnings || [],
    };
  }

  async function confirmMerge() {
    if (!isAdmin) return;
    var target = (mergeTarget || '').trim();
    if (!target) { alert(T2('Enter a target dish name.')); return; }
    var sources = selectedNames.filter(function(n) { return n !== target; });
    if (sources.length === 0 && selectedCount === 1 && selectedNames[0] === target) {
      alert(T2('Target is the same as the selected dish. Nothing to rename.'));
      return;
    }
    var isRename = selectedCount === 1 && sources.length === 1;
    var verb = isRename ? T2('Rename "') + sources[0] + T2('" to "') + target + T2('"?')
                        : T2('Merge ') + sources.length + T2(' dish(es) into "') + target + T2('"?');
    var warn = T2('This will:') +
      '\n• ' + T2('Replace the merged name(s) in every menu package that references them') +
      '\n• ' + T2('Rename the merged name(s) on every already-booked function/proposal that selected them (even locked ones) — this is what the Function Plan actually prints') +
      '\n• ' + T2('Also move each one\'s section tag, outsourced flag, and kitchen tracking progress on every event/proposal — a genuinely conflicting case (both names had their own) is left alone and reported, never guessed') +
      '\n• ' + T2('Delete the merged dish(es) from the library and drop their Hindi / SOP / Inventory mappings') +
      '\n• ' + T2('Keep the target\'s own mappings unchanged');
    if (!(await askConfirm({ title: verb, message: warn, confirmLabel: isRename ? T2('Rename') : T2('Merge'), confirmIcon: 'layers', tone: 'warn', icon: 'alert' }))) return;
    setMergeSaving(true);
    try {
      var result = await performMergeCore(sources, target);
      setSelected({});
      setMergeOpen(false);
      setMergeTarget('');
      setLocalBump(function(n) { return n + 1; });
      var bookingsNote = (result.bookingsRenamed || result.bookingsMerged)
        ? ' ' + result.bookingsRenamed + T2(' booked item(s) renamed') + (result.bookingsMerged ? ', ' + result.bookingsMerged + T2(' duplicate(s) dropped') : '') + '.'
        : '';
      var ktNote = result.ktMoved ? ' ' + result.ktMoved + T2(' kitchen tracking row(s) moved.') : '';
      var warnNote = (result.bookingsWarnings && result.bookingsWarnings.length > 0)
        ? '\n\n' + T2('⚠ Needs manual review:') + '\n' + formatMergeWarnings(result.bookingsWarnings)
        : '';
      alert((isRename ? T2('Renamed. ') + result.affected + T2(' package(s) updated.')
                     : T2('Merged ') + sources.length + T2(' dish(es) into "') + target + T2('". ') + result.affected + T2(' package(s) updated.')) + bookingsNote + ktNote + warnNote);
    } catch (e) {
      alert('Merge failed: ' + (e.message || e));
    } finally {
      setMergeSaving(false);
    }
  }

  // ── V74 Duplicate finder handlers ──────────────────────────────
  function openDedup() {
    if (!isAdmin) return;
    var clusters = findDuplicateClusters(enriched);
    setDedupTargets(function(prev) {
      var next = { ...prev };
      clusters.forEach(function(c) { var k = clusterKey(c); if (next[k] === undefined) next[k] = pickDefaultTarget(c); });
      return next;
    });
    setDedupClusters(clusters);
    // Skipped/resolved decisions are deliberately NOT reset here — they're
    // keyed by cluster content and should keep holding across reopens of
    // this same modal. Skipping a group is a final "these are not
    // duplicates" call, not a snooze — there's no way back to it.
    setDedupOpen(true);
  }
  function closeDedup() {
    if (dedupSavingIdx != null) return;
    setDedupOpen(false);
  }
  function pickDedupTarget(key, name) {
    setDedupTargets(function(prev) { var next = { ...prev }; next[key] = name; return next; });
  }
  function skipDedupCluster(key) {
    setDedupSkipped(function(prev) { var next = { ...prev }; next[key] = true; return next; });
  }
  async function mergeDedupCluster(idx) {
    if (!isAdmin) return;
    var cluster = dedupClusters[idx];
    if (!cluster) return;
    var key = clusterKey(cluster);
    var target = (dedupTargets[key] || '').trim();
    if (!target) { alert(T2('Pick a target for this group.')); return; }
    var sources = cluster.dishes.map(function(d) { return d.dish_name; }).filter(function(n) { return n !== target; });
    if (sources.length === 0) { alert(T2('Nothing to merge — target is the only dish.')); return; }
    setDedupSavingIdx(idx);
    try {
      var result = await performMergeCore(sources, target);
      setDedupResolved(function(prev) { var next = { ...prev }; next[key] = 'merged'; return next; });
      setLocalBump(function(n) { return n + 1; });
      if (result.bookingsWarnings && result.bookingsWarnings.length > 0) {
        alert(T2('Merged, but needs manual review:') + '\n' + formatMergeWarnings(result.bookingsWarnings));
      }
    } catch (e) {
      alert('Merge failed: ' + (e.message || e));
    } finally {
      setDedupSavingIdx(null);
    }
  }

  // ── Add new dish ─────────────────────────────────────────────────
  function handleCreate() {
    if (!isAdmin) return;
    setNewDishName('');
    setNewDishOpen(true);
  }
  function submitNewDish() {
    var name = (newDishName || '').trim();
    if (!name || creating) return;
    setNewDishOpen(false);
    createDish(name);
  }
  async function createDish(name) {
    if (!isAdmin) return;
    setCreating(true);
    try {
      var res = await supabase.from('dishes_master').insert({ dish_name: name }).select();
      if (res.error && res.error.code !== '23505') { alert('Save failed: ' + res.error.message); return; }
      if (res.error && res.error.code === '23505') {
        // A dish with this exact name already exists — almost always a
        // retired one someone is trying to bring back by "adding" it again
        // (the restore button not being obvious enough). Used to just patch
        // the LOCAL is_active cache here and call it done, while the real
        // row sitting in Supabase stayed retired — looked restored until
        // the next reload (a new deploy, a different device, even just
        // reopening the tab) re-fetched the true row and reverted it right
        // back to retired, with no error ever shown. Reported as "I added
        // it again but it keeps getting retired after every code change."
        var restoreRes = await supabase.from('dishes_master').update({ is_active: true }).eq('dish_name', name).select();
        if (restoreRes.error) throw restoreRes.error;
        if (!restoreRes.data || restoreRes.data.length === 0) {
          alert(T2('No existing dish named exactly "') + name + T2('" was found to restore — check spelling/capitalization.'));
          return;
        }
      }
      upsertDishMaster(name, { is_active: true });
      setLocalBump(function(n) { return n + 1; });
      setDetailFor(name);
    } catch (e) { alert('Save failed: ' + e.message); }
    finally { setCreating(false); }
  }

  async function handleRestore(name) {
    if (!isAdmin) return;
    try {
      // .select() so a name mismatch (retired under a slightly different
      // spelling/capitalization) fails loudly instead of silently updating
      // zero rows while the optimistic local-cache write below still makes
      // it LOOK restored until the next reload reverts it.
      var res = await supabase.from('dishes_master').update({ is_active: true }).eq('dish_name', name).select();
      if (res.error) throw res.error;
      if (!res.data || res.data.length === 0) {
        alert(T2('No dish named exactly "') + name + T2('" was found — check spelling/capitalization.'));
        return;
      }
      upsertDishMaster(name, { is_active: true });
      setLocalBump(function(n) { return n + 1; });
    } catch (e) { alert('Restore failed: ' + e.message); }
  }

  // Single-dish counterpart to bulkDeleteUnused's write, for the row kebab's
  // quick "Deactivate" — the detail modal has its own, separate deactivate
  // control; this is a shortcut, not a replacement for it.
  async function handleDeactivate(name) {
    if (!isAdmin) return;
    if (!(await askConfirm({ title: T2('Retire "') + name + T2('"?'), message: T2('Retiring hides it from the library but keeps it in the packages that already use it. You can restore it later.'), confirmLabel: T2('Deactivate'), confirmIcon: 'trash', tone: 'danger', icon: 'trash' }))) return;
    try {
      var res = await supabase.from('dishes_master').update({ is_active: false }).eq('dish_name', name).select();
      if (res.error) throw res.error;
      if (!res.data || res.data.length === 0) {
        alert(T2('No dish named exactly "') + name + T2('" was found — check spelling/capitalization.'));
        return;
      }
      deactivateDish(name);
      setLocalBump(function(n) { return n + 1; });
    } catch (e) { alert('Retire failed: ' + e.message); }
  }

  // V74/V90/V97: veg/non-veg/egg classification — null (unclassified) → veg
  // → non-veg → egg → back to null. Same 4-state cycle as DishSectionsEditor's
  // toggle, exposed here too since this "All dishes" table is where most
  // dishes actually get looked at.
  async function cycleDishVeg(name, current) {
    if (!isAdmin) return;
    var next = current == null ? 'veg' : current === 'veg' ? 'nonveg' : current === 'nonveg' ? 'egg' : null;
    try {
      var res = await supabase.from('dishes_master').update({ diet: next }).eq('dish_name', name);
      if (res.error) throw res.error;
      upsertDishMaster(name, { diet: next });
      setLocalBump(function(n) { return n + 1; });
    } catch (e) { alert('Could not update veg/non-veg: ' + e.message); }
  }

  // ── Render helpers ───────────────────────────────────────────────
  // Visual layer only: tones come from the shared K design tokens so this
  // page follows the rest of the app (brand green chrome, ivory/white cards,
  // status tones) instead of the legacy blue "wine" palette.
  var DL_TONE = {
    all:      { fg: '#FFFFFF',  bg: K.brand,    border: K.brand,        idleFg: K.brand,    idleBg: K.brandBg,  idleBorder: K.brandBorder },
    ok:       { fg: K.ok,       bg: K.okBg,     border: K.okBorder,     idleFg: K.ok,       idleBg: K.okBg,     idleBorder: K.okBorder },
    teal:     { fg: K.teal,     bg: K.tealBg,   border: K.tealBorder,   idleFg: K.teal,     idleBg: K.tealBg,   idleBorder: K.tealBorder },
    danger:   { fg: K.danger,   bg: K.dangerBg, border: K.dangerBorder, idleFg: K.danger,   idleBg: K.dangerBg, idleBorder: K.dangerBorder },
    idle:     { fg: K.textBody, bg: K.idleBg,   border: K.idleBorder,   idleFg: K.textMuted, idleBg: '#FFFFFF', idleBorder: K.line },
  };
  // Segmented chip — joined into one bordered pill per filter group instead
  // of floating separately. active/onClick are passed explicitly so this
  // same anatomy backs two INDEPENDENT (ANDed) radio groups — the dish's
  // type bucket (filter) and its usage (usageFilter) — rather than one group
  // that forces a choice between "unmapped" and "unused" when a chef wants
  // both at once.
  function segItem(key, active, label, count, toneKey, tip, onClick, isLast) {
    var t = DL_TONE[toneKey] || DL_TONE.idle;
    return (
      <button key={key} onClick={onClick} title={tip} className={active ? ('dl-seg-on' + (toneKey === 'all' ? ' dl-seg-all' : '')) : 'dl-seg-idle'}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, height: 38, padding: '0 13px',
          fontFamily: K.fontBody, fontSize: 12.5, fontWeight: active ? 800 : 600, lineHeight: 1,
          border: 0, borderRight: isLast ? 0 : '1px solid ' + K.line, cursor: 'pointer', whiteSpace: 'nowrap',
          background: active ? (toneKey === 'all' ? K.brand : t.bg) : 'transparent',
          color: active ? (toneKey === 'all' ? '#FFFFFF' : t.fg) : K.textMuted,
        }}>
        {label}
        {count != null && <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 800, opacity: active ? 1 : 0.85 }}>{count}</span>}
      </button>
    );
  }
  // label: shown above the group on a phone only (data-label + ::before).
  function segGroup(key, items, label) {
    return (
      <div key={key} className="dl-seg-group" data-label={label} style={{ display: 'inline-flex', borderRadius: K.rPill, border: '1px solid ' + K.lineStrong, background: '#FFFFFF', overflow: 'hidden', boxShadow: '0 1px 2px rgba(17,28,51,.05)', flexShrink: 0 }}>
        {items}
      </div>
    );
  }

  function typeBadge(type) {
    var tk = type === 'inv' ? 'teal' : type === 'sop' ? 'ok' : type === 'nosop' ? 'idle' : 'danger';
    var t = TONES[tk];
    var label = type === 'inv' ? 'Inventory' : type === 'sop' ? 'SOP' : type === 'nosop' ? T2('No SOP') : T2('Unmapped');
    return <span style={{ display: 'inline-block', fontSize: 12, fontWeight: 700, padding: '4px 11px', borderRadius: K.rPill, background: t.bg, color: t.fg, border: '1px solid ' + t.border, lineHeight: 1.3 }}>{label}</span>;
  }

  // One summary tile — same anatomy as the KStat tiles on the other screens.
  // Compact (25 Dec): smaller padding / icon / number, hint kept on one line
  // (full text in its tooltip if it is cut). Phone overrides all of this.
  function summaryTile(icon, toneKey, label, value, pct, hint) {
    var t = TONES[toneKey];
    return (
      <div className="kh-lift dl-sumtile" style={{ '--dl-tone': t.fg, display: 'flex', alignItems: 'center', gap: 11, backgroundColor: K.surface, border: '1px solid ' + K.line, borderRadius: K.rLg, padding: '10px 14px', boxShadow: K.shadowCard, minWidth: 0 }}>
        <span style={{ width: 32, height: 32, borderRadius: 10, background: t.bg, color: t.fg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name={icon} size={16} strokeWidth={1.9} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ ...KT.label, fontSize: 10.5, letterSpacing: '0.6px', lineHeight: 1.3, color: K.textMuted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 2 }}>
            <span style={{ ...KT.statValue, fontSize: 21, color: toneKey === 'idle' ? K.text : t.fg }}>{value}</span>
            {pct != null && <span style={{ fontSize: 12, fontWeight: 600, color: K.textFaint, fontVariantNumeric: 'tabular-nums' }}>{pct}</span>}
          </div>
          {hint && <div title={hint} style={{ fontSize: 11.5, lineHeight: 1.3, color: K.textMuted, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hint}</div>}
        </div>
      </div>
    );
  }

  // Ghost / brand buttons shared by the toolbar and bulk bar.
  var btnGhost = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 15px', borderRadius: K.rMd, background: K.surface, border: '1px solid ' + K.line, color: K.textBody, fontFamily: K.fontBody, fontSize: 13, fontWeight: 600, lineHeight: 1, boxShadow: '0 1px 2px rgba(17,28,51,.04)' };

  // How many of the 5 filter groups (behind the "Filters" toggle) are off
  // their default — drives the toggle button's badge/highlight so a closed
  // panel doesn't silently hide an active filter from view.
  // Phone (<=640px): the filter panel opens as a bottom sheet (KSheet) instead
  // of pushing the list down; KSheet renders it inline, unchanged, above that.
  var isPhone = useIsMobile(640);
  // Laptop only (>1024px, where the Menu tab row wraps instead of scrolling
  // sideways): the All dishes / Sections toggle goes to the right end of that
  // row via MenuPackagesView's #mp-tabs-end slot. Layout effect, so it is
  // placed before the first paint and never jumps.
  var isTabletDown = useIsMobile();
  var [menuTabsSlot, setMenuTabsSlot] = useState(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads a DOM node the parent has just committed; same pattern as MenuPackagesView's #mp-hdr-slot
  useLayoutEffect(function(){ setMenuTabsSlot(document.getElementById('mp-tabs-end')); }, []);
  // Laptop/tablet: the dish table runs down to the bottom of the sidebar
  // (or of the page area when the sidebar is not docked) instead of a guessed
  // calc(100vh - Npx) - the header above it is a different height in the real
  // shell than any fixed number assumed, which left a gap under the table.
  // Measured after every render (toolbar rows can appear/disappear) and on
  // resize; written straight to the element's style, no state, no re-render.
  // Phone: the stylesheet's max-height:none !important wins, so this is moot.
  var dlTableRef = React.useRef(null);
  useLayoutEffect(function(){
    function fitTable() {
      var el = dlTableRef.current;
      if (!el || window.innerWidth <= 640) return;
      var sc = el.closest('.kh-shellscroll');
      if (!sc) return;
      var scR = sc.getBoundingClientRect();
      var topInPage = el.getBoundingClientRect().top - scR.top + sc.scrollTop;
      var side = window.innerWidth > 1024 ? document.querySelector('.ash-sidebar') : null;
      var sR = side ? side.getBoundingClientRect() : null;
      var bottomInPage = (sR && sR.height > 0 ? sR.bottom : scR.bottom - 24) - scR.top;
      el.style.maxHeight = Math.max(320, Math.round(bottomInPage - topInPage)) + 'px';
    }
    fitTable();
    window.addEventListener('resize', fitTable);
    return function(){ window.removeEventListener('resize', fitTable); };
  });
  // On a phone the "show retired dishes" eye lives inside the filter sheet, so
  // the Filters button's badge/highlight counts it too. Laptop: isPhone is
  // false, so this equals activeFilterCount and nothing there changes.
  var activeFilterCount = (filter !== 'all' ? 1 : 0) + (usageFilter !== 'all' ? 1 : 0) + (sectionFilter !== 'all' ? 1 : 0) + (sopTagFilter !== 'all' ? 1 : 0) + (dietFilter !== 'all' ? 1 : 0);
  var filterBadgeCount = activeFilterCount + (isPhone && showRetired ? 1 : 0);

  // ── RENDER ───────────────────────────────────────────────────────

  return (
    <div>
      {/* Hover / focus helpers for this page only. Row backgrounds that carry
          state (selected, retired) stay inline; plain rows hover via class. */}
      <style>{
        '.dl-row{transition:background .12s ease}' +
        '@media (hover:hover){.dl-row:hover{background:' + K.brandBg + ' !important}}' +
        '.dl-chip{transition:transform .12s ease,box-shadow .12s ease,filter .12s ease}' +
        '.dl-chip:hover{filter:brightness(.93);transform:translateY(-1px);box-shadow:0 5px 14px rgba(17,28,51,.16) !important}' +
        '.dl-btn{transition:transform .12s ease,box-shadow .12s ease,filter .12s ease}' +
        '.dl-btn:hover:not(:disabled){filter:brightness(.92);transform:translateY(-1px);box-shadow:0 6px 16px rgba(17,28,51,.18)}' +
        '.dl-btn-brand:hover:not(:disabled){background:' + K.brandHover + ' !important}' +
        '.dl-search{transition:border-color .12s ease,box-shadow .12s ease}' +
        '.dl-search:hover{border-color:' + K.lineStrong + ' !important}' +
        '.dl-search.dl-search:focus{outline:none !important;border-color:' + K.brand + ' !important;box-shadow:0 0 0 4px rgba(28,61,43,.14),0 1px 2px rgba(17,28,51,.06) !important}' +
        '.dl-search::placeholder{color:' + K.textFaint + '}' +
        '.dl-dd-row{transition:border-color .12s ease,background .12s ease}' +
        '@media (hover:hover){.dl-dd-row:hover{background:' + K.brandSoft + ' !important}}' +
        '.dl-seg-idle{transition:background .12s ease,color .12s ease}' +
        '.dl-seg-idle:hover{background:' + K.brandBg + ' !important;color:' + K.brand + ' !important}' +
        '.dl-menu-item{transition:background .12s ease}' +
        '.dl-menu-item:hover,.dl-menu-item:focus-visible{background:' + K.brandBg + ' !important;color:' + K.brand + ' !important;outline:none}' +
        '.dl-menu-item.dl-menu-danger:hover,.dl-menu-item.dl-menu-danger:focus-visible{background:' + K.dangerBorder + ' !important;color:' + K.dangerHover + ' !important}' +
        '.dl-menu-item.dl-menu-ok:hover,.dl-menu-item.dl-menu-ok:focus-visible{background:' + K.okBorder + ' !important;color:' + K.ok + ' !important}' +
        '.dl-scroll{scrollbar-width:thin;scrollbar-color:' + K.lineStrong + ' transparent}' +
        '.dl-scroll::-webkit-scrollbar{width:8px}.dl-scroll::-webkit-scrollbar-thumb{background:' + K.lineStrong + ';border-radius:8px}' +
        // LAPTOP / TABLET (>=641px) dish table - one line per dish so far more
        //    rows fit: Hindi on one line, status badge + its SOP/store line side
        //    by side, section and package pills on one line (they shrink with an
        //    ellipsis; full text in the tooltip). The header reserves the same
        //    scrollbar gutter as the rows so the columns line up exactly.
        '@media (min-width:641px){' +
        '.dl-thead{padding:11px 18px !important;font-size:11px !important;letter-spacing:.8px !important;border-bottom-width:1px !important;overflow-y:hidden;scrollbar-gutter:stable}' +
        '.dl-rows{scrollbar-gutter:stable}' +
        '.dl-rows > .dl-row{padding:8px 18px !important;min-height:50px;box-sizing:border-box}' +
        '.dl-name{font-size:14px !important;line-height:1.3 !important}' +
        '.dl-rows > .dl-row > .dl-c-chk,.dl-thead > div:first-child{display:flex;align-items:center}' +
        '.dl-c-hi{font-size:13px;line-height:20px !important;-webkit-line-clamp:1 !important;padding-top:2px}' +
        '.dl-c-st{display:flex;align-items:center;gap:8px;min-width:0}' +
        '.dl-c-st > div:first-child{flex-shrink:0;display:flex}' +
        '.dl-c-map{margin-top:0 !important;min-width:0;font-size:12px !important}' +
        '.dl-c-sec,.dl-c-use{flex-wrap:nowrap !important;min-width:0;overflow:hidden;padding-right:3px}' +
        '.dl-c-sec > span,.dl-c-use > span{min-width:0;flex:0 1 auto;max-width:100% !important;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
        '.dl-c-sec > .dl-more,.dl-c-use > .dl-more{flex-shrink:0;overflow:visible}' +
        '.dl-c-sec > .dl-empty,.dl-c-use > .dl-empty{flex-shrink:0;padding-right:2px}' +
        // Filters panel (laptop): every group gets its caption above it (the
        //    data-label the phone sheet already uses), the segments sit in a
        //    light tray, and the default "All / Any ..." choice is a quiet white
        //    chip - colour only appears when a real filter is on. Dot colour
        //    options become matching chips. Same buttons, same handlers.
        '.dl-fpanel{padding:14px 18px 16px !important;gap:14px !important}' +
        '.dl-fgroups{gap:14px 18px !important;align-items:flex-end !important}' +
        '.dl-fgroups > .dl-seg-group{position:relative;overflow:visible !important;margin-top:20px;padding:3px;gap:2px;background:' + K.tabBarBg + ' !important;border:1px solid ' + K.tabBarLine + ' !important;border-radius:12px !important;box-shadow:none !important}' +
        '.dl-fgroups > .dl-seg-group::before{content:attr(data-label);position:absolute;left:3px;top:-20px;font-size:10.5px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:' + K.textMuted + ';white-space:nowrap}' +
        '.dl-fgroups > .dl-seg-group > button{height:30px !important;padding:0 11px !important;border:1px solid transparent !important;border-radius:9px;font-size:12.5px !important;font-weight:600 !important;gap:5px !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-idle{background:transparent !important;color:' + K.textBody + ' !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-idle > span{color:' + K.textFaint + ';font-weight:700 !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-idle:hover{background:rgba(255,255,255,.7) !important;color:' + K.text + ' !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-on{border-color:currentColor !important;font-weight:700 !important;box-shadow:0 1px 2px rgba(17,28,51,.08)}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-all{background:#FFFFFF !important;color:' + K.text + ' !important;border-color:' + K.line + ' !important}' +
        '.dl-fgroups > button{align-self:center;margin-top:20px}' +
        '.dl-fdiet{gap:8px !important;padding-top:14px !important;font-size:12.5px !important}' +
        '.dl-fdiet > span:first-child{font-size:10.5px;font-weight:700 !important;letter-spacing:.6px;text-transform:uppercase;color:' + K.textMuted + ' !important;margin-right:4px}' +
        '.dl-fdiet > span:not(:first-child){margin:0 !important;height:30px;box-sizing:border-box;padding:0 12px 0 9px !important;gap:7px !important;border:1px solid ' + K.line + ';border-radius:999px;font-weight:600}' +
        '.dl-fdiet > span:not(:first-child) > span{width:10px !important;height:10px !important}' +
        '@media (hover:hover){.dl-fdiet > span:not(:first-child):hover{border-color:' + K.lineStrong + '}}' +
        '}' +
        // Wide screens (>=1440px, where the columns have room): Sections / Used
        //    in get fixed slots (pill | pill | +N) so the 2nd pill and the +N
        //    start at the same x in every row - free-width pills left them
        //    ragged. A lone pill (or "unused") spans both pill slots. Narrower
        //    laptops keep the free-width pills above (slots would cut every
        //    name down to a few letters there).
        '@media (min-width:1440px){' +
        '.dl-c-sec,.dl-c-use{display:grid !important;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 34px;align-items:center;gap:6px !important}' +
        '.dl-c-sec > span,.dl-c-use > span{justify-self:start}' +
        '.dl-c-sec > span:first-child:last-child,.dl-c-use > span:first-child:last-child{grid-column:1 / 3}' +
        '.dl-c-sec > .dl-more,.dl-c-use > .dl-more{grid-column:3}' +
        '}' +
        // Dialogs carry the same faint leaves + toque art as the app's other
        //    dialogs (KitchenUI ModalWatermark, aria-hidden). Content sits above it.
        '.dl-mcard{position:relative}' +
        '.dl-mcard > :not([aria-hidden="true"]){position:relative;z-index:1}' +
        '@keyframes dl-up{from{transform:translateY(28px);opacity:.5}to{transform:none;opacity:1}}' +
        '@media (prefers-reduced-motion: reduce){.dl-mcard{animation:none !important}}' +
        // PHONE (<=640px) - layout only. The 7-column table squeezed the Dish
        //    column to zero width on a phone (names vanished, Hindi broke one letter
        //    per line), so each row becomes a card: name on top, Hindi under it, then
        //    status, sections and packages each on their own labelled line. Every
        //    control is the same element as on desktop; nothing is hidden except the
        //    column headings, which the per-line labels replace. Inline styles are
        //    overridden, hence !important.
        '@media (max-width:640px){' +
        // Dialogs (Find duplicates, New dish, Rename/Merge) open as bottom sheets
        //    with a grab handle, like the dish sheet. Find duplicates: the 4
        //    counts become a 4-up grid; each dish row puts the name on its own
        //    full-width line (it was squeezed to ~40px behind the pills).
        '.dl-mscrim{align-items:flex-end !important;padding:0 !important}' +
        '.dl-mcard{max-width:none !important;width:100% !important;border-radius:22px 22px 0 0 !important;border-bottom:0 !important;max-height:92vh !important;box-shadow:0 -10px 30px rgba(10,16,12,.18) !important;animation:dl-up .22s cubic-bezier(.2,.8,.2,1) both}' +
        '.dl-mcard::before{content:"";display:block;flex-shrink:0;width:38px;height:4px;border-radius:999px;background:' + K.lineStrong + ';margin:9px auto 0}' +
        '.dl-mcard-pad{padding:0 18px calc(18px + env(safe-area-inset-bottom, 0px)) !important}' +
        '.dl-mcard-pad::before{margin:9px auto 16px}' +
        '.dl-mico{width:38px !important;height:38px !important}' +
        '.dl-mico svg{width:18px;height:18px}' +
        '.dl-mtitle{font-size:22px !important;line-height:1.2 !important}' +
        '.dl-msub{font-size:12.5px !important;line-height:1.4 !important}' +
        '.dl-mhead{padding:12px 16px 14px !important}' +
        '.dl-ddsum{margin-top:12px !important;padding:10px 12px 11px !important}' +
        '.dl-ddsum-top{gap:8px !important}' +
        '.dl-ddstats{display:grid !important;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px !important;flex:1 1 100% !important}' +
        '.dl-ddpct{flex:1 1 100%}' +
        '.dl-mbody{padding:14px 14px 8px !important}' +
        '.dl-ddhead{gap:9px !important;margin-bottom:10px !important}' +
        '.dl-ddr{min-height:0 !important}' +
        '.dl-ddcard{padding:12px !important;margin-bottom:10px !important}' +
        '.dl-ddr{position:relative;flex-wrap:wrap;gap:6px 8px !important;padding:10px 12px 10px 40px !important}' +
        '.dl-ddr-radio{position:absolute;left:12px;top:12px}' +
        '.dl-ddr-name{flex:1 1 100% !important;font-size:14px !important;line-height:1.3}' +
        '.dl-ddr-uses{margin-left:auto;min-width:0 !important}' +
        '.dl-ddact{gap:8px !important}' +
        '.dl-ddact > button{padding:10px 14px !important}' +
        '.dl-ddmerge{flex:1 1 0;min-width:0;justify-content:center}' +
        '.dl-ddmerge-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
        '.dl-mfoot{padding:12px 16px calc(12px + env(safe-area-inset-bottom, 0px)) !important}' +
        '.dl-mfoot > button,.dl-macts > button{flex:1 1 0;justify-content:center}' +
        // All dishes / Sections toggle sits on the right (asked for).
        '.dl-viewtabs{display:flex !important;width:max-content;margin-left:auto;margin-bottom:12px !important;padding:3px !important}' +
        '.dl-viewtabs > button{padding:7px 14px !important;font-size:12.5px !important}' +
        // Summary: the four tiles become one card - "Total dishes" as a header
        //    line, then a bar showing the SOP / Inventory / Unmapped share, then
        //    those three as a stat strip: label on top with a dot in its bar colour
        //    (the bar's legend, colour from the tile's --dl-tone), number + % under
        //    it, hairline dividers. Grid `order` puts the bar (last in the DOM)
        //    between them. Icons and the one-line hints are hidden here only;
        //    the laptop tiles keep both.
        '.dl-sum{grid-template-columns:repeat(3,minmax(0,1fr)) !important;gap:0 !important;margin-bottom:12px !important;padding:11px 0 12px;background:' + K.surface + ';border:1px solid ' + K.line + ';border-radius:16px;box-shadow:' + K.shadowCard + '}' +
        '.dl-sumtile{order:2;display:block !important;padding:0 11px !important;background:transparent !important;border:0 !important;border-radius:0 !important;box-shadow:none !important}' +
        '.dl-sumtile:nth-child(n+3){border-left:1px solid ' + K.line + ' !important}' +
        '.dl-sumtile > span:first-child{display:none !important}' +
        '.dl-sumtile > div{display:flex;flex-direction:column}' +
        '.dl-sumtile > div > div:nth-child(1){order:1;display:flex;align-items:center;gap:6px;font-size:11px !important;font-weight:600 !important;line-height:1.25 !important;letter-spacing:0 !important;text-transform:none !important}' +
        '.dl-sumtile > div > div:nth-child(1)::before{content:"";width:7px;height:7px;border-radius:50%;flex-shrink:0;background:var(--dl-tone)}' +
        '.dl-sumtile > div > div:nth-child(2){order:2;margin-top:5px !important;gap:4px !important;white-space:nowrap}' +
        '.dl-sumtile > div > div:nth-child(2) > span:first-child{font-size:19px !important;line-height:1 !important;letter-spacing:-.02em;color:' + K.text + ' !important}' +
        '.dl-sumtile > div > div:nth-child(2) > span:nth-child(2){font-size:11px !important;font-weight:600 !important}' +
        '.dl-sumtile > div > div:nth-child(3){display:none !important}' +
        '.dl-sumtile:first-child{order:0;grid-column:1/-1}' +
        '.dl-sumtile:first-child > div{flex-direction:row;align-items:baseline;justify-content:space-between;gap:10px}' +
        '.dl-sumtile:first-child > div > div:nth-child(1){order:0;margin-top:0;font-size:13px !important;font-weight:650 !important;color:' + K.text + ' !important}' +
        '.dl-sumtile:first-child > div > div:nth-child(1)::before{display:none}' +
        '.dl-sumtile:first-child > div > div:nth-child(2){margin-top:0 !important}' +
        '.dl-sumtile:first-child > div > div:nth-child(2) > span:first-child{font-size:21px !important}' +
        '.dl-sumbar{order:1;display:flex !important;grid-column:1/-1;gap:2px;height:8px;margin:9px 11px 13px;border-radius:99px;overflow:hidden;background:' + K.lineSoft + '}' +
        '.dl-sumbar > span{display:block;height:100%;min-width:6px;border-radius:2px}' +
        '.dl-sumbar > span:first-child{border-radius:99px 2px 2px 99px}' +
        '.dl-sumbar > span:last-child{border-radius:2px 99px 99px 2px}' +
        '.dl-sumbar > span:only-child{border-radius:99px}' +
        '.dl-tb{gap:8px !important;margin-bottom:12px !important}' +
        '.dl-tb .dl-search{height:38px !important;padding-left:38px !important}' +
        '.dl-tb-search > span{left:13px !important}' +
        '.dl-tb-search > span svg{width:15px;height:15px}' +
        // Search, Filters and the retired-dishes eye share one line: Filters is a
        // round icon button here (label + chevron hidden, aria-label kept), with
        // the active-filter count as a corner badge.
        '.dl-tb-search{flex:1 1 0 !important;min-width:0 !important}' +
        '.dl-tb-filter{flex:0 0 38px !important;width:38px;height:38px !important;padding:0 !important;justify-content:center !important;border-radius:50% !important;position:relative;overflow:visible}' +
        '.dl-tb-filter-l,.dl-tb-filter-chev{display:none !important}' +
        '.dl-tb-filter-n{position:absolute;top:-5px;right:-5px;box-shadow:0 0 0 2px #FFFFFF}' +
        '.dl-tb-actions{flex:1 1 100% !important;margin-left:0 !important;display:grid !important;grid-template-columns:1fr 1fr;gap:8px !important}' +
        '.dl-tb-actions > button{justify-content:center !important;padding:0 10px !important;min-width:0 !important;height:38px !important;font-size:13px !important}' +
        // Filter panel on a phone: a bottom sheet (KSheet, .kh-sheet). Inside it every
        // group is a name over a few small wrapping chips; Clear + Show N dishes sit
        // in a sticky footer (the in-panel Clear link would only repeat it).
        '.kh-sheet .dl-fpanel{border:0 !important;box-shadow:none !important;border-radius:0 !important;margin:0 !important;padding:12px 16px 0 !important;gap:12px !important;background:transparent !important}' +
        '.dl-fgroups{flex-direction:column !important;align-items:stretch !important;gap:12px !important}' +
        '.dl-fgroups > .dl-seg-group{position:relative;display:flex !important;flex-wrap:wrap;gap:6px;padding-top:19px;width:100%;flex-shrink:1 !important;border:0 !important;border-radius:0 !important;background:transparent !important;box-shadow:none !important;overflow:visible !important}' +
        '.dl-fgroups > .dl-seg-group::before{content:attr(data-label);position:absolute;left:0;top:0;font-size:10.5px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;color:' + K.textMuted + '}' +
        '.dl-fgroups > .dl-seg-group > button{height:32px !important;padding:0 10px !important;gap:4px !important;border:1px solid ' + K.line + ' !important;border-radius:999px;font-size:12px !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-idle{background:#FFFFFF !important;color:' + K.textBody + ' !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-idle > span{color:' + K.textFaint + '}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-on{border-color:currentColor !important}' +
        '.dl-fgroups > .dl-seg-group > button.dl-seg-all{background:' + K.brandBg + ' !important;color:' + K.brand + ' !important}' +
        '.kh-sheet .dl-fgroups > button{display:none !important}' +
        '.dl-fdiet{display:flex !important;flex-wrap:wrap;gap:6px !important;padding-top:12px !important;font-size:12px !important}' +
        '.dl-fdiet > span:first-child{flex-basis:100%;font-size:10.5px;font-weight:800 !important;letter-spacing:.6px;text-transform:uppercase;color:' + K.textMuted + ' !important;margin-bottom:0}' +
        '.dl-fdiet > span:not(:first-child){margin:0 !important;height:32px;box-sizing:border-box;padding:0 10px 0 7px !important;border:1px solid ' + K.line + ';border-radius:999px !important;gap:6px !important}' +
        '.dl-fdiet > span:not(:first-child) > span{width:11px !important;height:11px !important}' +
        '.dl-tb-retired{display:none !important}' +
        '.kh-sheet .dl-fretired{display:flex !important;align-items:center;gap:11px;width:100%;margin-top:2px;padding:11px 12px;border:1px solid ' + K.line + ';border-radius:14px;background:#FFFFFF;text-align:left;cursor:pointer;font-family:' + K.fontBody + ';color:' + K.text + '}' +
        '.dl-fretired-ico{width:32px;height:32px;border-radius:10px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:' + K.idleBg + ';color:' + K.textMuted + '}' +
        '.dl-fretired[aria-checked="true"]{border-color:' + K.brandBorder + ';background:' + K.brandSoft + '}' +
        '.dl-fretired[aria-checked="true"] .dl-fretired-ico{background:' + K.brandBg + ';color:' + K.brand + '}' +
        '.dl-fretired-t{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}' +
        '.dl-fretired-n{font-size:13.5px;font-weight:700}' +
        '.dl-fretired-m{font-size:11.5px;line-height:1.35;color:' + K.textMuted + '}' +
        '.dl-fretired-sw{position:relative;flex-shrink:0;width:40px;height:24px;border-radius:999px;background:' + K.lineStrong + ';transition:background .15s ease}' +
        '.dl-fretired-sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#FFFFFF;box-shadow:0 1px 3px rgba(17,28,51,.25);transition:transform .15s ease}' +
        '.dl-fretired[aria-checked="true"] .dl-fretired-sw{background:' + K.brand + '}' +
        '.dl-fretired[aria-checked="true"] .dl-fretired-sw::after{transform:translateX(16px)}' +
        '.kh-sheet .dl-fpanel-foot{display:flex !important;gap:10px;position:sticky;bottom:0;margin:4px -16px 0;padding:12px 16px;background:' + K.surface + ';border-top:1px solid ' + K.lineSoft + '}' +
        '.dl-table{max-height:none !important;overflow:visible !important}' +
        '.dl-rows{overflow:visible !important}' +
        '.dl-thead{display:flex !important;gap:12px !important;padding:10px 14px !important;border-radius:' + K.rLg + 'px ' + K.rLg + 'px 0 0}' +
        '.dl-thead > .dl-th-x{display:none !important}' +
        '.dl-thead input{width:18px !important;height:18px !important}' +
        '.dl-rows > .dl-row{grid-template-columns:22px minmax(0,1fr) minmax(0,1fr) auto !important;grid-template-areas:"c n n m" ". h h m" ". s x x" ". u u u";column-gap:10px !important;row-gap:0 !important;padding:14px 14px 16px !important;align-items:start !important}' +
        '.dl-rows > .dl-row:last-child{border-radius:0 0 ' + K.rLg + 'px ' + K.rLg + 'px}' +
        '.dl-c-chk{grid-area:c;margin:-8px;padding:9px 8px 8px}' +
        '.dl-c-chk input{width:18px !important;height:18px !important}' +
        '.dl-c-name{grid-area:n;align-items:flex-start !important;padding-top:2px}' +
        '.dl-c-name > span:first-child{margin-top:5px}' +
        '.dl-name{display:block !important;-webkit-line-clamp:unset !important;font-size:14.5px !important;font-weight:650 !important;line-height:1.3 !important;letter-spacing:-.005em}' +
        '.dl-c-hi{grid-area:h;margin-top:2px;padding-left:21px;font-size:12.5px !important;line-height:1.35 !important;-webkit-line-clamp:unset !important;display:block !important}' +
        // Status / Sections / Used in: one bordered info card under the name, its
        //    left edge on the name column. Status and Sections sit side by side as
        //    two cells, Used in runs full width under them; each cell has a small
        //    caption (data-label) on top and its values below.
        '.dl-c-st,.dl-c-sec,.dl-c-use{position:relative;display:flex !important;align-items:center;align-content:flex-start;flex-wrap:wrap;gap:5px !important;min-width:0;padding:27px 10px 9px 12px;box-sizing:border-box;background:#FCFBF8;border:1px solid ' + K.line + '}' +
        '.dl-c-st{grid-area:s;margin-top:12px;align-self:stretch;border-right:0;border-bottom:0;border-radius:12px 0 0 0}' +
        '.dl-c-sec{grid-area:x;margin-top:12px;margin-left:-10px;align-self:stretch;border-left:1px solid ' + K.lineSoft + ';border-bottom:0;border-radius:0 12px 0 0}' +
        '.dl-c-use{grid-area:u;border-top:1px solid ' + K.lineSoft + ';border-radius:0 0 12px 12px}' +
        '.dl-c-st::before,.dl-c-sec::before,.dl-c-use::before{content:attr(data-label);position:absolute;left:12px;right:10px;top:9px;font-size:11px;font-weight:600;letter-spacing:.01em;line-height:14px;color:' + K.textMuted + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.dl-c-st > div:first-child > span{font-size:11.5px !important;padding:2px 8px !important;line-height:16px !important}' +
        '.dl-c-map{margin-top:0 !important;min-width:0;flex:0 1 auto;font-size:12px !important}' +
        '.dl-c-sec > span:not(.dl-empty),.dl-c-use > span:not(.dl-empty){font-size:11.5px !important;line-height:16px;padding:2px 8px !important;max-width:100% !important;box-sizing:border-box}' +
        '.dl-c-sec > .dl-empty,.dl-c-use > .dl-empty{font-size:12px !important;line-height:20px}' +
        '.dl-c-hi.is-empty{display:none !important}' +
        '.dl-c-more{grid-area:m;align-self:start;margin:-6px -6px 0 0}' +
        '.dl-c-more > button{padding:9px !important}' +
        '.dl-tfoot{border-radius:0 0 ' + K.rLg + 'px ' + K.rLg + 'px}' +
        '}'
      }</style>

      {/* TABS - on laptop (>1024px) this toggle is shown at the right end of the
          Menu tab row (MenuPackagesView #mp-tabs-end), so both are one line;
          on phone/tablet, or with no such slot, it stays here as before. */}
      {(function(){ var viewTabs = (
      <div className="dl-viewtabs" style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: K.rPill, background: K.tabBarBg, border: '1px solid ' + K.tabBarLine, marginBottom: menuTabsSlot && !isTabletDown ? 0 : 18 }}>
        {[
          { id: 'library',  label: T2('All dishes') },
          { id: 'sections', label: T2('Sections') },
        ].filter(function(t){ return !(isKitchenTeam && t.id === 'sections'); }).map(function(t){
          var active = view === t.id;
          return (
            <button key={t.id} onClick={function(){ setView(t.id); }}
              style={{
                padding: '9px 20px', borderRadius: K.rPill, border: 0, fontFamily: K.fontBody,
                background: active ? K.tabActiveBg : 'transparent',
                color: active ? K.tabActiveText : K.tabIdleText,
                fontSize: 13.5, fontWeight: active ? 700 : 500, cursor: 'pointer', lineHeight: 1,
                boxShadow: active ? '0 4px 12px rgba(28,61,43,.22)' : 'none',
              }}>
              {t.label}
            </button>
          );
        })}
      </div>
      ); return menuTabsSlot && !isTabletDown ? createPortal(viewTabs, menuTabsSlot) : viewTabs; })()}

      {view === 'sections' && !isKitchenTeam && (
        <DishSectionsEditor lang={lang} currentUser={currentUser} editOverride={props.editOverride} onMergeDishes={performMergeCore} />
      )}

      {view === 'library' && <>

      {/* Toolbar area — stays in normal flow. The TABLE below is the only piece that scrolls, so the summary tiles, filter chips, search bar and bulk-action bar always stay reachable without any sticky trickery. */}
      <div>
      {/* SUMMARY STRIP */}
      {/* auto-fit/minmax instead of a forced 4-up row — a tile needs ~160px
          to read its number/label/tooltip without cramping, so this steps
          down to 2 (and eventually 1) on its own as the container narrows,
          instead of squeezing 4 tiles into a phone-width row. */}
      <div className="dl-sum" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 14 }}>
        {summaryTile('layers', 'idle', T2('Total dishes'), totals.total, null, T2('Every dish in the library'))}
        {summaryTile('book', 'ok', 'SOP ' + T2('mapped'), totals.sop, totals.total ? Math.round(totals.sop / totals.total * 100) + '%' : '', T2('Has a kitchen recipe (SOP)'))}
        {summaryTile('box', 'teal', T2('Inventory'), totals.inv, totals.total ? Math.round(totals.inv / totals.total * 100) + '%' : '', T2('Linked to a store item'))}
        {summaryTile('alert', 'danger', T2('Unmapped'), totals.unmapped, totals.total ? Math.round(totals.unmapped / totals.total * 100) + '%' : '', T2('Needs a recipe or store link'))}
        {/* Phone only: the share of SOP / Inventory / Unmapped as one bar under
            the stat strip (hidden above 640px, so the laptop grid is unchanged).
            Decorative - the numbers above carry the same data. */}
        <div className="dl-sumbar" aria-hidden="true" style={{ display: 'none' }}>
          {totals.sop > 0 && <span style={{ width: (totals.sop / totals.total * 100) + '%', background: TONES.ok.fg }} />}
          {totals.inv > 0 && <span style={{ width: (totals.inv / totals.total * 100) + '%', background: TONES.teal.fg }} />}
          {totals.unmapped > 0 && <span style={{ width: (totals.unmapped / totals.total * 100) + '%', background: TONES.danger.fg }} />}
        </div>
      </div>

      {/* TOOLBAR — one line: search, a single "Filters" toggle (every segmented
          group + the diet legend used to float across 3 rows; they now live
          in the collapsible panel below, opened on demand), retired-visibility,
          Find duplicates, New dish. */}
      <div className="dl-tb" style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: filterPanelOpen ? 10 : 18, flexWrap: 'wrap' }}>
        <div className="dl-tb-search" style={{ flex: '1 1 320px', minWidth: 240, position: 'relative' }}>
          <input value={q} onChange={function(e) { setQ(e.target.value); }} className="dl-search"
            placeholder={T2('Search dish name or Hindi…')}
            style={{ width: '100%', height: 42, padding: '0 16px 0 42px', borderRadius: K.rPill, border: '1px solid ' + K.lineStrong, background: K.surface, fontFamily: K.fontBody, fontSize: 14, color: K.text, boxSizing: 'border-box', boxShadow: '0 1px 2px rgba(17,28,51,.06)' }} />
          <span style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', color: K.textMuted, display: 'inline-flex', pointerEvents: 'none' }}><Icon name="search" size={17} strokeWidth={2} /></span>
        </div>
        <button onClick={function() { setFilterPanelOpen(!filterPanelOpen); }} className="dl-chip dl-tb-filter"
          title={T2('Filter the list')} aria-label={T2('Filters')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 42, padding: '0 16px', borderRadius: K.rPill, flexShrink: 0,
            fontFamily: K.fontBody, fontSize: 13.5, fontWeight: 700,
            background: filterPanelOpen || filterBadgeCount ? K.brandBg : K.surface, color: filterPanelOpen || filterBadgeCount ? K.brand : K.textBody,
            border: '1px solid ' + (filterPanelOpen || filterBadgeCount ? K.brand : K.lineStrong), cursor: 'pointer',
            boxShadow: '0 1px 2px rgba(17,28,51,.06)' }}>
          <Icon name="sliders" size={15} strokeWidth={1.9} /> <span className="dl-tb-filter-l">{T2('Filters')}</span>
          {filterBadgeCount > 0 && (
            <span className="dl-tb-filter-n" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 18, height: 18, padding: '0 5px', borderRadius: 999, background: K.brand, color: '#FFFFFF', fontSize: 11, fontWeight: 800 }}>{filterBadgeCount}</span>
          )}
          <span className="dl-tb-filter-chev" style={{ display: 'inline-flex' }}><Icon name="chevronD" size={13} strokeWidth={2} style={{ transform: filterPanelOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} /></span>
        </button>
        <button onClick={function() { setShowRetired(!showRetired); }}
          title={showRetired ? T2('Showing retired dishes') + ' — ' + T2('click to hide') : T2('Show retired dishes')} className="dl-chip dl-tb-retired"
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 42, height: 42, borderRadius: '50%', flexShrink: 0,
            background: showRetired ? K.brandBg : K.surface, color: showRetired ? K.brand : K.textBody,
            border: '1px solid ' + (showRetired ? K.brand : K.lineStrong), cursor: 'pointer',
            boxShadow: '0 1px 2px rgba(17,28,51,.06)' }}>
          <Icon name="eye" size={16} strokeWidth={1.9} />
        </button>
        <div className="dl-tb-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
          {isAdmin && (
            <button onClick={openDedup} className="dl-btn"
              title={T2('Auto-cluster likely duplicate dishes so you can merge them one group at a time')}
              style={{ ...btnGhost, height: 42, padding: '0 18px', borderRadius: K.rPill, fontSize: 13.5, fontWeight: 700, border: '1.5px solid ' + K.brand, color: K.brand, background: K.surface, cursor: 'pointer' }}>
              <Icon name="search" size={15} strokeWidth={1.9} /> {T2('Find duplicates')}
            </button>
          )}
          {isAdmin && (
            <button onClick={handleCreate} disabled={creating} className="dl-btn dl-btn-brand"
              style={{ ...btnGhost, height: 42, padding: '0 20px', borderRadius: K.rPill, fontSize: 13.5, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#FFFFFF', boxShadow: '0 4px 14px rgba(28,61,43,.26)', cursor: creating ? 'wait' : 'pointer' }}>
              <Icon name="plus" size={15} strokeWidth={2.2} /> {T2('New dish')}
            </button>
          )}
        </div>
      </div>

      {/* FILTER PANEL — every segmented group plus the diet (dot-colour)
          legend, collapsed by default. Opens under the toolbar like a tab
          rather than a floating dropdown, since several groups need room to
          wrap on a narrow screen. */}
      {filterPanelOpen && (
        <KSheet phone={isPhone} onClose={function() { setFilterPanelOpen(false); }} closeLabel={T2('Close')}
          title={T2('Filters')} sub={filtered.length + ' / ' + totals.total + ' ' + T2('dishes')}>
        <div className="dl-fpanel" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 16, marginBottom: 18, backgroundColor: K.surface, border: '1px solid ' + K.line, borderRadius: K.rLg, boxShadow: K.shadowCard }}>
          <div className="dl-fgroups" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {segGroup('status-seg', [
              segItem('all', filter === 'all', T2('All'), totals.total, 'all', T2('Show every dish'), function() { setFilter('all'); }),
              segItem('sop', filter === 'sop', T2('SOP'), totals.sop, 'ok', T2('Dishes that already have a kitchen recipe'), function() { setFilter('sop'); }),
              segItem('inv', filter === 'inv', T2('Inventory'), totals.inv, 'teal', T2('Dishes linked to a store item'), function() { setFilter('inv'); }),
              segItem('unmapped', filter === 'unmapped', T2('Unmapped'), totals.unmapped, 'danger', T2('Dishes with no recipe or store link yet — these need attention'), function() { setFilter('unmapped'); }, true),
            ], T2('Status'))}
            {segGroup('usage-seg', [
              segItem('usage-all', usageFilter === 'all', T2('Any usage'), null, 'all', T2('Show dishes whether used in a package or not'), function() { setUsageFilter('all'); }),
              segItem('usage-used', usageFilter === 'used', T2('Used'), totals.used, 'ok', T2('Dishes that appear in at least one menu package'), function() { setUsageFilter('used'); }),
              segItem('usage-unused', usageFilter === 'unused', T2('Unused'), totals.unused, 'idle', T2('Dishes that are not in any menu package'), function() { setUsageFilter('unused'); }, true),
            ], T2('Used in'))}
            {segGroup('section-seg', [
              segItem('section-all', sectionFilter === 'all', T2('Any section'), null, 'all', T2('Show dishes whether mapped to a menu section or not'), function() { setSectionFilter('all'); }),
              segItem('section-none', sectionFilter === 'nosection', T2('No section'), totals.nosection, 'danger', T2('Dishes not yet mapped to any menu/catalogue section — assign one'), function() { setSectionFilter('nosection'); }, true),
            ], T2('Sections'))}
            {segGroup('soptag-seg', [
              segItem('soptag-all', sopTagFilter === 'all', T2('Any SOP tag'), null, 'all', T2('Show dishes whether tagged to an SOP/recipe category or not'), function() { setSopTagFilter('all'); }),
              segItem('soptag-none', sopTagFilter === 'notag', T2('No SOP tag'), totals.notag, 'danger', T2('Dishes not yet tagged to any SOP/recipe category — pair with "Unmapped" to find dishes with nothing set up at all'), function() { setSopTagFilter('notag'); }, true),
            ], T2('SOP tag'))}
            {activeFilterCount > 0 && (
              <button onClick={function() { setFilter('all'); setUsageFilter('all'); setSectionFilter('all'); setSopTagFilter('all'); setDietFilter('all'); }}
                style={{ background: 'none', border: 'none', padding: '0 4px', color: K.textMuted, fontSize: 12.5, fontWeight: 600, textDecoration: 'underline', cursor: 'pointer' }}>
                {T2('Clear filters')}
              </button>
            )}
          </div>
          <div className="dl-fdiet" style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', paddingTop: 12, borderTop: '1px solid ' + K.lineSoft, fontSize: 14, color: K.text }}>
            <span onClick={function() { setDietFilter('all'); }} title={dietFilter !== 'all' ? T2('Clear diet filter') : undefined}
              style={{ fontWeight: 700, color: K.text, cursor: dietFilter !== 'all' ? 'pointer' : 'default' }}>{T2('Dot colour')}:</span>
            {[[C.green, T2('Veg'), 'veg'], [C.red, T2('Non-veg'), 'nonveg'], [C.egg, T2('Egg'), 'egg']].map(function(it) {
              var active = dietFilter === it[2];
              return (
                <span key={it[2]} onClick={function() { setDietFilter(active ? 'all' : it[2]); }}
                  title={T2('Show only') + ' ' + it[1]}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: active ? 800 : 600, cursor: 'pointer', color: active ? it[0] : K.text, padding: '3px 8px 3px 3px', margin: '-3px -8px -3px -3px', borderRadius: K.rPill, background: active ? it[0] + '14' : 'transparent' }}>
                  <span style={{ width: 14, height: 14, borderRadius: '50%', background: it[0], display: 'inline-block', boxShadow: active ? '0 0 0 3px #FFFFFF, 0 0 0 5px ' + it[0] : '0 0 0 3px #FFFFFF, 0 0 0 4px ' + it[0] + '66' }} />
                  {it[1]}
                </span>
              );
            })}
            {(function() {
              var active = dietFilter === 'none';
              return (
                <span onClick={function() { setDietFilter(active ? 'all' : 'none'); }} title={T2('Show only') + ' ' + T2('Unclassified')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: active ? 800 : 600, cursor: 'pointer', color: K.text, padding: '3px 8px 3px 3px', margin: '-3px -8px -3px -3px', borderRadius: K.rPill, background: active ? K.textFaint + '22' : 'transparent' }}>
                  <span style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid ' + K.textFaint, display: 'inline-block', boxShadow: active ? '0 0 0 3px ' + K.textFaint : 'none' }} />
                  {T2('Unclassified')}
                </span>
              );
            })()}
          </div>
          {/* Retired dishes - phone only (display:none here; shown inside .kh-sheet).
              Same toggle as the toolbar's eye button, which is hidden on a phone. */}
          <button type="button" role="switch" aria-checked={showRetired} className="dl-fretired"
            onClick={function() { setShowRetired(!showRetired); }} style={{ display: 'none' }}>
            <span className="dl-fretired-ico"><Icon name="eye" size={16} strokeWidth={1.9} /></span>
            <span className="dl-fretired-t">
              <span className="dl-fretired-n">{T2('Show retired dishes')}</span>
              <span className="dl-fretired-m">{T2('Deactivated dishes, shown faded - restore one from its ... menu')}</span>
            </span>
            <span className="dl-fretired-sw" aria-hidden="true" />
          </button>
          {/* Sheet footer - phone only (display:none here; shown inside .kh-sheet). */}
          <div className="dl-fpanel-foot" style={{ display: 'none' }}>
            <button onClick={function() { setFilter('all'); setUsageFilter('all'); setSectionFilter('all'); setSopTagFilter('all'); setDietFilter('all'); setShowRetired(false); }}
              disabled={filterBadgeCount === 0} className="dl-btn"
              style={{ ...btnGhost, flex: '1 1 0', justifyContent: 'center', height: 44, borderRadius: K.rPill, fontSize: 13.5, fontWeight: 700, cursor: filterBadgeCount ? 'pointer' : 'default', opacity: filterBadgeCount ? 1 : 0.5 }}>
              {T2('Clear filters')}
            </button>
            <button onClick={function() { setFilterPanelOpen(false); }} className="dl-btn dl-btn-brand"
              style={{ ...btnGhost, flex: '1.6 1 0', justifyContent: 'center', height: 44, borderRadius: K.rPill, fontSize: 13.5, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#FFFFFF', cursor: 'pointer' }}>
              {T2('Show')} {filtered.length} {T2('dishes')}
            </button>
          </div>
        </div>
        </KSheet>
      )}

      {/* BULK ACTION BAR — rides along with the sticky toolbar wrapper above */}
      {selectedCount > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: K.brandSoft, border: '1px solid ' + K.brandBorder, borderRadius: K.rMd, marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontSize: 13, color: K.brand, fontWeight: 700 }}>{selectedCount} {T2('dish(es) selected')}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isAdmin && (
              <button onClick={openMerge} disabled={bulkSaving} className="dl-btn"
                title={selectedCount === 1 ? T2('Rename this dish (updates every package that uses it)') : T2('Merge selected dishes into one canonical name (updates every package)')}
                style={{ ...btnGhost, padding: '7px 13px', fontSize: 12.5, border: '1px solid ' + K.brandBorder, color: K.brand, cursor: bulkSaving ? 'wait' : 'pointer' }}>
                <Icon name="layers" size={14} strokeWidth={1.9} /> {selectedCount === 1 ? T2('Rename') : T2('Merge')}
              </button>
            )}
            {isAdmin && (
              <button onClick={bulkAutoHindi} disabled={bulkSaving} className="dl-btn"
                style={{ ...btnGhost, padding: '7px 13px', fontSize: 12.5, cursor: bulkSaving ? 'wait' : 'pointer' }}>
                <Icon name="globe" size={14} strokeWidth={1.9} /> {T2('Auto-Hindi')}
              </button>
            )}
            {isAdmin && (
              <button onClick={bulkDeleteUnused} disabled={bulkSaving} className="dl-btn"
                style={{ ...btnGhost, padding: '7px 13px', fontSize: 12.5, border: '1px solid ' + K.dangerBorder, color: K.danger, cursor: bulkSaving ? 'wait' : 'pointer' }}>
                <Icon name="trash" size={14} strokeWidth={1.9} /> {T2('Retire unused')}
              </button>
            )}
            <button onClick={clearSelection} disabled={bulkSaving} className="dl-btn"
              style={{ ...btnGhost, padding: '7px 13px', fontSize: 12.5, background: 'transparent', color: K.textMuted, cursor: 'pointer', boxShadow: 'none' }}>
              {T2('Clear')}
            </button>
          </div>
        </div>
      )}

      </div>
      {/* /sticky toolbar wrapper */}

      {/* TABLE — outer bounds the table's height to whatever viewport space is left below the toolbar, then the inner rows list does its own vertical scroll. The column header and the "Showing 500 of …" footer stay pinned around it. 312px ≈ app bar + tab row + summary tiles + toolbar + page padding (25 Dec, after those were compacted); using maxHeight (not height) means the table still shrinks naturally when there are only a handful of rows, so nothing looks oddly tall on a filtered list. */}
      {/* DISH_TABLE_GRID_COLS — kept as one constant, not retyped per row, so the header and every row can never drift out of column alignment. */}
      <div ref={dlTableRef} className="dl-table" style={{ border: '1px solid ' + K.line, borderRadius: K.rLg, overflow: 'hidden', backgroundColor: K.surface, boxShadow: K.shadowCard, fontFamily: K.fontBody, fontSize: 14, display: 'flex', flexDirection: 'column', maxHeight: 'calc(100vh - 312px)' }}>
        <div className="dl-thead dl-scroll" style={{ display: 'grid', gridTemplateColumns: DISH_TABLE_GRID_COLS, gap: 10, padding: '16px 18px', background: K.brandSoft, color: K.text, ...KT.label, fontSize: 12.5, fontWeight: 800, letterSpacing: '0.9px', borderBottom: '2px solid ' + K.brandBorder, flexShrink: 0, alignItems: 'center' }}>
          <div>
            <input type="checkbox" checked={allFilteredSelected} onChange={selectAllFiltered}
              style={{ cursor: 'pointer', margin: 0, accentColor: K.brand, width: 15, height: 15 }} />
          </div>
          <div>{T2('Dish')}</div>
          <div className="dl-th-x">{T2('Hindi')}</div>
          <div className="dl-th-x" title={T2('Does this dish have a kitchen recipe (SOP) or a store link?')}>{T2('Status')}</div>
          <div className="dl-th-x" title={T2('The menu sections this dish is listed under')}>{T2('Sections')}</div>
          <div className="dl-th-x" title={T2('Menu packages that include this dish')}>{T2('Used in')}</div>
          <div className="dl-th-x"></div>
        </div>

        <div className="dl-scroll dl-rows" style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>

        {filtered.length === 0 && (
          <div style={{ padding: '44px 18px', textAlign: 'center', color: K.textMuted, fontSize: 13 }}>
            {q ? T2('No matches.') : T2('No dishes match the current filter.')}
          </div>
        )}

        {filtered.slice(0, 500).map(function(d) {
          var isSel = !!selected[d.dish_name];
          // The SOP SECTION this dish is mapped to (its recipe category,
          // e.g. "Pan Asian Snacks", "Beverages" — the same taxonomy the
          // Print Menu now groups by) — not the exact recipe name it
          // happened to resolve against, which used to show here instead
          // and read as a confusing near-duplicate of the dish's own name.
          // For "Unmapped" (no recipe, no store link) this used to fall
          // back to the dish's MENU sections — but that's just the
          // "Sections" column over, duplicated. d.catId/catName (set from
          // dish_categories, same DISH_CAT_MAP getExplicitCatIdForDish
          // reads elsewhere — see KitchenHub.jsx's Day Sheet fix) is the
          // SOP tag and is independent of whether a recipe exists, so an
          // "Unmapped" dish can still carry one (e.g. a dish tagged
          // 'chinese' with no recipe written up yet) — show that instead.
          var mapText = d.type === 'inv' && d.store
            ? (d.store.ops_item_name + ' · ' + (d.store.qty_per_cover || 1) + ' ' + (d.store.ops_item_unit || '') + '/pax')
            : d.type === 'sop'
              ? (d.catName || 'SOP')
              : d.type === 'nosop'
                ? T2('(no SOP set)')
                : d.catName || '';
          var mapColor = d.type === 'inv' ? K.teal : (d.type === 'unmapped' && !d.catName) ? K.danger : K.textMuted;
          // dishes_master.diet's check constraint also allows 'jain' (set
          // only from the separate Sales Catalogue screen, never from this
          // veg/non-veg/egg cycle) — give it a real color/label instead of
          // rendering as an invisible dot that reads "Unclassified".
          var dietColor = d.diet === 'veg' ? C.green : d.diet === 'nonveg' ? C.red : d.diet === 'egg' ? C.egg : (d.diet ? C.muted : null);
          var dietLabel = d.diet === 'veg' ? T2('Veg') : d.diet === 'nonveg' ? T2('Non-veg') : d.diet === 'egg' ? T2('Egg') : (d.diet || T2('Unclassified'));
          var dietNext = d.diet === 'veg' ? T2('non-veg') : d.diet === 'nonveg' ? T2('egg') : d.diet ? T2('clear') : T2('veg');
          var rowState = isSel ? { background: K.brandSoft } : (d.is_active ? null : { background: K.surfaceAlt });
          return (
            <div key={d.dish_name} className="dl-row"
              style={{
                display: 'grid', gridTemplateColumns: DISH_TABLE_GRID_COLS, gap: 10, padding: '15px 18px',
                borderTop: '1px solid ' + K.lineSoft,
                alignItems: 'center',
                ...(rowState || {}),
                opacity: d.is_active ? 1 : 0.6,
                cursor: 'pointer',
              }}
              onClick={function(e) {
                if (e.target.tagName === 'INPUT' || e.target.closest('.dish-pill') || e.target.closest('button')) return;
                setDetailFor(d.dish_name);
              }}
            >
              <div className="dl-c-chk" onClick={function(e) { e.stopPropagation(); toggleSelect(d.dish_name); }}>
                <input type="checkbox" checked={isSel} readOnly style={{ cursor: 'pointer', margin: 0, accentColor: K.brand, width: 15, height: 15 }} />
              </div>
              <div className="dl-c-name" style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span onClick={function(e) { e.stopPropagation(); cycleDishVeg(d.dish_name, d.diet); }}
                  title={!isAdmin ? dietLabel : (dietLabel + ' — click to mark ' + dietNext)}
                  style={{ cursor: isAdmin ? 'pointer' : 'default', flexShrink: 0, display: 'inline-flex' }}>
                  <span style={{
                    display: 'inline-block', width: 11, height: 11, borderRadius: '50%',
                    background: dietColor || 'transparent',
                    border: d.diet == null ? '1.5px solid ' + K.lineStrong : 'none',
                    boxShadow: dietColor ? '0 0 0 3px #FFFFFF, 0 0 0 4px ' + dietColor + '55' : 'none',
                  }} />
                </span>
                <span className="dl-name" title={d.dish_name} style={{ color: K.text, fontSize: 14.5, fontWeight: 600, lineHeight: 1.35, minWidth: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
                  {d.dish_name}
                  {!d.is_active && <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 400, color: K.textMuted, fontStyle: 'italic' }}>({T2('retired')})</span>}
                </span>
              </div>
              <div className={'dl-c-hi' + (d.hindi ? '' : ' is-empty')} title={d.hindi || ''} style={{ color: K.textMuted, lineHeight: 1.4, minWidth: 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{d.hindi || '—'}</div>
              <div className="dl-c-st" data-label={T2('Status')}>
                <div>{typeBadge(d.type)}</div>
                {(d.type === 'sop' || d.type === 'inv' || (d.type === 'unmapped' && d.catName)) && (
                  <div className="dl-c-map" title={mapText} style={{ color: mapColor, fontSize: 12.5, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mapText}</div>
                )}
              </div>
              <div className="dl-c-sec" data-label={T2('Sections')} style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {d.sections.length === 0 && <span className="dl-empty" style={{ fontSize: 11.5, color: K.textFaint, fontStyle: 'italic' }}>{T2('unassigned')}</span>}
                {d.sections.slice(0, 2).map(function(s) {
                  return <span key={s} title={s} style={{ fontSize: 11, fontWeight: 600, padding: '3px 9px', borderRadius: K.rPill, background: K.brandBg, color: K.brandText, border: '1px solid ' + K.brandBorder, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 120, whiteSpace: 'nowrap' }}>{s}</span>;
                })}
                {d.sections.length > 2 && <span className="dl-more" title={d.sections.slice(2).join(', ')} style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: K.rPill, background: K.brandBg, color: K.brandText }}>+{d.sections.length - 2}</span>}
              </div>
              <div className="dl-c-use" data-label={T2('Used in')} style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {d.packages.length === 0 && <span className="dl-empty" style={{ fontSize: 11.5, color: K.textFaint, fontStyle: 'italic' }}>{T2('unused')}</span>}
                {d.packages.slice(0, 2).map(function(p) {
                  return <span key={p} title={p} className="dish-pill" onClick={function(e) { e.stopPropagation(); onJumpToPackage(p); }}
                    style={{ fontSize: 11, fontWeight: 500, padding: '3px 9px', borderRadius: K.rPill, background: K.surfaceAlt, color: K.textBody, cursor: 'pointer', border: '1px solid ' + K.line, whiteSpace: 'nowrap' }}>{p}</span>;
                })}
                {d.packages.length > 2 && <span className="dl-more" title={d.packages.slice(2).join(', ')} style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: K.rPill, background: K.idleBg, color: K.textMuted }}>+{d.packages.length - 2}</span>}
              </div>
              {isAdmin ? (function(){
                var menuItemStyle = { display: 'flex', alignItems: 'center', gap: 9, width: '100%', boxSizing: 'border-box', textAlign: 'left', background: 'transparent', border: 0, borderTop: '1px solid ' + K.lineSoft, cursor: 'pointer', padding: '11px 14px', fontFamily: K.fontBody, fontSize: 13, fontWeight: 500, color: K.textBody };
                var open = rowMenuFor === d.dish_name;
                return (
                  <div className="dl-c-more" style={{ position: 'relative' }}>
                    <button onClick={function(e) { e.stopPropagation(); setRowMenuFor(open ? '' : d.dish_name); }}
                      title={T2('More actions')} className="dl-btn"
                      style={{ background: open ? K.idleBg : 'transparent', border: 0, cursor: 'pointer', padding: '5px 7px', color: K.textMuted, borderRadius: K.rSm, lineHeight: 1, display: 'inline-flex' }}><Icon name="more" size={18} strokeWidth={2} /></button>
                    {open && (
                      <>
                        <div onClick={function(e) { e.stopPropagation(); setRowMenuFor(''); }} style={{ position: 'fixed', inset: 0, zIndex: 998 }} />
                        <div onClick={function(e) { e.stopPropagation(); }}
                          style={{ position: 'absolute', right: 0, top: '100%', marginTop: 6, zIndex: 999, background: K.surface, border: '1px solid ' + K.line, borderRadius: K.rMd, boxShadow: K.shadowLift, minWidth: 190, overflow: 'hidden' }}>
                          <button className="dl-menu-item" onClick={function() { setRowMenuFor(''); setDetailFor(d.dish_name); }} style={{ ...menuItemStyle, borderTop: 0 }}><Icon name="note" size={15} strokeWidth={1.9} /> {T2('Edit mapping')}</button>
                          {d.is_active
                            ? <button className="dl-menu-item dl-menu-danger" onClick={function() { setRowMenuFor(''); handleDeactivate(d.dish_name); }} style={{ ...menuItemStyle, color: K.danger }}><Icon name="trash" size={15} strokeWidth={1.9} /> {T2('Deactivate')}</button>
                            : <button className="dl-menu-item dl-menu-ok" onClick={function() { setRowMenuFor(''); handleRestore(d.dish_name); }} style={{ ...menuItemStyle, color: K.ok }}><Icon name="undo" size={15} strokeWidth={1.9} /> {T2('Restore')}</button>}
                        </div>
                      </>
                    )}
                  </div>
                );
              })() : <div className="dl-c-more"></div>}
            </div>
          );
        })}
        </div>
        {/* /scrollable rows */}

        {filtered.length > 500 && (
          <div className="dl-tfoot" style={{ padding: '11px 18px', borderTop: '1px solid ' + K.lineSoft, background: K.surfaceAlt, textAlign: 'center', color: K.textFaint, fontSize: 12, flexShrink: 0 }}>
            {T2('Showing 500 of ')}{filtered.length}{T2('. Refine the filter or search to see more.')}
          </div>
        )}
      </div>

      {/* MERGE / RENAME MODAL */}
      {/* V74 — Duplicate finder modal */}
      {dedupOpen && (function(){
        var totalGroups = dedupClusters.length;
        // Scoped to the clusters THIS run actually found — dedupResolved/
        // dedupSkipped persist across reopens by design, so a stale entry
        // for a cluster that no longer exists (its dishes got merged away,
        // or the underlying data changed) must not inflate these counts.
        var resolvedCount = dedupClusters.filter(function(c){ return !!dedupResolved[clusterKey(c)]; }).length;
        var skippedCount = dedupClusters.filter(function(c){ return !!dedupSkipped[clusterKey(c)]; }).length;
        var remainingIdx = dedupClusters.map(function(_, i){ return i; })
          .filter(function(i){ var k = clusterKey(dedupClusters[i]); return !dedupResolved[k] && !dedupSkipped[k]; });
        var highIdx = remainingIdx.filter(function(i){ return dedupClusters[i].confidence === 'high'; });
        var medIdx  = remainingIdx.filter(function(i){ return dedupClusters[i].confidence === 'medium'; });
        var allDone = totalGroups > 0 && remainingIdx.length === 0;
        var nothingFound = totalGroups === 0;

        function renderCard(idx){
          var c = dedupClusters[idx];
          var key = clusterKey(c);
          var target = dedupTargets[key] || '';
          var saving = dedupSavingIdx === idx;
          var disabled = dedupSavingIdx != null && !saving;
          var sortedDishes = c.dishes.slice().sort(function(a,b){ return (b.packages||[]).length - (a.packages||[]).length; });
          // Display only: an icon that says why the group was matched.
          var rsn = String(c.reason || '');
          var reasonIcon = rsn.indexOf('Hindi') >= 0 ? 'globe' : rsn.indexOf('reordered') >= 0 ? 'shuffle' : rsn.indexOf('letters') >= 0 ? 'pencil' : 'copy';
          var hiTone = c.confidence === 'medium' ? TONES.warn : TONES.brand;
          return (
            <div key={idx} className="dl-ddcard" style={{ border: '1px solid ' + K.line, borderRadius: 16, padding: '14px 16px', marginBottom: 12, backgroundColor: K.surface, boxShadow: '0 1px 2px rgba(17,28,51,.05)' }}>
              <div className="dl-ddhead" style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <span className="dl-ddhead-ico" aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 9, background: hiTone.bg, color: hiTone.fg, border: '1px solid ' + hiTone.border, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name={reasonIcon} size={15} strokeWidth={1.9} />
                </span>
                <div style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 650, color: K.text, textTransform: 'none', lineHeight: 1.3 }}>
                  {c.reason}
                </div>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: K.textMuted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{sortedDishes.length} {T2('dishes')}</span>
              </div>
              {/* One bordered list, rows split by hairlines (was a gap-separated
                  stack of boxed rows - same radio, badges and counts). */}
              <div className="dl-ddlist" style={{ display: 'flex', flexDirection: 'column', border: '1px solid ' + K.line, borderRadius: 12, overflow: 'hidden' }}>
                {sortedDishes.map(function(d, di){
                  var isT = d.dish_name === target;
                  var uses = (d.packages || []).length;
                  var tk = d.type === 'inv' ? 'teal' : d.type === 'sop' ? 'ok' : d.type === 'nosop' ? 'idle' : 'danger';
                  var tt = TONES[tk];
                  var typeLbl = d.type === 'inv' ? 'INV' : d.type === 'sop' ? 'SOP' : d.type === 'nosop' ? 'NONE' : 'UNMAPPED';
                  return (
                    <label key={d.dish_name} className={(isT ? 'dl-ddr-on ' : 'dl-dd-row ') + 'dl-ddr'}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 14px', minHeight: 50, boxSizing: 'border-box', background: isT ? K.brandBg : K.surface, borderTop: di > 0 ? '1px solid ' + K.lineSoft : 0, boxShadow: isT ? 'inset 3px 0 0 ' + K.brand : 'none', cursor: disabled ? 'not-allowed' : 'pointer' }}>
                      <input type="radio" name={'dedup-target-' + idx} checked={isT}
                        disabled={disabled || saving}
                        onChange={function(){ pickDedupTarget(key, d.dish_name); }} className="dl-ddr-radio"
                        style={{ margin: 0, width: 17, height: 17, accentColor: K.brand, cursor: disabled ? 'not-allowed' : 'pointer', flexShrink: 0 }} />
                      <span className="dl-ddr-name" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                        <span style={{ fontSize: 14, fontWeight: isT ? 700 : 600, color: K.text, lineHeight: 1.3 }}>{d.dish_name}</span>
                        {d.hindi && <span style={{ fontSize: 12, color: K.textMuted, lineHeight: 1.3 }}>{d.hindi}</span>}
                      </span>
                      {isT && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', padding: '3px 9px 3px 7px', borderRadius: K.rPill, background: K.brand, color: '#fff' }}><Icon name="check" size={11} strokeWidth={2.6} />{T2('Keep')}</span>}
                      <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.3, padding: '3px 9px', borderRadius: K.rPill, background: tt.bg, color: tt.fg, border: '1px solid ' + tt.border }}>{typeLbl}</span>
                      <span className="dl-ddr-uses" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 5, fontSize: 12, fontWeight: 600, color: uses === 0 ? K.textFaint : K.textBody, minWidth: 70, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        <Icon name="box" size={13} strokeWidth={1.8} />
                        {uses === 0 ? T2('unused') : uses + ' ' + T2('pkg' + (uses === 1 ? '' : 's'))}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="dl-ddact" style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 12 }}>
                <button onClick={function(){ skipDedupCluster(key); }} disabled={saving || disabled} className="dl-btn"
                  style={{ ...btnGhost, padding: '8px 16px', fontSize: 13, cursor: (saving || disabled) ? 'not-allowed' : 'pointer', opacity: (saving || disabled) ? 0.5 : 1 }}>
                  {T2('Skip')}
                </button>
                <button onClick={function(){ mergeDedupCluster(idx); }} disabled={saving || disabled || !target} className="dl-btn dl-btn-brand dl-ddmerge"
                  style={{ ...btnGhost, padding: '8px 16px', fontSize: 13, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#fff', boxShadow: '0 2px 8px rgba(28,61,43,.20)', cursor: (saving || disabled || !target) ? 'not-allowed' : 'pointer', opacity: (saving || disabled || !target) ? 0.5 : 1 }}>
                  <Icon name="layers" size={14} strokeWidth={1.9} />
                  <span className="dl-ddmerge-t">{saving ? T2('Merging…') : T2('Merge into "') + target + '"'}</span>
                </button>
              </div>
            </div>
          );
        }

        // One count in the summary strip: coloured dot, number, label.
        function statPill(label, n, color) {
          return (
            <span className="dl-ddstat" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, whiteSpace: 'nowrap' }}>
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
              <span className="dl-ddstat-n" style={{ fontSize: 15, fontWeight: 800, color: K.text, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>{n}</span>
              <span className="dl-ddstat-l" style={{ fontSize: 12.5, fontWeight: 600, color: K.textMuted, lineHeight: 1 }}>{label}</span>
            </span>
          );
        }
        function groupHead(label, n, toneKey) {
          var t = TONES[toneKey];
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '4px 12px', borderRadius: K.rPill, background: t.bg, border: '1px solid ' + t.border, color: t.fg, fontSize: 12, fontWeight: 800, flexShrink: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.fg }} />
                {label} ({n})
              </div>
              <span aria-hidden="true" style={{ flex: 1, height: 1, background: t.border }} />
            </div>
          );
        }
        var doneCount = resolvedCount + skippedCount;
        var pct = totalGroups ? Math.round(doneCount / totalGroups * 100) : 0;

        return (
          <div onClick={closeDedup} className="dl-mscrim"
            style={{ position: 'fixed', inset: 0, background: K.modalScrim, zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
            <div onClick={function(e){ e.stopPropagation(); }} className="dl-mcard"
              style={{ background: K.modalBg, border: '1px solid ' + K.modalLine, borderRadius: K.modalRadius, fontFamily: K.fontBody, maxWidth: 940, width: '100%', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: K.shadowLift }}>
              <ModalWatermark />
              {/* Header */}
              <div className="dl-mhead" style={{ padding: '22px 28px 16px', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                    <span className="dl-mico" style={{ width: 42, height: 42, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Icon name="search" size={19} strokeWidth={1.9} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="dl-mtitle" style={{ ...KT.sectionHead, fontSize: 26, color: K.text }}>{T2('Find duplicates')}</div>
                      <div className="dl-msub" style={{ fontSize: 13.5, color: K.textMuted, marginTop: 3 }}>{T2('Pick the name to keep. The other dishes in the group get merged into it.')}</div>
                    </div>
                  </div>
                  <button onClick={closeDedup} disabled={dedupSavingIdx != null} className="dl-btn" aria-label={T2('Close')}
                    style={{ width: 38, height: 38, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: dedupSavingIdx != null ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}>
                    <Icon name="close" size={17} strokeWidth={2} />
                  </button>
                </div>
                {/* Summary strip: the 4 counts on one line, "x/y reviewed · %" at
                    the right, and one bar split into merged (green) and skipped
                    (amber). Replaces 4 coloured tiles + a separate bar. */}
                <div className="dl-ddsum" style={{ marginTop: 16, padding: '11px 14px 12px', borderRadius: 14, background: K.surface, border: '1px solid ' + K.line }}>
                  <div className="dl-ddsum-top" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                    <div className="dl-ddstats" style={{ display: 'flex', alignItems: 'center', gap: '6px 20px', flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
                      {statPill(T2('groups found'), totalGroups, K.textFaint)}
                      {statPill(T2('resolved'), resolvedCount, K.ok)}
                      {statPill(T2('skipped'), skippedCount, K.warn)}
                      {statPill(T2('remaining'), remainingIdx.length, K.brand)}
                    </div>
                    {totalGroups > 0 && (
                      <span className="dl-ddpct" style={{ fontSize: 12.5, fontWeight: 600, color: K.textMuted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {doneCount}/{totalGroups} {T2('reviewed')} · <b style={{ color: K.text, fontWeight: 800 }}>{pct}%</b>
                      </span>
                    )}
                  </div>
                  {totalGroups > 0 && (
                    <div className="dl-ddprog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={T2('Reviewed')}
                      style={{ display: 'flex', gap: 2, height: 6, marginTop: 10, borderRadius: 6, background: K.idleBg, overflow: 'hidden' }}>
                      {resolvedCount > 0 && <span style={{ width: (resolvedCount / totalGroups * 100) + '%', background: K.ok, transition: 'width .3s ease' }} />}
                      {skippedCount > 0 && <span style={{ width: (skippedCount / totalGroups * 100) + '%', background: K.warn, transition: 'width .3s ease' }} />}
                    </div>
                  )}
                </div>
              </div>

              {/* Body */}
              <div className="dl-scroll dl-mbody" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 28px 6px', borderTop: '1px solid ' + K.modalLine, background: 'rgba(241,247,243,.55)' }}>
                {nothingFound && (
                  <div style={{ textAlign: 'center', padding: '50px 20px', color: K.textMuted, fontSize: 14 }}>
                    {T2('No duplicate candidates found in the current dish list.')}
                  </div>
                )}
                {allDone && (
                  <div style={{ textAlign: 'center', padding: '44px 20px' }}>
                    <div style={{ width: 64, height: 64, borderRadius: '50%', background: K.okBg, color: K.ok, border: '1px solid ' + K.okBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
                      <Icon name="check" size={30} strokeWidth={2.2} />
                    </div>
                    <div style={{ ...KT.sectionHead, fontSize: 26, color: K.text, marginBottom: 6 }}>{T2('All done')}</div>
                    <div style={{ fontSize: 14, color: K.textMuted }}>
                      {resolvedCount} {T2('merged')} · {skippedCount} {T2('skipped (not duplicates)')}
                    </div>
                  </div>
                )}
                {!allDone && highIdx.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    {groupHead(T2('High confidence'), highIdx.length, 'ok')}
                    {highIdx.map(renderCard)}
                  </div>
                )}
                {!allDone && medIdx.length > 0 && (
                  <div>
                    {groupHead(T2('Medium confidence'), medIdx.length, 'warn')}
                    {medIdx.map(renderCard)}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="dl-mfoot" style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, padding: '12px 28px 16px', borderTop: '1px solid ' + K.modalLine, flexShrink: 0 }}>
                <button onClick={closeDedup} disabled={dedupSavingIdx != null} className="dl-btn dl-btn-brand"
                  style={{ ...btnGhost, padding: '10px 24px', fontSize: 13.5, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#fff', boxShadow: '0 4px 12px rgba(28,61,43,.22)', cursor: dedupSavingIdx != null ? 'not-allowed' : 'pointer' }}>
                  {T2('Close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {newDishOpen && (
        <div onClick={function() { setNewDishOpen(false); }} className="dl-mscrim"
          style={{ position: 'fixed', inset: 0, background: K.modalScrim, zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }} className="dl-mcard dl-mcard-pad"
            style={{ background: K.modalBg, border: '1px solid ' + K.modalLine, borderRadius: K.modalRadius, padding: '28px 30px 24px', fontFamily: K.fontBody, maxWidth: 520, width: '100%', boxShadow: K.shadowLift }}>
            <ModalWatermark />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span className="dl-mico" style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name="plus" size={21} strokeWidth={2.1} />
                </span>
                <div>
                  <div className="dl-mtitle" style={{ ...KT.sectionHead, fontSize: 26, color: K.text }}>{T2('New dish')}</div>
                  <div className="dl-msub" style={{ fontSize: 13.5, color: K.textMuted, marginTop: 2 }}>{T2('Add a dish to the library.')}</div>
                </div>
              </div>
              <button onClick={function() { setNewDishOpen(false); }} className="dl-btn" aria-label={T2('Close')}
                style={{ width: 38, height: 38, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}>
                <Icon name="close" size={17} strokeWidth={2} />
              </button>
            </div>
            <label style={{ ...KT.label, display: 'block', color: K.textMuted, marginBottom: 8 }}>{T2('New dish name:')}</label>
            <input autoFocus value={newDishName} onChange={function(e) { setNewDishName(e.target.value); }}
              onKeyDown={function(e) {
                if (e.key === 'Enter') { e.preventDefault(); submitNewDish(); }
                else if (e.key === 'Escape') { e.stopPropagation(); setNewDishOpen(false); }
              }}
              className="dl-search" placeholder={T2('e.g. Paneer Butter Masala')}
              style={{ width: '100%', height: 48, padding: '0 16px', borderRadius: K.rMd, border: '1px solid ' + K.lineStrong, background: K.surface, fontFamily: K.fontBody, fontSize: 15, color: K.text, boxSizing: 'border-box' }} />
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: K.textMuted, marginTop: 10 }}>
              {T2('If a retired dish with this exact name already exists, it will be restored instead.')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
              <button onClick={function() { setNewDishOpen(false); }} className="dl-btn"
                style={{ ...btnGhost, padding: '12px 22px', fontSize: 14, cursor: 'pointer' }}>{T2('Cancel')}</button>
              <button onClick={submitNewDish} disabled={!newDishName.trim() || creating} className="dl-btn dl-btn-brand"
                style={{ ...btnGhost, padding: '12px 24px', fontSize: 14, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#fff', boxShadow: '0 4px 12px rgba(28,61,43,.22)', cursor: (!newDishName.trim() || creating) ? 'not-allowed' : 'pointer', opacity: (!newDishName.trim() || creating) ? 0.5 : 1 }}>
                <Icon name="plus" size={15} strokeWidth={2.2} /> {T2('Add dish')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename / merge selected dishes. Same handlers and copy as before; the
          look now matches the app's other dialogs (icon header, round close,
          readable 13-15px text) - it was the one dialog still at 11-12px. */}
      {mergeOpen && (
        <div onClick={closeMerge} className="dl-mscrim"
          style={{ position: 'fixed', inset: 0, background: K.modalScrim, zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={function(e) { e.stopPropagation(); }} className="dl-mcard dl-mcard-pad"
            style={{ background: K.modalBg, border: '1px solid ' + K.modalLine, borderRadius: K.modalRadius, padding: '28px 30px 24px', fontFamily: K.fontBody, maxWidth: 540, width: '100%', maxHeight: '90vh', overflow: 'auto', boxShadow: K.shadowLift, boxSizing: 'border-box' }}>
            <ModalWatermark />
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                <span className="dl-mico" style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name={selectedCount === 1 ? 'pencil' : 'layers'} size={21} strokeWidth={1.9} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="dl-mtitle" style={{ ...KT.sectionHead, fontSize: 26, color: K.text }}>
                    {selectedCount === 1 ? T2('Rename dish') : T2('Merge ') + selectedCount + T2(' dishes')}
                  </div>
                  <div className="dl-msub" style={{ fontSize: 13.5, lineHeight: 1.45, color: K.textMuted, marginTop: 3 }}>
                    {T2('The target name replaces the others in every menu package.')}
                  </div>
                </div>
              </div>
              <button onClick={closeMerge} disabled={mergeSaving} className="dl-btn" aria-label={T2('Close')}
                style={{ width: 38, height: 38, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: mergeSaving ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}>
                <Icon name="close" size={17} strokeWidth={2} />
              </button>
            </div>

            {/* Selected dishes list — click to make target */}
            <div style={{ ...KT.label, color: K.textMuted, marginBottom: 10 }}>{T2('Selected — click one to make it the target')}</div>
            <div className="dl-scroll" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20, maxHeight: 150, overflowY: 'auto' }}>
              {selectedNames.slice().sort().map(function(n) {
                var isT = n === mergeTarget;
                return (
                  <button key={n} onClick={function() { setMergeTarget(n); }} disabled={mergeSaving} className="dl-chip"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 15px', borderRadius: K.rPill, fontFamily: K.fontBody, fontSize: 13.5, lineHeight: 1.2, textAlign: 'left', cursor: mergeSaving ? 'not-allowed' : 'pointer',
                      background: isT ? K.brand : K.surface, color: isT ? '#fff' : K.textBody,
                      border: '1px solid ' + (isT ? K.brand : K.lineStrong), fontWeight: isT ? 700 : 500, boxShadow: isT ? '0 4px 12px rgba(28,61,43,.18)' : 'none' }}>
                    {isT ? <Icon name="check" size={14} strokeWidth={2.6} /> : null}{n}
                  </button>
                );
              })}
            </div>

            {/* Custom target name */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ ...KT.label, color: K.textMuted, marginBottom: 8 }}>{T2('Or type a new target name')}</div>
              <input value={mergeTarget} onChange={function(e) { setMergeTarget(e.target.value); }} disabled={mergeSaving}
                placeholder={T2('Target dish name…')} className="dl-search"
                style={{ width: '100%', height: 48, padding: '0 16px', borderRadius: K.rMd, border: '1px solid ' + K.lineStrong, background: K.surface, fontFamily: K.fontBody, fontSize: 15, color: K.text, boxSizing: 'border-box' }} />
            </div>

            {/* Warning */}
            <div style={{ padding: '14px 16px', background: K.warnBg, border: '1px solid ' + K.warnBorder, borderRadius: K.rMd, fontSize: 13.5, color: K.text, marginBottom: 22, lineHeight: 1.6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: K.warn, marginBottom: 6 }}><Icon name="alert" size={16} strokeWidth={2} /> {T2('What this does')}</div>
              • {T2('Replaces the merged name(s) in every menu package that uses them')}<br/>
              • {T2('Deletes the merged dish(es) from the library')}<br/>
              • {T2('Drops the merged dishes\' own Hindi / SOP / Inventory mappings — the target\'s are kept')}
            </div>

            {/* Actions */}
            <div className="dl-macts" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 16, borderTop: '1px solid ' + K.modalLine }}>
              <button onClick={closeMerge} disabled={mergeSaving} className="dl-btn"
                style={{ ...btnGhost, padding: '12px 22px', fontSize: 14, cursor: mergeSaving ? 'not-allowed' : 'pointer' }}>
                {T2('Cancel')}
              </button>
              <button onClick={confirmMerge} disabled={mergeSaving || !mergeTarget.trim()} className="dl-btn dl-btn-brand"
                style={{ ...btnGhost, padding: '12px 24px', fontSize: 14, fontWeight: 700, background: K.brand, border: '1px solid transparent', color: '#fff', boxShadow: '0 4px 12px rgba(28,61,43,.22)', cursor: (mergeSaving || !mergeTarget.trim()) ? 'not-allowed' : 'pointer', opacity: (mergeSaving || !mergeTarget.trim()) ? 0.5 : 1 }}>
                <Icon name={selectedCount === 1 ? 'pencil' : 'layers'} size={15} strokeWidth={2} />
                {mergeSaving ? T2('Working…') : (selectedCount === 1 ? T2('Rename') : T2('Merge'))}
              </button>
            </div>
          </div>
        </div>
      )}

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
      {/* DETAIL MODAL — extracted to shared DishMappingModal (V66) */}
      <DishMappingModal
        dishName={detailFor}
        lang={lang}
        currentUser={currentUser}
        editOverride={props.editOverride}
        onClose={function() { setDetailFor(''); }}
        onChange={function() { setLocalBump(function(n) { return n + 1; }); }}
        onJumpToPackage={onJumpToPackage}
        allowDeactivate={true}
      />

      </>}
    </div>
  );
}

export default DishLibrary;
export { DishLibrary };