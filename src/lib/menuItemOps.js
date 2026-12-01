// Ambria FnB — shared menu-item mutation ops, used by both MenuBuilderView.jsx
// (Proposals, writes proposal_items/proposals) and EventMenuBuilderView.jsx
// (Booked Functions, writes event_items/events). Each op computes the next
// state and performs exactly one DB write; it never touches React state
// directly — callers pass their own setter as `onOptimistic`.
//
// This module owns none of the FP-lock gating or kitchen-mirror sync that
// EventMenuBuilderView.jsx wraps around these — that stays there (it depends
// on Event-local dept-resolution state with no Proposal-side equivalent, and
// src/lib/eventItems.js already maintains a second, hand-kept-in-sync copy of
// that same precedence for KitchenHub.jsx/MenuPackagesView.jsx/App-boot; a
// third partial copy in here would only make that worse). Callers check
// blockIfMenuLocked() and call mirrorKitchenMenu(...) themselves, around
// these ops, not inside them.
//
// `config` identifies the two tables a caller's mutations touch — the item
// rows themselves, and the parent row that holds menu_section_overrides /
// the "already seeded" flag:
//   { itemsTable, itemsFk, itemsFkValue, parentTable, parentIdValue, initializedColumn }
// e.g. for Proposals: { itemsTable:'proposal_items', itemsFk:'proposal_id', itemsFkValue:proposal.id,
//                        parentTable:'proposals', parentIdValue:proposal.id, initializedColumn:'menu_initialized' }
//
// Each op preserves its own handler's existing optimistic-vs-not timing and
// throw-vs-swallow error policy exactly as both files had it before this
// module existed — see the per-function notes below before changing either.

import { supabase } from './supabase.js';
import { getAllDishes } from '../data/recipeData.js';
import { MENU_PACKAGE_NO_AUTO_OVERRIDES } from '../data/menuPackages.js';
import { normalizeOverrideIds, normalizeExcludedIds, excludeMarkerFor } from './catalogueSection.js';
import { fetchDishNamesInSections } from './dishSections.js';

// Dishes that should never be bulk-added as package "defaults" — the whole
// point is that picking one is a deliberate choice, not a formality everyone
// has to manually undo every time. Two independent ways a dish lands here:
//   - its dish_catalogue_sections row is flagged no_auto_select (a WHOLE
//     section of options, e.g. Soup Station: the package lists 8-10 but
//     only 2-3 are ever actually served), or
//   - the dish ITSELF is flagged no_auto_select (dishes_master.no_auto_select)
//     — a couple of dishes inside an otherwise normal auto-select section,
//     e.g. a 2-way choice between Dish X and Dish Y sitting in Main Course
//     alongside 5 standard dishes that still auto-select as usual.
// Used by both the initial package-seed and the "Load defaults" button in
// both MenuBuilderView.jsx and EventMenuBuilderView.jsx, and by
// syncEventItemsOnPackageChange (Dashboard.jsx) when a package is first
// assigned/switched on a booking.
//
// `pkgName`, when passed, lets that ONE package override the catalogue
// default for a specific dish (menu_packages.no_auto_select_overrides) —
// e.g. a dish that's "pick 1 of a few" catalogue-wide can still be a plain
// auto-add in a package that always wants it. See MENU_PACKAGE_NO_AUTO_OVERRIDES
// (menuPackages.js). The override wins outright, in either direction.
export async function filterAutoSeedable(dishNames, pkgName) {
  if (!dishNames || dishNames.length === 0) return dishNames || [];
  var secRes = await supabase.from('dish_catalogue_sections').select('id').eq('no_auto_select', true);
  var noAutoSectionIds = (!secRes.error && secRes.data) ? new Set(secRes.data.map(function(s){ return s.id; })) : new Set();
  var allDishes = getAllDishes({ includeInactive: true });
  var sectionByDish = {};
  var dishNoAutoSelect = {};
  allDishes.forEach(function(d){
    if (d.section_id) sectionByDish[d.dish_name] = d.section_id;
    if (d.no_auto_select) dishNoAutoSelect[d.dish_name] = true;
  });
  var overrides = (pkgName && MENU_PACKAGE_NO_AUTO_OVERRIDES[pkgName]) || {};
  return dishNames.filter(function(name){
    if (Object.prototype.hasOwnProperty.call(overrides, name)) return !overrides[name];
    if (dishNoAutoSelect[name]) return false;
    var sid = sectionByDish[name];
    return !(sid && noAutoSectionIds.has(sid));
  });
}

// The decision logic inside Dashboard.jsx's syncEventItemsOnPackageChange
// (runs when an event's menu package is switched) — pulled out as a pure
// function so it's independently testable without mocking supabase/DB I/O,
// same reason loadPackageDefaultItems' own reset logic lives here instead
// of inline in a component.
//
// `existingItems`: the event's CURRENT event_items rows ({dish_name,
// is_addon}). `seedDishes`: the NEW package's already-filterAutoSeedable-
// filtered default dish list. Returns { toRemove, toAdd } (dish name
// arrays) — the caller does the actual delete/insert.
//
// toRemove is every NON-add-on existing item not in `seedDishes` — a dish
// survives a package switch only because the NEW package itself still
// wants it, never merely because it happened to share a name with
// something the OLD package had (found by user report, 2026-11-25: a dish
// common to both packages' raw dish lists used to always survive a switch,
// even a no-auto-select pick — Soup-Station-style — the new package never
// actually defaults to on its own: "old package stuff" bleeding into the
// newly assigned package). A genuine custom add-on (`is_addon:true` — a
// one-off dish added beyond any package, `null`/`undefined` from an older
// row treated the same as `false`, i.e. package-sourced) is a separate,
// package-independent concern and is ALWAYS preserved across a switch.
//
// toAdd is every seed dish not already present AT ALL (add-on or not) —
// a dish that's already there as an add-on is left as that add-on row,
// never duplicated.
export function computePackageSwitchDiff(existingItems, seedDishes) {
  var seedSet = {}; (seedDishes || []).forEach(function(d){ seedSet[d] = true; });
  var existingNames = {}; (existingItems || []).forEach(function(r){ existingNames[r.dish_name] = true; });
  var toRemove = (existingItems || [])
    .filter(function(r){ return !r.is_addon && !seedSet[r.dish_name]; })
    .map(function(r){ return r.dish_name; });
  var toAdd = (seedDishes || []).filter(function(d){ return !existingNames[d]; });
  return { toRemove: toRemove, toAdd: toAdd };
}

// OPTIMISTIC (state applied before the DB call resolves) — matches both
// files' existing toggleDish. Throws on DB error; caller catches, refetches
// via its own loadItems(), and shows its own message.
export async function toggleDishItem(config, dishItems, dishName, isTemplate, onOptimistic) {
  var isSelected = dishItems.some(function(x){ return x.dish_name === dishName; });
  if (isSelected) {
    var nextItems = dishItems.filter(function(x){ return x.dish_name !== dishName; });
    onOptimistic(nextItems);
    var del = await supabase.from(config.itemsTable).delete()
      .eq(config.itemsFk, config.itemsFkValue).eq('dish_name', dishName);
    if (del.error) throw del.error;
    return { action: 'removed', nextItems: nextItems };
  }
  var row = {};
  row[config.itemsFk] = config.itemsFkValue;
  row.dish_name = dishName;
  row.is_addon = !isTemplate;
  row.ordering = dishItems.length;
  var optimisticNext = dishItems.concat([row]);
  onOptimistic(optimisticNext);
  // upsert+ignoreDuplicates (ON CONFLICT DO NOTHING on the real
  // (itemsFk, dish_name) unique constraint), not a plain insert — this
  // screen keeps dishItems live via a realtime subscription specifically so
  // two open tabs/devices can work the same event/proposal at once, and both
  // toggling the same dish on within that subscription's propagation window
  // used to throw "duplicate key value violates unique constraint
  // ..._dish_name_key" on whichever tab's insert landed second. With
  // ignoreDuplicates, that insert silently no-ops instead — the dish is
  // already selected (by whichever tab's write actually won), which is
  // exactly the outcome this tab's own optimistic toggle-on already applied.
  var ins = await supabase.from(config.itemsTable)
    .upsert(row, { onConflict: config.itemsFk + ',dish_name', ignoreDuplicates: true })
    .select().maybeSingle();
  if (ins.error) throw ins.error;
  if (!ins.data) {
    // DO NOTHING actually fired (another tab/device's insert already won) —
    // maybeSingle reports that as data:null, error:null, same as this
    // codebase's other ignoreDuplicates upserts (MenuPackagesView.jsx)
    // rather than an error to special-case.
    return { action: 'added', nextItems: optimisticNext };
  }
  var finalItems = optimisticNext.map(function(x){ return x.dish_name === dishName ? ins.data : x; });
  onOptimistic(finalItems);
  return { action: 'added', nextItems: finalItems };
}

// NON-optimistic (insert succeeds first, onOptimistic called once after) —
// matches both files' existing addCustomDish/addExistingDish, which are
// otherwise identical bodies collapsed to this one op; each caller keeps its
// own 2-line prefix (createCustomDishInLibrary + bumping its dish-library
// re-read counter) before calling this. Throws on error — neither file
// catches around its add call today, so this doesn't either.
export async function addDishItem(config, dishItems, dishName, onOptimistic) {
  var row = {};
  row[config.itemsFk] = config.itemsFkValue;
  row.dish_name = dishName;
  row.is_addon = true;
  row.ordering = dishItems.length;
  // Same upsert+ignoreDuplicates race guard as toggleDishItem above — a
  // second tab/device adding this exact dish in the same propagation window
  // no-ops here instead of throwing a duplicate-key error.
  var ins = await supabase.from(config.itemsTable)
    .upsert(row, { onConflict: config.itemsFk + ',dish_name', ignoreDuplicates: true })
    .select().maybeSingle();
  if (ins.error) throw ins.error;
  if (!ins.data) {
    // Already added by another tab/device — nothing new to append, and no
    // real row to pair with `row` here; the realtime subscription both tabs
    // share brings the authoritative row in independently.
    var existing = (dishItems || []).find(function(x){ return x.dish_name === dishName; });
    return { nextItems: dishItems, row: existing || row };
  }
  var nextItems = dishItems.concat([ins.data]);
  onOptimistic(nextItems);
  return { nextItems: nextItems, row: ins.data };
}

// ── Placement-aware ops (Events only — see useMenuItemGrouping.js's
// `placements`-gated fork and EventMenuBuilderView.jsx's own wiring;
// Proposals never calls these, no Proposal config sets placementsTable) ──
//
// A "placement" is one row in event_item_placements: (itemsFk value, dish
// name, a real catalogue_section_id) — the stored fact this rebuild exists
// to introduce, replacing every independent re-derived guess at "which
// section is this dish in." toggleDishItem above still owns the underlying
// "is this dish selected at all" fact (one event_items row per dish) —
// these ops layer placement rows on top of that, never instead of it.
//
// `placements`: every currently-loaded event_item_placements row for this
// event (live, realtime-synced client state), same role dishItems already
// plays for event_items.
export async function toggleDishPlacement(config, dishItems, placements, dishName, catalogueSectionId, isTemplate, onOptimisticItems, onOptimisticPlacements) {
  var isSelected = dishItems.some(function(x){ return x.dish_name === dishName; });
  var dishPlacements = (placements || []).filter(function(p){ return p.dish_name === dishName; });
  var hasThisOne = dishPlacements.some(function(p){ return p.catalogue_section_id === catalogueSectionId; });

  if (hasThisOne) {
    if (dishPlacements.length > 1) {
      // Scoped removal: drop just this one placement — the dish stays
      // selected via its other placement(s). This is the entire
      // replacement for the old exclusion-marker mechanism: no marker, no
      // merge-on-write, just delete the one row that represented this one
      // placement — the card still shows (unchecked) wherever the dish is
      // genuinely catalogue-browsable, or disappears if it isn't, exactly
      // symmetric with how it got added.
      var nextPlacements = (placements || []).filter(function(p){
        return !(p.dish_name === dishName && p.catalogue_section_id === catalogueSectionId);
      });
      onOptimisticPlacements(nextPlacements);
      var del = await supabase.from(config.placementsTable).delete()
        .eq(config.itemsFk, config.itemsFkValue).eq('dish_name', dishName).eq('catalogue_section_id', catalogueSectionId);
      if (del.error) throw del.error;
      return { action: 'removed-placement', nextItems: dishItems, nextPlacements: nextPlacements };
    }
    // This was the dish's only placement — a full removal. Deletes the
    // event_items row; the FK's ON DELETE CASCADE removes the now-orphaned
    // placement row for free, no separate placements delete needed here.
    var removed = await toggleDishItem(config, dishItems, dishName, isTemplate, onOptimisticItems);
    var placementsAfterFullRemoval = (placements || []).filter(function(p){ return p.dish_name !== dishName; });
    onOptimisticPlacements(placementsAfterFullRemoval);
    return { action: 'removed', nextItems: removed.nextItems, nextPlacements: placementsAfterFullRemoval };
  }

  // Not placed here yet — select the dish first if it isn't selected at
  // all, then add this one placement. Per the user's explicit call
  // (2026-12-01, after a real event — "Tanishq Goyal" — printed Ambala
  // Golgappe under both Chaat Station and Assembly Menu): ticking a dish
  // into a NEW section MOVES it there, replacing every placement it
  // already had, rather than sitting in both. Reported as a real-world
  // "add to section" surprise: a dish that's package-native to one
  // section, manually ticked into another, kept printing in its original
  // section too. This intentionally also covers the narrower case of a
  // dish genuinely native to 2+ package sections at once (e.g. a drink
  // listed in both Assembly Menu and Phera Menu) if a human manually
  // re-toggles one of those two pills off and back on — that one re-tick
  // now moves it, it does not restore the sibling placement. The
  // package's own BULK seed (seedPlacementsForDishes, boot/"Load
  // defaults") is unaffected — it writes every native id directly and
  // never calls this function.
  var nextItems = dishItems;
  if (!isSelected) {
    var added = await toggleDishItem(config, dishItems, dishName, isTemplate, onOptimisticItems);
    nextItems = added.nextItems;
  }
  var otherPlacements = dishPlacements; // every placement this dish currently has — all elsewhere, since hasThisOne is false here
  var placementRow = {};
  placementRow[config.itemsFk] = config.itemsFkValue;
  placementRow.dish_name = dishName;
  placementRow.catalogue_section_id = catalogueSectionId;
  var optimisticPlacements = (placements || [])
    .filter(function(p){ return p.dish_name !== dishName; })
    .concat([placementRow]);
  onOptimisticPlacements(optimisticPlacements);
  // Add the new placement before removing the old one(s) — if the insert
  // fails, nothing is lost; if a removal fails partway, the dish is briefly
  // in two places instead of losing its only placement.
  // Same upsert+ignoreDuplicates race guard as toggleDishItem/addDishItem —
  // two tabs placing the same (dish, section) within the realtime
  // propagation window no-ops instead of throwing a duplicate-key error.
  var ins = await supabase.from(config.placementsTable)
    .upsert(placementRow, { onConflict: config.itemsFk + ',dish_name,catalogue_section_id', ignoreDuplicates: true })
    .select().maybeSingle();
  if (ins.error) throw ins.error;
  for (var i = 0; i < otherPlacements.length; i++) {
    var del = await supabase.from(config.placementsTable).delete()
      .eq(config.itemsFk, config.itemsFkValue).eq('dish_name', dishName).eq('catalogue_section_id', otherPlacements[i].catalogue_section_id);
    if (del.error) throw del.error;
  }
  var finalPlacements = ins.data
    ? optimisticPlacements.map(function(p){ return p === placementRow ? ins.data : p; })
    : optimisticPlacements;
  onOptimisticPlacements(finalPlacements);
  return { action: 'added-placement', nextItems: nextItems, nextPlacements: finalPlacements };
}

// Adds 2+ NEW placements for ONE dish in a single pass — for the two call
// sites that must add several catalogue ids to the same dish within one
// logical action: MenuBuilderView.jsx's "Add to section" multi-id picker
// (applyPlacementIdDiff's own `toAdd` set) and EventMenuBuilderView.jsx's
// "Load package defaults" reset (a dish native to 2+ package sections at
// once, applyPackageDefaults' own `addPairs`, grouped by dish name).
//
// Calling toggleDishPlacement once per id in a loop for the SAME dish does
// NOT work here: toggleDishPlacement's own "add" branch intentionally MOVES
// a dish (dropping every OTHER placement it has) the moment it gains a new
// one — exactly what a lone pill click should do (see its own comment), but
// fatal across a sequential loop adding 2+ ids for the one dish, since each
// call sees the PREVIOUS call's own just-written placement as a stale
// "other" one and deletes it, leaving only the last id processed. Confirmed
// as a real regression by adversarial review the day the move-on-add
// behavior shipped. This function computes the whole batch's ids up front
// and writes them together, so ids added in the same action survive
// together; it never removes anything — any placement that should go away
// is the caller's own, separate, already-correct toggleDishPlacement/
// scoped-removal call (toRemove / removePairs at both call sites).
export async function addDishPlacements(config, dishItems, placements, dishName, catalogueSectionIds, isTemplate, onOptimisticItems, onOptimisticPlacements) {
  var isSelected = dishItems.some(function(x){ return x.dish_name === dishName; });
  var dishPlacements = (placements || []).filter(function(p){ return p.dish_name === dishName; });
  var existingIds = {};
  dishPlacements.forEach(function(p){ existingIds[p.catalogue_section_id] = true; });
  var reallyNew = Array.from(new Set((catalogueSectionIds || []).filter(function(id){ return id && !existingIds[id]; })));
  if (reallyNew.length === 0) return { action: 'noop', nextItems: dishItems, nextPlacements: placements };

  var nextItems = dishItems;
  if (!isSelected) {
    var added = await toggleDishItem(config, dishItems, dishName, isTemplate, onOptimisticItems);
    nextItems = added.nextItems;
  }
  var newRows = reallyNew.map(function(id){
    var row = {};
    row[config.itemsFk] = config.itemsFkValue;
    row.dish_name = dishName;
    row.catalogue_section_id = id;
    return row;
  });
  var optimisticPlacements = (placements || []).concat(newRows);
  onOptimisticPlacements(optimisticPlacements);
  // Same upsert+ignoreDuplicates race guard as toggleDishPlacement's own add.
  var ins = await supabase.from(config.placementsTable)
    .upsert(newRows, { onConflict: config.itemsFk + ',dish_name,catalogue_section_id', ignoreDuplicates: true })
    .select();
  if (ins.error) throw ins.error;
  var byKey = {};
  (ins.data || []).forEach(function(r){ byKey[r.catalogue_section_id] = r; });
  var finalPlacements = optimisticPlacements.map(function(p){
    return (newRows.indexOf(p) !== -1 && byKey[p.catalogue_section_id]) ? byKey[p.catalogue_section_id] : p;
  });
  onOptimisticPlacements(finalPlacements);
  return { action: 'added-placements', nextItems: nextItems, nextPlacements: finalPlacements };
}

// "Remove whole section" — scoped to just that section's own placements; a
// dish also living somewhere else on this event survives, only loses this
// one placement. catalogueSectionIds is the section's id plus every one of
// its subsections' ids (caller's job to include both). Deletes every
// matching placement row for this event in one round trip, then deletes
// the event_items row for any dish whose ENTIRE placement set lived inside
// this one removal (nothing left anywhere else) — a dish that also has a
// placement elsewhere just loses this one, same rule toggleDishPlacement's
// own scoped-removal branch uses.
export async function removeSectionPlacements(config, dishItems, placements, catalogueSectionIds, onOptimisticItems, onOptimisticPlacements) {
  var idSet = {};
  (catalogueSectionIds || []).forEach(function(id){ idSet[id] = true; });
  var toRemoveHere = (placements || []).filter(function(p){ return idSet[p.catalogue_section_id]; });
  if (toRemoveHere.length === 0) return { nextItems: dishItems, nextPlacements: placements };

  var touchedNames = {};
  toRemoveHere.forEach(function(p){ touchedNames[p.dish_name] = true; });
  var nextPlacements = (placements || []).filter(function(p){ return !idSet[p.catalogue_section_id]; });
  var stillPlacedElsewhere = {};
  nextPlacements.forEach(function(p){ stillPlacedElsewhere[p.dish_name] = true; });
  var namesToFullyRemove = Object.keys(touchedNames).filter(function(n){ return !stillPlacedElsewhere[n]; });

  onOptimisticPlacements(nextPlacements);
  var nextItems = (dishItems || []).filter(function(x){ return namesToFullyRemove.indexOf(x.dish_name) === -1; });
  onOptimisticItems(nextItems);

  var del = await supabase.from(config.placementsTable).delete()
    .eq(config.itemsFk, config.itemsFkValue).in('catalogue_section_id', catalogueSectionIds);
  if (del.error) throw del.error;
  if (namesToFullyRemove.length > 0) {
    var delItems = await supabase.from(config.itemsTable).delete()
      .eq(config.itemsFk, config.itemsFkValue).in('dish_name', namesToFullyRemove);
    if (delItems.error) throw delItems.error;
  }
  return { nextItems: nextItems, nextPlacements: nextPlacements };
}

// Bulk-seeds event_item_placements for dishes that already have an
// event_items row (today, loadPackageDefaults' explicit "Load defaults"
// call below AND EventMenuBuilderView.jsx's own one-time boot self-heal
// both call this — any other bulk dish-select should too, going forward)
// but no placement AT ALL yet, resolving each to the package's own
// catalogue id(s) via the caller's dishCatalogueIds map (dish name ->
// array of real catalogue_section_id — see EventMenuBuilderView.jsx's
// catalogueIdsByPkgDishName).
//
// A dish that already has a real placement at ONE OF ITS OWN package-
// native ids (dishCatalogueIds[name]) is skipped ENTIRELY for that dish —
// not just deduped pair-by-pair — once a human (or this function, on an
// earlier call) has written real placement data at a native id, that data
// is trusted as-is. Without this native-id-scoped skip, calling this again
// on a dish someone had deliberately scoped-removed from one of its 2+
// package sections (decision 6/7 — the dish stays selected via its OTHER
// placement) would silently resurrect the exact placement they just
// removed, since dishCatalogueIds still lists every one of the package's
// ids for that dish name regardless of which ones are currently real.
//
// Deliberately NOT a bare "has ANY placement anywhere" check: a dish can
// pick up a real placement at a completely UNRELATED, non-native id first
// (e.g. a manual "Add to section" tag, before its own native pill is ever
// clicked or this seeding reaches it) — that placement says nothing about
// whether the dish's OWN package-native spot has ever been resolved, so it
// must not permanently block seeding the native one too. Caught by
// adversarial review: a blanket "any placement" skip left exactly this
// dish stuck unchecked in, and printing as falsely removed from, its own
// native section forever, the moment it happened to acquire an unrelated
// tag before the native seed ran.
//
// Idempotent and safe to call repeatedly (a page boot, every "Load
// defaults" click) — a dish with no resolvable catalogue id at all is
// left with zero placements, same as any other Extras dish.
//
// Without this, a bulk-seeded dish stayed genuinely selected
// (event_items) but with zero placements — it rendered unchecked in its
// own catalogue pill (groupedByPlacements' d.placedHere is a direct read
// of real placement rows) and printed as a false "− dish" against the
// package baseline (menuDiffByDept's placements-mode diff has no way to
// tell "never placed" apart from "deliberately removed"). Reported against
// a real test event: a freshly package-loaded menu printed almost its
// entire baseline as removed, plus two untouched sections as "removed"
// outright, the moment Phase 4's print cutover actually got exercised for
// real instead of just against Phase 1's dry-run sample.
export async function seedPlacementsForDishes(config, placements, dishNames, dishCatalogueIds, onOptimisticPlacements) {
  var placedCatIdsByDish = {};
  (placements || []).forEach(function(p){
    (placedCatIdsByDish[p.dish_name] = placedCatIdsByDish[p.dish_name] || new Set()).add(p.catalogue_section_id);
  });
  var rows = [];
  var seenPair = {};
  (dishNames || []).forEach(function(name){
    var nativeIds = dishCatalogueIds[name] || [];
    if (nativeIds.length === 0) return;
    var placedNative = placedCatIdsByDish[name];
    var alreadyHasNative = nativeIds.some(function(id){ return placedNative && placedNative.has(id); });
    if (alreadyHasNative) return;
    nativeIds.forEach(function(catId){
      if (!catId) return;
      var key = name + '|' + catId;
      if (seenPair[key]) return;
      seenPair[key] = true; // de-dupes within this one call too, not just against prior state
      var row = {};
      row[config.itemsFk] = config.itemsFkValue;
      row.dish_name = name;
      row.catalogue_section_id = catId;
      rows.push(row);
    });
  });
  if (rows.length === 0) return placements || [];
  var nextPlacements = (placements || []).concat(rows);
  onOptimisticPlacements(nextPlacements);
  // Same upsert+ignoreDuplicates race guard as toggleDishPlacement — another
  // tab seeding/placing one of these same pairs concurrently no-ops instead
  // of throwing a duplicate-key error.
  var ins = await supabase.from(config.placementsTable)
    .upsert(rows, { onConflict: config.itemsFk + ',dish_name,catalogue_section_id', ignoreDuplicates: true })
    .select();
  if (ins.error) throw ins.error;
  var byKey = {};
  (ins.data || []).forEach(function(r){ byKey[r.dish_name + '|' + r.catalogue_section_id] = r; });
  var reconciled = nextPlacements.map(function(p){
    var key = p.dish_name + '|' + p.catalogue_section_id;
    return byKey[key] || p; // an ignored duplicate returns no row — the optimistic placeholder stands in, harmless
  });
  onOptimisticPlacements(reconciled);
  return reconciled;
}

// NON-optimistic bulk add of whatever template dishes aren't already
// selected; also marks config.initializedColumn = true on the parent row.
// Throws on error. Returns { added: [...] } — an empty array means "nothing
// to add", which the caller turns into its OWN existing message (copy and
// mechanism differ per file today — a styled toast vs. a bare alert, with
// different wording — preserved here, not merged).
// RESETS the selection to EXACTLY `templateDishes` (the package's already-
// filterAutoSeedable-filtered default set, per the caller) — removes every
// currently-selected dish NOT in that set (a genuine custom add-on, AND any
// package dish a human had individually picked from a no-auto-select
// section/dish, e.g. one specific Soup-Station soup) and adds whatever in
// that set is still missing. User-requested change (2026-11-25): "Load
// defaults" used to only ever ADD missing package dishes, never touching an
// existing selection — now it's a true reset, matching "reset the menu to
// defaults and un-select any add-ons" exactly.
//
// A dish already selected AND already in `templateDishes` is left
// completely untouched (its row, ordering, foc flag, etc. survive) — only
// the extraneous/missing ones are written.
export async function loadPackageDefaultItems(config, dishItems, templateDishes, onOptimistic) {
  var want = {};
  (templateDishes || []).forEach(function(d){ want[d] = true; });
  var have = {};
  dishItems.forEach(function(x){ have[x.dish_name] = true; });
  var toRemove = dishItems.filter(function(x){ return !want[x.dish_name]; }).map(function(x){ return x.dish_name; });
  var toAdd = (templateDishes || []).filter(function(d){ return !have[d]; });
  if (toRemove.length === 0 && toAdd.length === 0) return { added: [], removed: [] };

  var kept = dishItems.filter(function(x){ return want[x.dish_name]; });

  if (toRemove.length > 0) {
    var del = await supabase.from(config.itemsTable).delete()
      .eq(config.itemsFk, config.itemsFkValue).in('dish_name', toRemove);
    if (del.error) throw del.error;
  }

  var added = [];
  if (toAdd.length > 0) {
    var rows = toAdd.map(function(d, i){
      var row = {};
      row[config.itemsFk] = config.itemsFkValue;
      row.dish_name = d;
      row.is_addon = false;
      row.ordering = kept.length + i;
      return row;
    });
    var ins = await supabase.from(config.itemsTable).insert(rows).select();
    if (ins.error) throw ins.error;
    added = ins.data || [];
  }

  var nextItems = kept.concat(added);
  onOptimistic(nextItems);
  var flag = {};
  flag[config.initializedColumn] = true;
  await supabase.from(config.parentTable).update(flag).eq('id', config.parentIdValue);
  return { added: added, removed: toRemove, nextItems: nextItems };
}

// FULLY self-contained: optimistic flip, swallow + rollback + console.error
// internally on failure — never throws, matches both files' identical
// existing behavior exactly (neither shows the user a message for this one).
export async function toggleFocItem(config, dishItems, dishName, onOptimistic) {
  var cur = dishItems.find(function(x){ return x.dish_name === dishName; });
  if (!cur) return;
  var next = !cur.foc;
  onOptimistic(dishItems.map(function(x){ return x.dish_name === dishName ? { ...x, foc: next } : x; }));
  try {
    var res = await supabase.from(config.itemsTable).update({ foc: next })
      .eq(config.itemsFk, config.itemsFkValue).eq('dish_name', dishName);
    if (res.error) throw res.error;
  } catch (e) {
    console.error('[menuItemOps] toggleFoc failed:', e);
    onOptimistic(dishItems.map(function(x){ return x.dish_name === dishName ? { ...x, foc: !next } : x; }));
  }
}

// Re-fetches the parent row's CURRENT menu_section_overrides immediately
// before writing and applies `mutate` to THAT instead of the caller's
// (possibly stale) local snapshot. These three ops each do a read-modify-
// write of the WHOLE overrides blob from whatever `sectionOverrides` the
// caller happened to be holding — two people tagging different dishes
// within a few seconds of each other silently reverted one of them, since
// the second write's base never saw the first tab's change. This doesn't
// fully close the race (a true fix needs a DB-side transaction/RPC), but it
// narrows the window from "however long this tab's been open" down to the
// single round trip between this fetch and the write. If the fetch itself
// fails, throw and let the caller's existing swallow-and-log policy handle
// it — falling back to an empty object here would wipe every OTHER dish's
// override on the next write, a strictly worse outcome than today's rare
// overwrite-the-other-tab's-change race.
async function mergeOverridesForWrite(config, mutate) {
  var cur = await supabase.from(config.parentTable).select('menu_section_overrides').eq('id', config.parentIdValue).single();
  if (cur.error) throw cur.error;
  var base = (cur.data && cur.data.menu_section_overrides) ? cur.data.menu_section_overrides : {};
  return mutate({ ...base });
}

// onOptimistic called immediately (sync); write failure swallowed +
// console.error'd, never throws — matches existing fire-and-forget behavior
// in both files (the chef/sales person sees the tag applied either way;
// a lost persistence write here was already a silent risk before this
// module existed, not something introduced by unifying it).
export async function saveSectionOverride(config, sectionOverrides, dishName, sectionId, onOptimistic, clearMarkers) {
  // sectionId can be a single raw id (legacy/plain shape) OR an array of ids
  // (multi-section tag). Canonicalize here so every caller gets the same
  // shape for free: a 1-item array collapses to a plain scalar (byte-
  // identical to the original single-value behavior — effectiveSectionIdByDish
  // and friends only apply the newer "native wins, array is additive" rule to
  // a GENUINE multi-id tag), and an empty array means "clear", same as a
  // falsy scalar — it can't just be a truthiness check on sectionId itself,
  // since `!![]` is true in JS.
  //
  // Every caller EXCEPT MenuBuilderView.jsx's/EventMenuBuilderView.jsx's own
  // deselect/restore handlers deals only in real tag ids — their `sectionId`
  // is built from normalizeOverrideIds-seeded UI state, so it never carries
  // an exclusion marker (catalogueSection.js's excludeMarkerFor, the per-event
  // "this dish's otherwise-visible placement in section X is suppressed"
  // record). A bare `next[dishName] = sectionId` used to silently DROP any
  // marker the dish already had the moment it was touched by ANY other retag
  // action (add a tag, remove a different tag, bulk "add section from
  // library") — quietly undoing a deselect with no error. `valueFor`
  // re-merges whatever marker(s) are present on the value actually being
  // written FROM (the deselect handler's own `sectionId`, or the live stored
  // value otherwise) with the real ids this call intends, so no write here
  // ever has to know about markers to avoid losing one.
  //
  // `clearMarkers` (restoreDishToThisSection's own use, MenuBuilderView.jsx) is
  // the one deliberate exception: re-including a dish in one placement means
  // DROPPING that one marker, not preserving it — without this, the merge
  // above re-derived the marker from the live stored value (`preserved`)
  // every time, since the caller's own `sectionId` never carries markers
  // either, silently re-writing the exact marker the caller meant to clear
  // and making "tap to restore" a no-op (reported: clicking the unchecked
  // card did nothing).
  var realIds = normalizeOverrideIds(sectionId);
  var callerMarkers = normalizeExcludedIds(sectionId);
  var toClear = clearMarkers || [];
  function valueFor(map) {
    var preserved = normalizeExcludedIds(map[dishName]).filter(function(id){ return toClear.indexOf(id) === -1; });
    var allMarkers = Array.from(new Set(preserved.concat(callerMarkers)));
    var combined = realIds.concat(allMarkers.map(excludeMarkerFor));
    if (combined.length === 0) return null;
    return combined.length === 1 ? combined[0] : combined;
  }
  var next = { ...sectionOverrides };
  var localVal = valueFor(sectionOverrides || {});
  if (localVal) next[dishName] = localVal; else delete next[dishName];
  onOptimistic(next);
  try {
    var toWrite = await mergeOverridesForWrite(config, function(fresh){
      var freshVal = valueFor(fresh);
      if (freshVal) fresh[dishName] = freshVal; else delete fresh[dishName];
      return fresh;
    });
    var res = await supabase.from(config.parentTable).update({ menu_section_overrides: toWrite }).eq('id', config.parentIdValue);
    if (res.error) throw res.error;
  } catch (e) {
    console.error('[menuItemOps] saveSectionOverride failed:', e);
  }
  return next;
}

// Two-stage error policy preserved exactly: the membership lookup THROWS on
// error (nothing persisted yet, safe to propagate); the parentTable
// overrides-write is swallowed + console.error'd (matches both files —
// addCustomDish/addExistingDish call this right after a successful dish
// insert, and must not report "could not add that dish" just because its
// section tag failed to save).
//
// Queries dish_section_links (the true many-to-many join table), not the
// legacy dishes_master.section_id scalar this used to read — that column
// stops being kept in sync the moment a dish's section is touched from the
// Sections tab's additive model, so a section whose membership changed
// since would silently resolve to zero dishes here. Reported: a brand-new
// "Driver Food" section's dish never appeared when brought in from here.
export async function addSectionFromLibrary(config, sectionOverrides, catSectionId, targetId, subIds, onOptimistic) {
  if (!targetId) return; // nothing to browse under without a target pill
  var ids = [catSectionId].concat(subIds || []);
  var names = await fetchDishNamesInSections(ids);
  if (names.length === 0) return;
  // dish_section_links has no is_active column of its own — cross-check
  // against the live active-dish set so a retired dish's leftover
  // membership row never gets swept in here.
  var activeNames = new Set((getAllDishes({ includeInactive: false }) || []).map(function(d){ return d.dish_name; }));
  names = names.filter(function(n){ return activeNames.has(n); });
  if (names.length === 0) return;
  // ADDITIVE, not a clobbering overwrite — a dish swept into this bulk tag
  // can already carry its own multi-section tag (e.g. separately tagged to
  // an extra pill via the Add-dish retag flow); a bare `next[n] = targetId`
  // would silently wipe that out from under it. Caught by adversarial review.
  // Also re-appends any exclusion marker the dish already carries (see
  // saveSectionOverride's own comment above) — this bulk sweep has no idea
  // which dishes it's touching also carry one, so it must preserve blindly,
  // not just when it's the ONLY thing changing a dish's value.
  function addTag(map, n) {
    var cur = normalizeOverrideIds(map[n]);
    if (cur.indexOf(targetId) === -1) cur.push(targetId);
    var markers = normalizeExcludedIds(map[n]);
    var combined = cur.concat(markers.map(excludeMarkerFor));
    map[n] = combined.length === 1 ? combined[0] : combined;
  }
  var next = { ...sectionOverrides };
  names.forEach(function(n){ addTag(next, n); });
  onOptimistic(next);
  try {
    var toWrite = await mergeOverridesForWrite(config, function(fresh){
      names.forEach(function(n){ addTag(fresh, n); });
      return fresh;
    });
    var updRes = await supabase.from(config.parentTable).update({ menu_section_overrides: toWrite }).eq('id', config.parentIdValue);
    if (updRes.error) throw updRes.error;
  } catch (e) {
    console.error('[menuItemOps] saveSectionOverride (bulk) failed:', e);
  }
}

// OPTIMISTIC bulk delete of every item row matching one of `dishNames` in a
// single DB round trip — used to drop every selected dish in a whole
// PACKAGE-DEFAULT section at once (real event_items/proposal_items rows,
// unlike removeAdHocSection below which only ever clears tags). Throws on
// error; caller catches, refetches via its own loadItems(), and shows its
// own message — same contract as toggleDishItem's delete branch.
export async function removeSectionItems(config, dishItems, dishNames, onOptimistic) {
  var names = {};
  (dishNames || []).forEach(function(n){ names[n] = true; });
  var nextItems = dishItems.filter(function(x){ return !names[x.dish_name]; });
  if (nextItems.length === dishItems.length) return { nextItems: dishItems };
  onOptimistic(nextItems);
  var del = await supabase.from(config.itemsTable).delete()
    .eq(config.itemsFk, config.itemsFkValue).in('dish_name', dishNames);
  if (del.error) throw del.error;
  return { nextItems: nextItems };
}

// Swallowed write error, matches both files — removing an ad-hoc pill only
// clears tags (metadata), nothing is deselected/deleted.
export async function removeAdHocSection(config, sectionOverrides, grp, onOptimistic) {
  var ids = [grp.id].concat((grp.subGroups || []).map(function(sg){ return sg.id; }));
  // A dish's tag can be a multi-section array now — only strip the id(s)
  // that actually point at THIS removed pill, keeping any other tag the
  // dish separately carries (e.g. an extra pill unrelated to this one),
  // instead of a bare `delete` that used to only ever match a plain scalar
  // and silently left an array-valued tag dangling. Caught by adversarial
  // review. Returns whether anything actually changed.
  function stripIds(map) {
    var ch = false;
    Object.keys(map).forEach(function(name){
      var cur = normalizeOverrideIds(map[name]);
      var kept = cur.filter(function(id){ return ids.indexOf(id) === -1; });
      if (kept.length === cur.length) return;
      ch = true;
      // Re-append any exclusion marker (see saveSectionOverride's own
      // comment) — this only ever strips REAL tag ids pointing at the
      // removed pill; a marker for a completely unrelated section must
      // survive even when a dish's real tags all get cleared here.
      var markers = normalizeExcludedIds(map[name]);
      var combined = kept.concat(markers.map(excludeMarkerFor));
      if (combined.length === 0) delete map[name]; else map[name] = combined.length === 1 ? combined[0] : combined;
    });
    return ch;
  }
  var next = { ...sectionOverrides };
  var changed = stripIds(next);
  if (!changed) return;
  onOptimistic(next);
  try {
    var toWrite = await mergeOverridesForWrite(config, function(fresh){
      stripIds(fresh);
      return fresh;
    });
    var res = await supabase.from(config.parentTable).update({ menu_section_overrides: toWrite }).eq('id', config.parentIdValue);
    if (res.error) throw res.error;
  } catch (e) {
    console.error('[menuItemOps] removeAdHocSection failed:', e);
  }
}
