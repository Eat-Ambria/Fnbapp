// Ambria FnB — shared menu-vs-package-baseline diff logic.
//
// Extracted from EventMenuBuilderView.jsx's menuDiffByDept (placements-mode
// branch only — the non-placements fallback branch stays where it is; see
// that file's own comment on why). Every function here is pure: no
// Supabase, no React, plain data in and out — so the live single-event
// Function Plan editor and Menu Packages' Reports & Analysis batch report
// call the SAME code and can never silently drift apart. See
// menuSectionDiff.test.js for the reconciliation test that guards this.

// ── Package section -> real catalogue id resolution ─────────────────────
// Same id-first/name-second resolution EventMenuBuilderView.jsx already used
// inline — kept as the ONLY resolver of its kind in this codebase (the
// useMenuItemGrouping.js hook has its own, deliberately separate, catalogueIdFor).
export function buildPkgCatalogueInfoByCatId(pkgSecs, catalogueSections) {
  var byId = {};
  (catalogueSections || []).forEach(function (s) { byId[s.id] = s; });
  var byName = {};
  (catalogueSections || []).forEach(function (s) {
    var n = (s.name || '').toLowerCase().trim();
    if (n && !byName[n]) byName[n] = s.id;
  });
  function catIdFor(secLike) {
    if (secLike.catalogue_section_id && byId[secLike.catalogue_section_id]) return secLike.catalogue_section_id;
    return byName[(secLike.name || '').toLowerCase().trim()] || null;
  }
  var out = {};
  function record(id, name, dishes, topSectionId, topSectionName, isSub) {
    if (!id) return;
    if (!out[id]) out[id] = { name: name, dishNames: new Set(), topSectionId: topSectionId, topSectionName: topSectionName, isSub: !!isSub };
    (dishes || []).forEach(function (n) { if (n) out[id].dishNames.add(n); });
  }
  (pkgSecs || []).forEach(function (sec) {
    var topId = catIdFor(sec);
    record(topId, sec.name, sec.dishes, topId, sec.name, false);
    (sec.subsections || []).forEach(function (sub) {
      record(catIdFor(sub), sub.name, sub.dishes, topId, sec.name, true);
    });
  });
  return out;
}

export function buildCatalogueIdsByPkgDishName(pkgCatalogueInfoByCatId) {
  var out = {};
  Object.keys(pkgCatalogueInfoByCatId || {}).forEach(function (catId) {
    pkgCatalogueInfoByCatId[catId].dishNames.forEach(function (name) {
      (out[name] = out[name] || []).push(catId);
    });
  });
  return out;
}

// ── Wedding-only section classification (Assembly Menu / Phera Menu) ────
// A package's own "Assembly Menu"/"Phera Menu" section (top-level or
// subsection, case/whitespace-insensitive name match) is a DISPLAY GROUPING
// specific to this one package — a dish can appear there AND, independently,
// under a totally different section of the SAME package (e.g. "Mineral
// Water 250ml" grouped under both "Assembly Menu" and this package's own
// "Beverages"/"Mineral Water" section) since it's a real wedding-counter
// item that also happens to be a normal catering staple. For a non-Wedding
// event that dish has a real OTHER home in this package — only its Assembly/
// Phera placement should disappear, not the dish itself (user-reported,
// 2026-12-10: the first version of this rule dropped the dish everywhere,
// stripping it out of Beverages/Tea/Coffee too, just because it also sits
// in Assembly Menu).
// `exclusive`: dish names that ONLY ever appear under Assembly Menu/Phera
// Menu in this package — nowhere else to live, so filterAutoSeedable drops
// them from event_items entirely for a non-Wedding event (same as before).
// `multiHome`: dish names that ALSO appear under some other section of this
// same package — stays selected; only its placement at the real Assembly
// Menu/Phera Menu catalogue id is suppressed, via stripWeddingOnlyCatalogueIds
// below, while its other section's placement is seeded/kept normally.
var WEDDING_ONLY_SECTION_NAMES = { 'assembly menu': true, 'phera menu': true };
export function classifyPkgWeddingOnlyDishNames(pkgSecs) {
  var weddingNames = {}, otherNames = {};
  function visit(sec) {
    var n = (sec && sec.name || '').toLowerCase().trim();
    var isWedding = !!WEDDING_ONLY_SECTION_NAMES[n];
    (sec.dishes || []).forEach(function (d) {
      if (!d) return;
      if (isWedding) weddingNames[d] = true; else otherNames[d] = true;
    });
  }
  (pkgSecs || []).forEach(function (sec) {
    visit(sec);
    (sec.subsections || []).forEach(visit);
  });
  var exclusive = {}, multiHome = {};
  Object.keys(weddingNames).forEach(function (name) {
    if (otherNames[name]) multiHome[name] = true; else exclusive[name] = true;
  });
  return { exclusive: exclusive, multiHome: multiHome };
}

// For a non-Wedding event, drops the real catalogue id(s) that resolve to
// "Assembly Menu"/"Phera Menu" in THIS package's own section list out of
// every dish's native-id array — so a multi-home dish (see above) still
// seeds/keeps its placement at its OTHER native id(s), just never at the
// wedding-only one(s). A pure no-op passthrough for a Wedding event (or no
// eventType at all — Proposals have no function-type concept yet).
export function stripWeddingOnlyCatalogueIds(catalogueIdsByPkgDishName, pkgCatalogueInfoByCatId, eventType) {
  if (!eventType || eventType === 'Wedding') return catalogueIdsByPkgDishName;
  var weddingCatIds = {};
  Object.keys(pkgCatalogueInfoByCatId || {}).forEach(function (catId) {
    var n = (pkgCatalogueInfoByCatId[catId].name || '').toLowerCase().trim();
    if (WEDDING_ONLY_SECTION_NAMES[n]) weddingCatIds[catId] = true;
  });
  if (Object.keys(weddingCatIds).length === 0) return catalogueIdsByPkgDishName;
  var out = {};
  Object.keys(catalogueIdsByPkgDishName || {}).forEach(function (name) {
    var filtered = catalogueIdsByPkgDishName[name].filter(function (id) { return !weddingCatIds[id]; });
    if (filtered.length > 0) out[name] = filtered;
  });
  return out;
}

// ── No-auto-select dish names ────────────────────────────────────────────
// A pick-some-of-many section (Soup Station: pick 2-3 of 8-10) or an
// individually-flagged either-or dish has no single "default" — an unpicked
// one must be invisible to the diff, not a false "removed".
export function buildNoAutoSelectDishNames(catalogueSections, allDishes, pkgNoAutoOverrides) {
  var noAutoIds = new Set((catalogueSections || []).filter(function (s) { return s.no_auto_select; }).map(function (s) { return s.id; }));
  var out = new Set();
  (allDishes || []).forEach(function (d) {
    if (d.no_auto_select || (d.section_id && noAutoIds.has(d.section_id))) out.add(d.dish_name);
  });
  var overrides = pkgNoAutoOverrides || {};
  Object.keys(overrides).forEach(function (name) {
    if (overrides[name]) out.add(name); else out.delete(name);
  });
  return out;
}

// ── Placement self-heal (live) / virtual seed (report) ──────────────────
// Which of these dish names have ZERO real placement rows anywhere — see
// EventMenuBuilderView.jsx's self-heal effect for why "anywhere", not just at
// a dish's native id.
export function unplacedDishNames(dishNames, placements) {
  var placedNames = {};
  (placements || []).forEach(function (p) { if (p && p.dish_name) placedNames[p.dish_name] = true; });
  return (dishNames || []).filter(function (n) { return !placedNames[n]; });
}

// The pure part of menuItemOps.js's seedPlacementsForDishes: which
// {dish_name, catalogue_section_id} pairs are missing. The live path adds
// its own FK column before writing; the report uses these pairs in-memory
// only, as a "what WOULD this event's placements look like" virtual seed —
// same computation, so the two can never disagree about what counts as
// unseeded.
export function placementRowsToSeed(placements, dishNames, dishCatalogueIds) {
  var placedCatIdsByDish = {};
  (placements || []).forEach(function (p) {
    (placedCatIdsByDish[p.dish_name] = placedCatIdsByDish[p.dish_name] || new Set()).add(p.catalogue_section_id);
  });
  var rows = [];
  var seenPair = {};
  (dishNames || []).forEach(function (name) {
    var nativeIds = (dishCatalogueIds || {})[name] || [];
    if (nativeIds.length === 0) return;
    var placedNative = placedCatIdsByDish[name];
    var alreadyHasNative = nativeIds.some(function (id) { return placedNative && placedNative.has(id); });
    if (alreadyHasNative) return;
    nativeIds.forEach(function (catId) {
      if (!catId) return;
      var key = name + '|' + catId;
      if (seenPair[key]) return;
      seenPair[key] = true;
      rows.push({ dish_name: name, catalogue_section_id: catId });
    });
  });
  return rows;
}

// ── The diff itself ───────────────────────────────────────────────────────
// For every real catalogue id either the package or the current placements
// touch: what the package says belongs there by default vs. what's actually
// placed there now. One entry per catalogue id with a genuine change; a dept
// is resolved per-entry (resolveDeptForOverrideTarget is the caller's own —
// passed in, not imported here, to keep this module free of a dependency on
// sectionDept.js's own shape).
export function computeSectionDiffEntries(opts) {
  var placements = opts.placements;
  var pkgCatalogueInfoByCatId = opts.pkgCatalogueInfoByCatId || {};
  var noAutoSelectDishNames = opts.noAutoSelectDishNames || new Set();
  var catalogueSections = opts.catalogueSections || [];
  var resolveDept = opts.resolveDept; // (catId) -> dept string

  var currentByCatId = {};
  (placements || []).forEach(function (p) {
    if (!p || !p.dish_name || !p.catalogue_section_id) return;
    var set = currentByCatId[p.catalogue_section_id] || (currentByCatId[p.catalogue_section_id] = new Set());
    set.add(p.dish_name);
  });
  var allCatIds = new Set(Object.keys(pkgCatalogueInfoByCatId).concat(Object.keys(currentByCatId)));
  var entries = [];
  allCatIds.forEach(function (catId) {
    var info = pkgCatalogueInfoByCatId[catId];
    var dept = (resolveDept ? resolveDept(catId) : null) || 'kit';
    var baseline = new Set();
    if (info) info.dishNames.forEach(function (n) { if (!noAutoSelectDishNames.has(n)) baseline.add(n); });
    var current = currentByCatId[catId] || new Set();
    var added = [];
    current.forEach(function (n) { if (!baseline.has(n)) added.push(n); });
    var removed = [];
    baseline.forEach(function (n) { if (!current.has(n)) removed.push(n); });
    if (added.length === 0 && removed.length === 0) return;
    var catalogueName = (catalogueSections.find(function (s) { return s.id === catId; }) || {}).name || null;
    entries.push({
      catId: catId,
      dept: dept,
      pkgName: (info && info.name) || null,
      catalogueName: catalogueName,
      baselineSize: baseline.size,
      added: added,
      removed: removed,
      wholeSectionRemoved: removed.length === baseline.size && baseline.size > 1,
    });
  });
  return entries;
}

// ── Department-grouped shape — byte-for-byte what EventMenuBuilderView.jsx's
// live menuDiffByDept (placements branch) used to build inline, including
// its two different name fallbacks (raw catId for a removed SECTION, vs.
// 'Extras' for a removed single ENTRY) — both preserved exactly, not
// unified, since FunctionPlanPrintView.jsx is a real live consumer of this
// exact shape.
export function groupSectionDiffByDept(entries, salesDepts) {
  var addedByDept = {}, removedEntriesByDept = {}, removedSectionsByDept = {};
  (entries || []).forEach(function (entry) {
    var sectionName = entry.pkgName || entry.catalogueName;
    if (entry.added.length > 0) {
      var addedList = addedByDept[entry.dept] || (addedByDept[entry.dept] = []);
      entry.added.forEach(function (n) { addedList.push({ name: n, catId: entry.catId }); });
    }
    if (entry.removed.length > 0) {
      if (entry.wholeSectionRemoved) {
        var removalName = sectionName || entry.catId;
        (removedSectionsByDept[entry.dept] = removedSectionsByDept[entry.dept] || []).push({ id: entry.catId, name: removalName, dishes: entry.removed });
      } else {
        var entryName = sectionName || 'Extras';
        entry.removed.forEach(function (n) {
          (removedEntriesByDept[entry.dept] = removedEntriesByDept[entry.dept] || []).push({ name: n, sectionName: entryName });
        });
      }
    }
  });
  var out = {};
  (salesDepts || []).forEach(function (d) {
    var added = addedByDept[d.id] || [];
    var excluded = removedEntriesByDept[d.id] || [];
    var removedSections = removedSectionsByDept[d.id] || [];
    if (added.length === 0 && excluded.length === 0 && removedSections.length === 0) return;
    var kind = ((excluded.length > 0 || removedSections.length > 0) && added.length > 0) ? 'swap'
      : (added.length > 0 ? 'addon' : 'deduction');
    out[d.id] = { added: added, removed: [], kind: kind, newSections: [], removedSections: removedSections, excluded: excluded };
  });
  return out;
}

// ── Package-section-grouped shape — for Reports & Analysis' per-event
// detail. Same entries as groupSectionDiffByDept, re-rolled by the
// package's OWN section names (what prints on the Function Plan) instead of
// department. A catalogue id that isn't itself a package section but has one
// as an ancestor (parent_section_id) rolls up into it; one with no linked
// ancestor at all is reported as "outside the package" rather than dropped.
export function groupSectionDiffByPackageSection(opts) {
  var entries = opts.entries || [];
  var pkgSecs = opts.pkgSections || [];
  var catalogueSections = opts.catalogueSections || [];
  var unsectioned = opts.unsectioned || []; // selected-but-unplaced dish names, report-only

  var byId = {};
  catalogueSections.forEach(function (s) { byId[s.id] = s; });
  var byName = {};
  catalogueSections.forEach(function (s) {
    var n = (s.name || '').toLowerCase().trim();
    if (n && !byName[n]) byName[n] = s.id;
  });
  function catIdFor(secLike) {
    if (secLike.catalogue_section_id && byId[secLike.catalogue_section_id]) return secLike.catalogue_section_id;
    return byName[(secLike.name || '').toLowerCase().trim()] || null;
  }

  var sectionsOut = [];
  var catIdToTopKey = {};
  var notCompared = [];
  pkgSecs.forEach(function (sec, idx) {
    var topKey = 'top:' + idx;
    var topCatId = catIdFor(sec);
    if (topCatId) catIdToTopKey[topCatId] = topKey; else notCompared.push(sec.name);
    (sec.subsections || []).forEach(function (sub) {
      var subCatId = catIdFor(sub);
      if (subCatId) catIdToTopKey[subCatId] = topKey; else notCompared.push(sec.name + ' › ' + sub.name);
    });
    sectionsOut.push({ key: topKey, label: sec.name, added: [], removed: [] });
  });
  var sectionsByKey = {};
  sectionsOut.forEach(function (s) { sectionsByKey[s.key] = s; });

  // Walk parent_section_id up from a catId with no direct package link,
  // looking for a linked ancestor — guarded against a cycle in the
  // catalogue's own parent chain.
  function resolveTopKey(catId) {
    if (catIdToTopKey[catId]) return catIdToTopKey[catId];
    var visited = new Set();
    var cur = byId[catId];
    while (cur && cur.parent_section_id && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (catIdToTopKey[cur.parent_section_id]) return catIdToTopKey[cur.parent_section_id];
      cur = byId[cur.parent_section_id];
    }
    return null;
  }

  var outsideByCatId = {};
  entries.forEach(function (entry) {
    var topKey = resolveTopKey(entry.catId);
    var target;
    if (topKey) {
      target = sectionsByKey[topKey];
    } else {
      var label = entry.pkgName || entry.catalogueName || entry.catId;
      target = outsideByCatId[entry.catId] || (outsideByCatId[entry.catId] = { key: 'outside:' + entry.catId, label: 'Outside the package: ' + label, added: [], removed: [] });
    }
    entry.added.forEach(function (n) { target.added.push(n); });
    entry.removed.forEach(function (n) { target.removed.push(n); });
  });

  // A dish moved between two catalogue ids that both roll up into the SAME
  // top-level package section (e.g. two subsections of one section, or a
  // section and its linked catalogue child) lands in that section's `added`
  // AND `removed` from two different entries above — net those out per name
  // so a same-section move doesn't print as "+Dish / −Dish" in one box, or
  // inflate the list's +N/−N counts. A real cross-SECTION move still shows
  // correctly as a removal in one box and an addition in the other — this
  // only cancels duplicates found within the one merged section itself.
  sectionsOut.forEach(function (s) {
    if (s.added.length === 0 || s.removed.length === 0) return;
    var addedCount = {}, removedCount = {};
    s.added.forEach(function (n) { addedCount[n] = (addedCount[n] || 0) + 1; });
    s.removed.forEach(function (n) { removedCount[n] = (removedCount[n] || 0) + 1; });
    Object.keys(addedCount).forEach(function (n) {
      if (!removedCount[n]) return;
      var cancel = Math.min(addedCount[n], removedCount[n]);
      addedCount[n] -= cancel;
      removedCount[n] -= cancel;
    });
    var nextAdded = [], nextRemoved = [];
    Object.keys(addedCount).forEach(function (n) { for (var i = 0; i < addedCount[n]; i++) nextAdded.push(n); });
    Object.keys(removedCount).forEach(function (n) { for (var i = 0; i < removedCount[n]; i++) nextRemoved.push(n); });
    s.added = nextAdded;
    s.removed = nextRemoved;
  });

  return {
    sections: sectionsOut,
    outside: Object.keys(outsideByCatId).map(function (k) { return outsideByCatId[k]; }),
    unsectioned: unsectioned,
    notCompared: notCompared,
  };
}

// ── Data-quality tier for an event, so the report can badge what kind of
// answer it's giving instead of presenting an approximation as exact.
export function classifyEventMenuData(opts) {
  if (!opts.pkgName) return { tier: 'no_package', label: 'No package / Custom' };
  if (!opts.eventItemsInitialized) {
    if (!opts.rawMenu || opts.rawMenu.length === 0 || opts.rawMenuEqualsPackageDefault) {
      return { tier: 'default', label: 'Package as sold (never customised in app)' };
    }
    return { tier: 'legacy', label: 'Approximate — kitchen-only legacy menu' };
  }
  if (opts.itemCount === 0) return { tier: 'empty', label: 'No dishes selected' };
  if (opts.unplacedCount > 0) return { tier: 'partial', label: 'Partial placement data' };
  return { tier: 'full', label: 'Exact' };
}
