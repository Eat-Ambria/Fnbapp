// Ambria FnB — resolve an event's event_items into per-department dish-name
// lists. `event_items` is the single source of truth for every sales
// department (Kitchen, Beverage, Bakery, Fruits, Service, Crockery,
// Transport) — Kitchen Hub's `events.menu` flat array is only ever a
// Kitchen-dept MIRROR of it (see EventMenuBuilderView.jsx's
// mirrorKitchenMenu). Any non-Kitchen Ops screen (Beverages Ops, Fruits Ops,
// Bakery...) needs to read event_items directly, filtered to its own dept,
// the same way Kitchen Hub reads events.menu — not `events.menu` itself,
// which never carried those dishes to begin with.
//
// This mirrors EventMenuBuilderView.jsx's dept-resolution logic
// (allDishesByName / sectionSalesDeptMap / dishNameToPkgDept /
// sectionOverrideDept / effectiveDeptForDish) as a standalone async helper,
// since that logic otherwise only exists wired into that one component's
// React state.
import { supabase } from './supabase.js';
import { fetchAllRows } from './db.js';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS } from '../data/menuPackages.js';
import { getAllDishes } from '../data/recipeData.js';
import { DEFAULT_DEPT, pinnedDeptForDish } from '../data/salesConfig.js';
import { resolveDeptForOverrideTarget } from './sectionDept.js';
import { normalizeOverrideIds } from './catalogueSection.js';

// Keep in sync with EventMenuBuilderView.jsx's own copy — same rule:
// lowercase + strip punctuation + strip a trailing " menu" word + collapse all
// whitespace so "Multi-Cuisine Veg" (→ "multi cuisine veg") and "Multicuisine
// Veg" (→ "multicuisine veg") both normalize to the same "multicuisineveg".
function normalizePkgName(s) {
  var raw = (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return raw.replace(/\s+menu$/, '').replace(/\s+/g, '');
}
function resolvePkgName(raw) {
  if (!raw) return null;
  if (MENU_PACKAGES[raw]) return raw;
  const idx = {};
  Object.keys(MENU_PACKAGES).forEach(name => { idx[normalizePkgName(name)] = name; });
  return idx[normalizePkgName(raw)] || null;
}

// Per-event maps that feed resolveDeptForDish — computed once per event from
// shared (cross-event) lookups plus this one event's own package/overrides.
function buildEventDeptContext(event, sectionsArr) {
  const pkgName = resolvePkgName(event.menu_package || event.menuPackage);
  const pkgSecs = pkgName ? MENU_PACKAGE_SECTIONS[pkgName] : null;
  const dishNameToPkgDept = {};
  if (pkgSecs) {
    pkgSecs.forEach(sec => {
      const dept = sec.sales_dept || 'kit';
      (sec.dishes || []).forEach(name => { if (name) dishNameToPkgDept[name] = dept; });
      // A subsection can carry its own sales_dept (e.g. "Aerated Drinks"
      // routed to bev under a kit-dept "Beverages" parent) — fall back to
      // the parent's dept when it doesn't, same precedence as the live
      // builder's own dishNameToPkgDept (useMenuItemGrouping.js).
      (sec.subsections || []).forEach(sub => {
        const subDept = sub.sales_dept || dept;
        (sub.dishes || []).forEach(name => { if (name) dishNameToPkgDept[name] = subDept; });
      });
    });
  }
  const sectionOverrides = event.menu_section_overrides || {};
  const sectionOverrideDept = {};
  Object.keys(sectionOverrides).forEach(name => {
    // normalizeOverrideIds, not the raw value — a per-event exclusion marker
    // (catalogueSection.js's excludeMarkerFor) mixed into the same array
    // must not be mistaken for a genuine 2+-id additive array (which would
    // wrongly skip dept resolution) or fed to resolveDeptForOverrideTarget as
    // if it were a real placement id.
    const tagIds = normalizeOverrideIds(sectionOverrides[name]);
    // A 2+-id array is the newer, purely ADDITIVE multi-section shape (the
    // dish also prints/shows under an extra pill, display-only) — it must
    // never reroute a dish's real department here, same reasoning as
    // useMenuItemGrouping.js's own sectionOverrideDept.
    if (tagIds.length !== 1) return;
    const dept = resolveDeptForOverrideTarget(tagIds[0], pkgSecs, sectionsArr);
    if (dept) sectionOverrideDept[name] = dept;
  });
  return { dishNameToPkgDept, sectionOverrideDept };
}

// Exported so EventMenuBuilderView.jsx's own effectiveDeptForDish can delegate
// here instead of maintaining a hand-duplicated copy of this precedence chain —
// the two were identical today, but nothing enforced that, and the mirror-
// healing this file does (syncKitchenMenuMirror/syncAllKitchenMenuMirrors)
// would silently compute a different `kit` dish list than the live Items tab
// the next time either one drifted from the other.
export function resolveDeptForDish(name, ctx) {
  const { allDishesByName, sectionSalesDeptMap, metaDeptByName, dishNameToPkgDept, sectionOverrideDept } = ctx;
  const d = allDishesByName[name];
  const catalogueDept = d && d.section_id ? sectionSalesDeptMap[d.section_id] : null;
  return pinnedDeptForDish(name) || sectionOverrideDept[name] || dishNameToPkgDept[name] || catalogueDept || metaDeptByName[name] || DEFAULT_DEPT;
}

// Returns { kit:[names], bev:[names], bak:[names], frt:[names], svc:[names], crk:[names], trn:[names], kitchenTracked:[names] }
// `kitchenTracked` is NOT "dept resolved to kit" — sales_dept (the "Proposal
// builder tab" / Booked Function Items-tab dept a dish is filed under) only
// ever decides which Ops/proposal tab a dish shows under, never whether
// Kitchen actually tracks it. A dish Kitchen cooks (has a real SOP/recipe
// mapping, see getAllDishes' hasRecipe) belongs in Kitchen Tracking and
// events.menu regardless of which dept tab it's organized under elsewhere —
// e.g. a dessert filed under the Bakery tab for proposal/ordering purposes
// still has to show up in Kitchen's Event Day / Prep Day tabs if it's a
// Kitchen-cooked SOP item. The one deliberate exception: Beverage and Fruits
// already have their own dedicated Ops screens (unlike Bakery, which has
// none today), so a recipe-mapped drink or fruit prep (e.g. Shikanji) stays
// out of Kitchen Tracking the same way it always has — only Bakery actually
// needed this rule, not every non-Kitchen dept.
export async function getEventItemsByDept(event) {
  const out = { kit: [], bev: [], bak: [], frt: [], svc: [], crk: [], trn: [], kitchenTracked: [] };
  if (!event || !event.id) return out;

  // kitchen_tracking's per-function rows are keyed by this array's INDEX
  // (see EventDayTab.jsx/KitchenHub.jsx's dk(evId, idx)), so the order this
  // query returns directly decides which dish a tablet's recorded progress
  // belongs to. Without an explicit order, Postgres is free to return these
  // rows in a different order on every call even when nothing in event_items
  // actually changed — and since this function feeds events.menu (rewritten
  // on every app boot and every Planning/Items-tab open, see
  // syncKitchenMenuMirror below), that reordering silently reassigned a
  // dish's already-recorded steps/timestamps to whatever OTHER dish ended up
  // at its old index. `ordering` is the column every other screen that
  // assembles this same list already sorts by (dbConfig.js, MenuBuilderView,
  // EventMenuBuilderView) — this was the one place that didn't.
  const [itemsRes, sectionsRes, metaRes] = await Promise.all([
    supabase.from('event_items').select('dish_name').eq('event_id', event.id).order('ordering', { ascending: true }),
    supabase.from('dish_catalogue_sections').select('id, sales_dept, parent_section_id'),
    supabase.from('sales_items_meta').select('dish_name, sales_dept'),
  ]);
  const items = itemsRes.data || [];
  if (items.length === 0) {
    // event_items is only authoritative once the event has been opened in the
    // Items tab; until then events.menu is all there is. The Kitchen readers
    // now drop ice cream / tea / coffee, so those must land in Beverages here
    // or an untouched event would show them nowhere.
    let m = event.menu;
    if (typeof m === 'string' && m) { try { m = JSON.parse(m); } catch (e) { m = []; } }
    (Array.isArray(m) ? m : []).forEach(n => { if (pinnedDeptForDish(n)) out.bev.push(n); });
    return out;
  }

  const sectionsArr = sectionsRes.data || [];
  const sectionSalesDeptMap = {};
  sectionsArr.forEach(s => { sectionSalesDeptMap[s.id] = s.sales_dept || 'kit'; });

  const metaDeptByName = {};
  (metaRes.data || []).forEach(r => { metaDeptByName[r.dish_name] = r.sales_dept || DEFAULT_DEPT; });

  const allDishesByName = {};
  (getAllDishes({ includeInactive: true }) || []).forEach(d => { allDishesByName[d.dish_name] = d; });

  const { dishNameToPkgDept, sectionOverrideDept } = buildEventDeptContext(event, sectionsArr);
  const ctx = { allDishesByName, sectionSalesDeptMap, metaDeptByName, dishNameToPkgDept, sectionOverrideDept };

  items.forEach(it => {
    const dept = resolveDeptForDish(it.dish_name, ctx);
    if (!out[dept]) out[dept] = [];
    out[dept].push(it.dish_name);
    const d = allDishesByName[it.dish_name];
    if (d && d.hasRecipe && dept !== 'bev' && dept !== 'frt') out.kitchenTracked.push(it.dish_name);
  });
  return out;
}

// Re-derive events.menu (the Kitchen-only mirror) from the CURRENT event_items
// and write it back if it's drifted — the same repair EventMenuBuilderView.jsx
// already does for itself right after it loads an event (see its "self-heal"
// effect calling mirrorKitchenMenu). That only ever ran when someone happened
// to open THAT specific screen for the event, so Kitchen Hub's Planning tab
// and Build Menu could sit showing a stale mirror indefinitely unless someone
// separately opened the Items/FP tab first. Call this wherever an event is
// selected for viewing in either of those screens so they self-heal on their
// own, the same way.
//
// Returns the corrected `menu` array when a write happened, or null when
// nothing needed fixing — this ONLY writes the database. Callers hold the
// `events` React state this came from, not this module, so each one is
// responsible for merging the returned menu into its own local state; a
// caller that skips that merge keeps rendering the pre-heal menu until a
// full reload re-fetches the now-corrected row (the DB is right immediately,
// the open screen isn't, until someone refreshes).
export async function syncKitchenMenuMirror(event) {
  if (!event || !event.id) return null;
  // event_items only becomes the authoritative source once this event has
  // actually been opened in the Items tab at least once (event_items_initialized
  // — same flag EventMenuBuilderView.jsx sets). Before that, event_items is
  // legitimately empty and events.menu (or the package-default fallback) is
  // all there is — healing from an empty event_items here would silently wipe
  // a perfectly fine, simply-not-yet-touched menu.
  if (!event.event_items_initialized) return null;
  try {
    // Guard against a not-yet-hydrated dish catalogue (getAllDishes() empty):
    // every dish would wrongly resolve to "no recipe", and writing that as
    // the new events.menu would silently wipe this event's whole Kitchen
    // dish list. A real "nothing has a recipe" case is only possible when
    // event_items itself is empty, which the early-return in
    // getEventItemsByDept already keeps out of kitchenTracked.
    if (!getAllDishes({ includeInactive: true }).length) return null;
    const byDept = await getEventItemsByDept(event);
    const kitNames = byDept.kitchenTracked || [];
    const current = Array.isArray(event.menu) ? event.menu : [];
    const same = kitNames.length === current.length && kitNames.every((n, i) => n === current[i]);
    if (same) return null;
    const { error } = await supabase.from('events').update({ menu: kitNames }).eq('id', event.id);
    if (error) { console.error('[eventItems] syncKitchenMenuMirror failed:', error); return null; }
    return kitNames;
  } catch (e) {
    console.error('[eventItems] syncKitchenMenuMirror err:', e);
    return null;
  }
}

// Batch version of syncKitchenMenuMirror — one shared set of queries for every
// event instead of N round trips, so this is cheap enough to run proactively
// on every app boot (see App.jsx) rather than only when a screen happens to
// open one specific event. A menu changed in the Items tab, Build Menu, or
// anywhere else then shows up correctly everywhere (Planning, Event Day, Prep
// Day, Analytics...) the moment the app loads, with no extra click required.
//
// Returns the list of {id, menu} rows it actually corrected (or [] when
// nothing drifted) — this only writes the database; App.jsx's own local
// `events` state has to be merged by the caller or the running session keeps
// showing the pre-heal menu until a refresh re-fetches the now-fixed rows.
export async function syncAllKitchenMenuMirrors(events) {
  const initialized = (events || []).filter(e => e && e.id && e.event_items_initialized);
  if (initialized.length === 0) return [];
  const ids = initialized.map(e => e.id);

  // Guard against a not-yet-hydrated dish catalogue -- see
  // syncKitchenMenuMirror's identical guard above for why.
  if (!getAllDishes({ includeInactive: true }).length) return [];

  try {
    // Same ordering requirement getEventItemsByDept's comment above explains
    // in full: kitchen_tracking keys a dish by array INDEX into events.menu,
    // so an unordered result here can silently reassign one dish's recorded
    // progress to a different dish the next time this batch mirror-sync runs.
    const [itemRows, sectionsRes, metaRes] = await Promise.all([
      fetchAllRows(() => supabase.from('event_items').select('event_id, dish_name').in('event_id', ids).order('ordering', { ascending: true })),
      supabase.from('dish_catalogue_sections').select('id, sales_dept, parent_section_id'),
      supabase.from('sales_items_meta').select('dish_name, sales_dept'),
    ]);

    const itemsByEvent = {};
    (itemRows || []).forEach(r => { (itemsByEvent[r.event_id] = itemsByEvent[r.event_id] || []).push(r.dish_name); });

    const sectionsArr = sectionsRes.data || [];
    const sectionSalesDeptMap = {};
    sectionsArr.forEach(s => { sectionSalesDeptMap[s.id] = s.sales_dept || 'kit'; });

    const metaDeptByName = {};
    (metaRes.data || []).forEach(r => { metaDeptByName[r.dish_name] = r.sales_dept || DEFAULT_DEPT; });

    const allDishesByName = {};
    (getAllDishes({ includeInactive: true }) || []).forEach(d => { allDishesByName[d.dish_name] = d; });

    const updates = [];
    initialized.forEach(event => {
      const items = itemsByEvent[event.id] || [];
      const { dishNameToPkgDept, sectionOverrideDept } = buildEventDeptContext(event, sectionsArr);
      const ctx = { allDishesByName, sectionSalesDeptMap, metaDeptByName, dishNameToPkgDept, sectionOverrideDept };
      // Has a recipe, same as getEventItemsByDept's kitchenTracked — except
      // Beverage/Fruit stay excluded, since those already have their own
      // dedicated Ops screens (see that function's comment for why).
      const kitNames = items.filter(name => {
        const d = allDishesByName[name];
        if (!d || !d.hasRecipe) return false;
        const dept = resolveDeptForDish(name, ctx);
        return dept !== 'bev' && dept !== 'frt';
      });
      const current = Array.isArray(event.menu) ? event.menu : [];
      const same = kitNames.length === current.length && kitNames.every((n, i) => n === current[i]);
      if (!same) updates.push({ id: event.id, menu: kitNames });
    });
    if (updates.length === 0) return [];
    // One UPDATE per row. This used to be a single upsert of {id, menu}, but an
    // upsert is an INSERT first: Postgres rejected every batch on events.guest
    // NOT NULL (23502) before ON CONFLICT was considered, so the boot heal
    // never wrote anything and events.menu stayed stale (or empty) for good.
    const results = await Promise.all(updates.map(u =>
      supabase.from('events').update({ menu: u.menu }).eq('id', u.id)
        .then(({ error }) => {
          if (error) { console.error('[eventItems] syncAllKitchenMenuMirrors update failed:', u.id, error); return null; }
          return u;
        })
    ));
    return results.filter(Boolean);
  } catch (e) {
    console.error('[eventItems] syncAllKitchenMenuMirrors err:', e);
    return [];
  }
}
