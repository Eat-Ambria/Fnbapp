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
export function resolvePkgName(raw) {
  if (!raw) return null;
  if (MENU_PACKAGES[raw]) return raw;
  const idx = {};
  Object.keys(MENU_PACKAGES).forEach(name => { idx[normalizePkgName(name)] = name; });
  return idx[normalizePkgName(raw)] || null;
}

// LMS's own function-type code (fiscd_function_type) — no label travels with
// it in the synced data, so this is the LMS admin's own code list. Moved
// here from FunctionPlanPrintView.jsx (2026-12-10) so it has exactly ONE
// definition — see resolveEffectiveFunctionType below for why.
export const LMS_FUNCTION_TYPES = {
  1: 'Ring Ceremony',       13: null,                   25: 'House Party',
  2: 'Birthday',            14: 'Haldi',                26: 'Lunch Function',
  3: 'Wedding',             15: 'Mehendi',               27: 'Breakfast Function',
  4: 'Reception',           16: 'Roka Ceremony',         28: 'Dinner Function',
  5: 'Kua Poojan',          17: 'Residential Wedding',   29: 'Breakfast',
  6: 'Anniversary',         18: 'Destination Wedding',   30: 'Lunch',
  7: 'Lagan',               19: 'Kothi Booking',         31: 'Kitty Party',
  8: 'Sagan',               20: 'Sangeet',               32: 'Restaurant Sale',
  9: 'Cocktail',            21: 'Baby Shower',           33: 'Lohri',
  10: 'Religious',          22: 'Engagement',            34: 'Diwali Party',
  11: 'Corporate',          23: 'Tender',                35: 'Get Together',
  12: 'Proposal Ceremony',  24: 'Barat Assembly',        36: 'Mata Ki Chowki',
};

// `events.type` is the stored column lms-sync writes — but lms-sync falls
// back to the literal string "Function" for the large majority of synced
// events whenever it can't resolve a readable name for the raw numeric LMS
// code (see this session's own live-data finding: ~900 of ~1000 events).
// `event.lms_raw.fiscd_function_type` is the RAW numeric code itself, and
// LMS_FUNCTION_TYPES above is a fuller, independently-maintained lookup for
// it — the exact same resolution FunctionPlanPrintView.jsx's own "FUNCTION"
// header cell has always used to show the real type to a human, even for an
// event whose `type` column still says "Function". Reported live
// (2026-12-10): the wedding-only Assembly/Phera Menu auto-deselect
// (menuItemOps.js's filterAutoSeedable / menuSectionDiff.js's
// stripWeddingOnlyCatalogueIds) was reading the raw `event.type` column
// directly, so a genuine Wedding whose `type` column was still stuck on the
// generic fallback got its Assembly/Phera Menu stripped — while the SAME
// event's own Function Plan print view correctly labeled it "Wedding" right
// next to the stripped section. Every caller of filterAutoSeedable/
// stripWeddingOnlyCatalogueIds must resolve the effective type through this
// function, not read `event.type` directly, so the two can never disagree
// again. Falls back to `event.type` only when there's no lms_raw at all
// (a manually-created, non-LMS event) or the raw code doesn't resolve.
export function resolveEffectiveFunctionType(event) {
  if (!event) return '';
  var lmsRaw = event.lms_raw || null;
  return (lmsRaw && LMS_FUNCTION_TYPES[Number(lmsRaw.fiscd_function_type)]) || event.type || '';
}

// Catalogue section dept, inheriting from a subsection's PARENT when its own
// sales_dept is unset — matches useMenuItemGrouping.js's own groupedByPlacements
// (catDeptFor) exactly, the one other place this same resolution needs to
// happen, so the two can't independently drift on this specific rule the way
// sectionSalesDeptMap's flatter `s.sales_dept || 'kit'` (used elsewhere in
// this same file, for a dish with NO real placement at all — see below)
// already has a documented, so-far-unhit latent gap for.
function catDeptForWithInherit(sectionId, sectionsById) {
  const s = sectionsById[sectionId];
  if (!s) return 'kit';
  if (s.sales_dept) return s.sales_dept;
  const parent = s.parent_section_id && sectionsById[s.parent_section_id];
  return (parent && parent.sales_dept) || 'kit';
}

// Every DISTINCT department a dish's real event_item_placements rows
// resolve to, for one event — a dish can now genuinely belong to 2+
// departments at once (its own real catalogue section, per placement — see
// the session's plan file, decision 4), not just one. Dedupes by `dept`
// since 2 placements can share the same department (e.g. "Assembly Menu"
// and "Phera Menu" are both kit).
export function buildEventPlacementDeptContext(placementsForEvent, sectionsArr) {
  const sectionsById = {};
  sectionsArr.forEach(s => { sectionsById[s.id] = s; });
  const deptsByDish = {};
  (placementsForEvent || []).forEach(p => {
    if (!p || !p.dish_name || !p.catalogue_section_id) return;
    const dept = catDeptForWithInherit(p.catalogue_section_id, sectionsById);
    const set = deptsByDish[p.dish_name] || (deptsByDish[p.dish_name] = []);
    if (set.indexOf(dept) === -1) set.push(dept);
  });
  return deptsByDish;
}

// Every department `name` belongs to on this event — real placements win
// outright when any exist (decision 4: a dish's real catalogue section IS
// its department, no more guessing via package-section-list order); a dish
// with ZERO placement rows at all falls back to the OLDER resolveDeptForDish
// precedence below, UNCHANGED. This fallback matters for real, not just
// historically: the seed paths that first add a dish to an event
// (seedFromLegacyMenuIfNeeded, loadPackageDefaultItems, a package switch)
// don't yet create placement rows of their own (a separate, not-yet-done
// piece of this rebuild) — a freshly-seeded or just-package-switched event's
// dishes have no placements yet, and must still route correctly via the
// package's own section list until that's fixed, not silently fall through
// to Extras/DEFAULT_DEPT. Every event this session's own migration already
// backfilled (every one with an active menu before this cutover shipped)
// has real placements and takes the new, more-correct multi-dept path
// immediately; everything else safely keeps today's exact behavior until
// the seed paths are updated too.
export function resolveDeptsForDish(name, placementDeptsByDish, ctx) {
  const placed = placementDeptsByDish[name];
  if (placed && placed.length > 0) return placed;
  return [resolveDeptForDish(name, ctx)];
}

// Beverage/Fruit win outright over Kitchen tracking the moment EITHER is one
// of a dish's real departments — a dish split between Kitchen and Beverages
// (the "Mineral Water 250ml" case: catalogued/placed under both a kitchen-
// side section and a Beverages one) is a Beverages dish, full stop, never
// ALSO double-homed in Kitchen's own prep/tracking just because it has a
// kitchen-side placement too. User-decided directly: reverses the original
// multi-dept cutover's "kitchen-tracked the moment ANY dept isn't bev/frt"
// rule, which agreed with this one back when a dish could only ever resolve
// to a single dept (the only case that existed before 2+ real placements
// could coexist) but disagreed the instant a dish could span both kit and
// bev/frt at once. Shared by getEventItemsByDept/syncAllKitchenMenuMirrors
// below and EventMenuBuilderView.jsx's own isKitchenTrackedDish, so the two
// can't independently drift on this rule the way they already had before
// this fix (that drift was a real, reported bug — the live Items tab's own
// mirrorKitchenMenu wasn't placement-aware at all yet, so it could silently
// re-add a dish this function had already correctly dropped from Kitchen).
export function isKitchenTrackedDept(depts) {
  return !(depts || []).some(dept => dept === 'bev' || dept === 'frt');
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
// needed this rule, not every non-Kitchen dept. A dish spanning 2+ real
// departments at once (placed under both a kit-side and a bev/frt-side
// catalogue section — see isKitchenTrackedDept) is excluded the moment
// EITHER of those is bev/frt, not just when every dept it spans is.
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
  const [itemsRes, sectionsRes, metaRes, placementsRes] = await Promise.all([
    supabase.from('event_items').select('dish_name').eq('event_id', event.id).order('ordering', { ascending: true }),
    supabase.from('dish_catalogue_sections').select('id, sales_dept, parent_section_id'),
    supabase.from('sales_items_meta').select('dish_name, sales_dept'),
    supabase.from('event_item_placements').select('dish_name, catalogue_section_id').eq('event_id', event.id),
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
  const placementDeptsByDish = buildEventPlacementDeptContext(placementsRes.data || [], sectionsArr);

  items.forEach(it => {
    const depts = resolveDeptsForDish(it.dish_name, placementDeptsByDish, ctx);
    const d = allDishesByName[it.dish_name];
    depts.forEach(dept => {
      if (!out[dept]) out[dept] = [];
      out[dept].push(it.dish_name);
    });
    // Pushed at most once per dish regardless of how many departments it
    // spans — kitchenTracked is "does Kitchen cook this at all", not one
    // entry per placement. isKitchenTrackedDept checks the WHOLE dept set at
    // once (bev/frt wins outright over kit the moment either is present),
    // not per-dept inside the loop above.
    if (d && d.hasRecipe && isKitchenTrackedDept(depts)) out.kitchenTracked.push(it.dish_name);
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
    const [itemRows, sectionsRes, metaRes, placementRows] = await Promise.all([
      fetchAllRows(() => supabase.from('event_items').select('event_id, dish_name').in('event_id', ids).order('ordering', { ascending: true })),
      supabase.from('dish_catalogue_sections').select('id, sales_dept, parent_section_id'),
      supabase.from('sales_items_meta').select('dish_name, sales_dept'),
      fetchAllRows(() => supabase.from('event_item_placements').select('event_id, dish_name, catalogue_section_id').in('event_id', ids)),
    ]);

    const itemsByEvent = {};
    (itemRows || []).forEach(r => { (itemsByEvent[r.event_id] = itemsByEvent[r.event_id] || []).push(r.dish_name); });

    const placementsByEvent = {};
    (placementRows || []).forEach(r => { (placementsByEvent[r.event_id] = placementsByEvent[r.event_id] || []).push(r); });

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
      const placementDeptsByDish = buildEventPlacementDeptContext(placementsByEvent[event.id] || [], sectionsArr);
      // Has a recipe, same as getEventItemsByDept's kitchenTracked — and the
      // identical isKitchenTrackedDept rule (bev/frt wins outright over
      // kit the moment either is one of this dish's real departments).
      const kitNames = items.filter(name => {
        const d = allDishesByName[name];
        if (!d || !d.hasRecipe) return false;
        const depts = resolveDeptsForDish(name, placementDeptsByDish, ctx);
        return isKitchenTrackedDept(depts);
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
