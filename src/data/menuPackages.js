// Ambria FnB — Menu Packages
// ALL MENU PACKAGE DATA NOW LIVES IN SUPABASE — this file provides empty shell + hydration
import { supabase } from '../lib/supabase.js';

// ─── AMBRIA MENU PACKAGES ─────────────────────────────────────────
// Hydrated from Supabase `menu_packages` table on boot via hydrateMenuPackages()
let MENU_PACKAGES = {};

let MENU_PACKAGE_NAMES = [];
let DISH_GROUPS = {};

// V74 — Section overlay is the primary source of section structure for
// package editing (id, name, sop_category, ordered dishes). Hydrated on boot
// via hydrateMenuPackageSections from menu_packages.sections JSONB column, and
// kept fresh mid-session by setPackageSections after per-package saves and by
// refreshMenuPackages after any package write. Before V74 this map was empty
// on boot, so getSectionsForPackage silently fell back to synthesizing sections
// from the flat dishes[] — which erased empty sections and any custom naming
// or ordering on refresh.
let MENU_PACKAGE_SECTIONS = {};

// V70: side-channel for package metadata beyond dishes[]
// Shape: { [pkgName]: { tier: 'luxury'|'magnum'|null, id: string|null } }
let MENU_PACKAGE_META = {};

// Per-package override of dishes_master.no_auto_select / dish_catalogue_sections.no_auto_select
// (both catalogue-wide). A dish that's "pick 1 of a few" in one package can
// be a plain auto-add in another, so this lets one package override the
// catalogue default for specific dishes without changing it everywhere else.
// Shape: { [pkgName]: { [dishName]: true | false } } — true = never
// auto-select here regardless of the catalogue default, false = always
// auto-select here regardless of the catalogue default, absent = fall back
// to the catalogue default. Hydrated from menu_packages.no_auto_select_overrides.
let MENU_PACKAGE_NO_AUTO_OVERRIDES = {};

// Per-package override of dishes_master.alt_group (catalogue-wide). A dish
// tagged as part of a choice-group in one package may be a plain standalone
// dish in another, so this lets one package override the catalogue tag for
// specific dishes without changing it everywhere else.
// Shape: { [pkgName]: { [dishName]: altGroupTag } } — altGroupTag is the
// override's effective alt_group for this package ('' = explicitly no group
// here, even if the catalogue default has one); absent = fall back to the
// catalogue default. Hydrated from menu_packages.alt_group_overrides.
let MENU_PACKAGE_ALT_GROUP_OVERRIDES = {};

// Per-package lock state — a locked package's own definition (dishes,
// sections, pricing) can't be edited until unlocked with the shared
// package_unlock_code (Access Manager's Security card, app_settings table —
// same pattern as the existing FP re-open code). Deliberately does NOT
// affect any event/proposal already built from this package — those stay
// editable in their own Menu Builder regardless; locking only freezes the
// template itself. Shape: { [pkgName]: { locked, locked_by, locked_at } }.
// Hydrated on boot via hydrateMenuPackageLocks(cfg.menuPackageLocks), kept
// fresh by refreshMenuPackages() and by setPackageLock's own write below.
let MENU_PACKAGE_LOCKS = {};

function hydrateMenuPackageLocks(locksMap) {
  if (!locksMap || typeof locksMap !== 'object') return;
  Object.keys(MENU_PACKAGE_LOCKS).forEach(k => delete MENU_PACKAGE_LOCKS[k]);
  Object.assign(MENU_PACKAGE_LOCKS, locksMap);
  notifyMenuPackagesRefreshed();
}

function getPackageLock(pkgName) {
  return (pkgName && MENU_PACKAGE_LOCKS[pkgName]) || { locked: false, locked_by: null, locked_at: null };
}

// locked: true to lock, false to unlock. lockedByName is recorded only when
// locking (who froze it) — unlocking clears it rather than attributing the
// unlock, since the unlock code is shared/admin-wide, not personal.
async function setPackageLock(pkgName, locked, lockedByName) {
  if (!pkgName) return;
  var patch = locked
    ? { locked: true, locked_by: lockedByName || null, locked_at: new Date().toISOString() }
    : { locked: false, locked_by: null, locked_at: null };
  var res = await supabase.from('menu_packages').update(patch).eq('name', pkgName);
  if (res.error) throw res.error;
  var wholeMap = Object.assign({}, MENU_PACKAGE_LOCKS);
  wholeMap[pkgName] = patch;
  hydrateMenuPackageLocks(wholeMap);
}

// True from the first real hydrateMenuPackageSections() call onward (boot's
// own call included) — lets a consumer tell "this package genuinely has no
// custom sections" apart from "sections haven't loaded yet", which an empty
// MENU_PACKAGE_SECTIONS[pkgName] can't distinguish on its own. A screen that
// renders before boot hydration finishes already re-renders correctly once
// the 'ambria:menu-packages-refreshed' event fires (see notifyMenuPackagesRefreshed) —
// but a fast-enough reload/navigation can still catch and SCREENSHOT the
// one-render-wide wrong-fallback window before that correction lands. This
// flag lets a consumer skip rendering the fallback at all during that
// window (show a brief loading state instead) rather than flash the wrong
// grouping before self-correcting.
let menuPackageSectionsHydrated = false;
function isMenuPackageSectionsHydrated() { return menuPackageSectionsHydrated; }

// Every consumer of MENU_PACKAGES/MENU_PACKAGE_SECTIONS reads these mutable
// module-level objects straight off the import binding at render time rather
// than via React state, so mutating them in place is silent to React -- the
// four screens that need to re-render when a package's dishes/sections
// actually change (EventMenuBuilderView, MenuEditor, MenuPackagesView,
// MenuBuilderView) all listen for this one event to force that re-render.
// This used to only fire from refreshMenuPackages() (the "Packages" tab's own
// save path), so App.jsx's BOOT hydration of the exact same objects
// (hydrateMenuPackages/hydrateMenuPackageSections called straight from
// loadAllConfig(), with no event after) never told anyone -- a screen that
// happened to render before that boot promise resolved (this app paints
// immediately and hydrates progressively, it doesn't gate on a loading
// screen) was stuck reading the pre-hydration empty object, with nothing to
// prompt it to look again, until some unrelated re-render happened to
// re-evaluate it. A package's own sections (e.g. a custom "European
// Desserts" section) would then intermittently fall back to the generic
// SOP-category grouping instead of the package's real section list -- "the
// package keeps changing" / dishes "getting hidden". Firing it from inside
// the hydrate functions themselves means every caller, boot included, is
// covered automatically.
function notifyMenuPackagesRefreshed() {
  try { window.dispatchEvent(new Event('ambria:menu-packages-refreshed')); } catch(e) {}
}

function hydrateMenuPackages(pkgMap, groups, meta) {
  if (pkgMap && typeof pkgMap === 'object' && Object.keys(pkgMap).length > 0) {
    Object.keys(MENU_PACKAGES).forEach(k => delete MENU_PACKAGES[k]);
    Object.assign(MENU_PACKAGES, pkgMap);
    MENU_PACKAGE_NAMES = Object.keys(MENU_PACKAGES);
    notifyMenuPackagesRefreshed();
  }
  if (groups && typeof groups === 'object') {
    Object.keys(DISH_GROUPS).forEach(k => delete DISH_GROUPS[k]);
    Object.assign(DISH_GROUPS, groups);
  }
  if (meta && typeof meta === 'object') {
    Object.keys(MENU_PACKAGE_META).forEach(k => delete MENU_PACKAGE_META[k]);
    Object.assign(MENU_PACKAGE_META, meta);
  }
}

// V74 — Populate MENU_PACKAGE_SECTIONS from a { [pkgName]: sectionsArray } map.
// Overwrites the entire map (last write wins).
function hydrateMenuPackageSections(sectionsMap) {
  if (!sectionsMap || typeof sectionsMap !== 'object') return;
  Object.keys(MENU_PACKAGE_SECTIONS).forEach(k => delete MENU_PACKAGE_SECTIONS[k]);
  Object.assign(MENU_PACKAGE_SECTIONS, sectionsMap);
  menuPackageSectionsHydrated = true;
  notifyMenuPackagesRefreshed();
}

// Populate MENU_PACKAGE_NO_AUTO_OVERRIDES from a { [pkgName]: { [dishName]: bool } }
// map. Overwrites the entire map (last write wins) — same pattern as the
// sections overlay above.
function hydrateMenuPackageNoAutoOverrides(overridesMap) {
  if (!overridesMap || typeof overridesMap !== 'object') return;
  Object.keys(MENU_PACKAGE_NO_AUTO_OVERRIDES).forEach(k => delete MENU_PACKAGE_NO_AUTO_OVERRIDES[k]);
  Object.assign(MENU_PACKAGE_NO_AUTO_OVERRIDES, overridesMap);
  notifyMenuPackagesRefreshed();
}

// undefined = no override set for this dish in this package (caller should
// fall back to the catalogue default); true/false = the package's explicit
// override, which wins outright over the catalogue default either way.
function getNoAutoSelectOverride(pkgName, dishName) {
  var m = pkgName && MENU_PACKAGE_NO_AUTO_OVERRIDES[pkgName];
  if (!m || !Object.prototype.hasOwnProperty.call(m, dishName)) return undefined;
  return !!m[dishName];
}

// value: true (never auto-select here) | false (always auto-select here) |
// null (clear the override, fall back to the catalogue default).
async function setNoAutoSelectOverride(pkgName, dishName, value) {
  if (!pkgName || !dishName) return;
  var current = MENU_PACKAGE_NO_AUTO_OVERRIDES[pkgName] || {};
  var next = Object.assign({}, current);
  if (value === null) { delete next[dishName]; } else { next[dishName] = !!value; }
  var res = await supabase.from('menu_packages').update({ no_auto_select_overrides: next }).eq('name', pkgName);
  if (res.error) throw res.error;
  var wholeMap = Object.assign({}, MENU_PACKAGE_NO_AUTO_OVERRIDES);
  wholeMap[pkgName] = next;
  hydrateMenuPackageNoAutoOverrides(wholeMap);
}

// Populate MENU_PACKAGE_ALT_GROUP_OVERRIDES from a { [pkgName]: { [dishName]: tag } }
// map. Overwrites the entire map (last write wins) — same pattern as the
// no-auto-select overlay above.
function hydrateMenuPackageAltGroupOverrides(overridesMap) {
  if (!overridesMap || typeof overridesMap !== 'object') return;
  Object.keys(MENU_PACKAGE_ALT_GROUP_OVERRIDES).forEach(k => delete MENU_PACKAGE_ALT_GROUP_OVERRIDES[k]);
  Object.assign(MENU_PACKAGE_ALT_GROUP_OVERRIDES, overridesMap);
  notifyMenuPackagesRefreshed();
}

// undefined = no override set for this dish in this package (caller should
// fall back to the catalogue default alt_group); string (possibly '') = the
// package's explicit override, which wins outright over the catalogue
// default either way ('' = explicitly no group in this package).
function getAltGroupOverride(pkgName, dishName) {
  var m = pkgName && MENU_PACKAGE_ALT_GROUP_OVERRIDES[pkgName];
  if (!m || !Object.prototype.hasOwnProperty.call(m, dishName)) return undefined;
  return m[dishName] || '';
}

// value: string (the override tag, '' = explicitly no group here) | null
// (clear the override, fall back to the catalogue default).
async function setAltGroupOverride(pkgName, dishName, value) {
  if (!pkgName || !dishName) return;
  var current = MENU_PACKAGE_ALT_GROUP_OVERRIDES[pkgName] || {};
  var next = Object.assign({}, current);
  if (value === null) { delete next[dishName]; } else { next[dishName] = value; }
  var res = await supabase.from('menu_packages').update({ alt_group_overrides: next }).eq('name', pkgName);
  if (res.error) throw res.error;
  var wholeMap = Object.assign({}, MENU_PACKAGE_ALT_GROUP_OVERRIDES);
  wholeMap[pkgName] = next;
  hydrateMenuPackageAltGroupOverrides(wholeMap);
}

// V74 — Re-fetch menu_packages from Supabase and re-hydrate the in-memory maps
// including the sections overlay — hydrateMenuPackages/hydrateMenuPackageSections
// each fire 'ambria:menu-packages-refreshed' on window themselves so React
// consumers re-render. Safe to call after any menu_packages write
// (save/create/duplicate/delete/CSV import).
async function refreshMenuPackages() {
  try {
    const res = await supabase.from('menu_packages').select('*');
    if (res.error) { console.warn('[menuPackages] refresh failed:', res.error); return false; }
    const rows = (res.data || []).filter(r => r.is_active !== false)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const pkgMap = {};
    const groups = {};
    const meta   = {};
    const sections = {};
    const noAutoOverrides = {};
    const altGroupOverrides = {};
    const locks = {};
    rows.forEach(r => {
      pkgMap[r.name] = typeof r.dishes === 'string' ? JSON.parse(r.dishes || '[]') : (r.dishes || []);
      groups[r.name] = typeof r.dish_groups === 'string' ? JSON.parse(r.dish_groups || '{}') : (r.dish_groups || {});
      meta[r.name]   = { tier: r.tier || null, id: r.id || null };
      locks[r.name]  = { locked: !!r.locked, locked_by: r.locked_by || null, locked_at: r.locked_at || null };
      if (r.sections != null) {
        try {
          sections[r.name] = typeof r.sections === 'string' ? JSON.parse(r.sections) : r.sections;
        } catch(e) { console.warn('[menuPackages] sections parse failed for', r.name, e); }
      }
      if (r.no_auto_select_overrides != null) {
        try {
          noAutoOverrides[r.name] = typeof r.no_auto_select_overrides === 'string' ? JSON.parse(r.no_auto_select_overrides) : r.no_auto_select_overrides;
        } catch(e) { console.warn('[menuPackages] no_auto_select_overrides parse failed for', r.name, e); }
      }
      if (r.alt_group_overrides != null) {
        try {
          altGroupOverrides[r.name] = typeof r.alt_group_overrides === 'string' ? JSON.parse(r.alt_group_overrides) : r.alt_group_overrides;
        } catch(e) { console.warn('[menuPackages] alt_group_overrides parse failed for', r.name, e); }
      }
    });
    hydrateMenuPackages(pkgMap, groups, meta);
    hydrateMenuPackageSections(sections);
    hydrateMenuPackageNoAutoOverrides(noAutoOverrides);
    hydrateMenuPackageAltGroupOverrides(altGroupOverrides);
    hydrateMenuPackageLocks(locks);
    return true;
  } catch (e) {
    console.warn('[menuPackages] refresh err:', e);
    return false;
  }
}

// Build Menu edits used to clear an event's menuPackage entirely (see
// MenuPackagesView.jsx's commitMenu), so a "Luxury Veg" function that had a
// couple of dishes swapped showed as a generic "Custom" everywhere — Dashboard,
// Dept Ops, Transport — losing the one thing that told kitchen which base
// menu (and section grouping) they were actually meant to cook. commitMenu no
// longer clears it; this derives a display label at read time instead of
// persisting one, so it stays correct even if the package's own dish list
// changes later.
function describeEventMenu(ev) {
  if (!ev || !ev.menuPackage) return 'Custom';
  const pkgDishes = MENU_PACKAGES[ev.menuPackage];
  if (!pkgDishes) return ev.menuPackage; // package renamed/removed since — show the name as-is
  const menu = Array.isArray(ev.menu) ? ev.menu : [];
  // LMS events keep menu:[] while nothing has ever been touched (see App.jsx's
  // isAutoResolved) — the dish list is the package's own, unmodified.
  if (menu.length === 0) return ev.menuPackage;
  const pkgSet = new Set(pkgDishes);
  const menuSet = new Set(menu);
  const added = menu.some(d => !pkgSet.has(d));
  const removed = pkgDishes.some(d => !menuSet.has(d));
  if (!added && !removed) return ev.menuPackage;
  if (added && !removed) return ev.menuPackage + ' + Addons';
  return ev.menuPackage + ' + Swaps';
}

export {
  MENU_PACKAGES,
  MENU_PACKAGE_NAMES,
  DISH_GROUPS,
  MENU_PACKAGE_SECTIONS,
  MENU_PACKAGE_META,
  MENU_PACKAGE_NO_AUTO_OVERRIDES,
  MENU_PACKAGE_ALT_GROUP_OVERRIDES,
  MENU_PACKAGE_LOCKS,
  hydrateMenuPackages,
  hydrateMenuPackageSections,
  hydrateMenuPackageNoAutoOverrides,
  hydrateMenuPackageAltGroupOverrides,
  hydrateMenuPackageLocks,
  getNoAutoSelectOverride,
  setNoAutoSelectOverride,
  getAltGroupOverride,
  setAltGroupOverride,
  getPackageLock,
  setPackageLock,
  isMenuPackageSectionsHydrated,
  refreshMenuPackages,
  describeEventMenu
};