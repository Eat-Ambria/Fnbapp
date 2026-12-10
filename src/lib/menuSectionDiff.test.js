import { describe, it, expect } from 'vitest';
import {
  buildPkgCatalogueInfoByCatId,
  buildCatalogueIdsByPkgDishName,
  buildNoAutoSelectDishNames,
  unplacedDishNames,
  placementRowsToSeed,
  computeSectionDiffEntries,
  groupSectionDiffByDept,
  groupSectionDiffByPackageSection,
  classifyEventMenuData,
  classifyPkgWeddingOnlyDishNames,
  stripWeddingOnlyCatalogueIds,
} from './menuSectionDiff.js';

var SALES_DEPTS = [{ id: 'kit' }, { id: 'svc' }, { id: 'bev' }];

function dept(catId) {
  // Simple stand-in for resolveDeptForOverrideTarget in these tests: every
  // catalogue id starting 'bev' is beverages, everything else kitchen.
  return catId.indexOf('bev') === 0 ? 'bev' : 'kit';
}

var catalogueSections = [
  { id: 'soup', name: 'Soup Station', no_auto_select: true },
  { id: 'mains', name: 'Indian Main Course' },
  { id: 'mains-sub', name: 'Hyderabadi', parent_section_id: 'mains' },
  { id: 'chaat', name: 'Chaat Station' },
  { id: 'bev1', name: 'Aerated Soft Drinks' },
  { id: 'adhoc-under-mains', name: 'Live Pasta Station', parent_section_id: 'mains' },
  { id: 'adhoc-orphan', name: 'Sushi Counter' },
  { id: 'cyclic-a', name: 'Cyclic A', parent_section_id: 'cyclic-b' },
  { id: 'cyclic-b', name: 'Cyclic B', parent_section_id: 'cyclic-a' },
];

var pkgSecs = [
  { name: 'Soup Station', catalogue_section_id: 'soup', dishes: ['Tomato Soup', 'Sweet Corn Soup'] },
  {
    name: 'Indian Main Course', catalogue_section_id: 'mains', dishes: ['Dal Makhani'],
    subsections: [{ name: 'Hyderabadi', catalogue_section_id: 'mains-sub', dishes: ['Hyderabadi Biryani'] }],
  },
  { name: 'Chaat Station', catalogue_section_id: 'chaat', dishes: ['Aloo Tikki Chaat'] },
  { name: 'Mocktails', dishes: ['Virgin Mojito'] }, // no catalogue_section_id and no name match -> unlinked
];

describe('buildPkgCatalogueInfoByCatId / buildCatalogueIdsByPkgDishName', function () {
  it('resolves top sections and subsections by id, and the reverse dish->ids map', function () {
    var info = buildPkgCatalogueInfoByCatId(pkgSecs, catalogueSections);
    expect(Array.from(info.soup.dishNames)).toEqual(['Tomato Soup', 'Sweet Corn Soup']);
    expect(info['mains-sub'].isSub).toBe(true);
    expect(info['mains-sub'].topSectionName).toBe('Indian Main Course');
    var byName = buildCatalogueIdsByPkgDishName(info);
    expect(byName['Dal Makhani']).toEqual(['mains']);
  });
});

describe('buildNoAutoSelectDishNames', function () {
  var allDishes = [
    { dish_name: 'Tomato Soup', section_id: 'soup' },
    { dish_name: 'Sweet Corn Soup', section_id: 'soup' },
    { dish_name: 'Jeera Rice', no_auto_select: true },
    { dish_name: 'Dal Makhani', section_id: 'mains' },
  ];
  it('flags section-level and dish-level no-auto-select, with package overrides winning', function () {
    var out = buildNoAutoSelectDishNames(catalogueSections, allDishes, {});
    expect(out.has('Tomato Soup')).toBe(true);
    expect(out.has('Jeera Rice')).toBe(true);
    expect(out.has('Dal Makhani')).toBe(false);
  });
  it('package override can force a dish IN or OUT regardless of the catalogue default', function () {
    var forcedOut = buildNoAutoSelectDishNames(catalogueSections, allDishes, { 'Tomato Soup': false });
    expect(forcedOut.has('Tomato Soup')).toBe(false);
    var forcedIn = buildNoAutoSelectDishNames(catalogueSections, allDishes, { 'Dal Makhani': true });
    expect(forcedIn.has('Dal Makhani')).toBe(true);
  });
});

describe('unplacedDishNames / placementRowsToSeed', function () {
  it('finds dishes with zero placements anywhere, and seeds only those at their native ids', function () {
    var placements = [{ dish_name: 'Dal Makhani', catalogue_section_id: 'mains' }];
    var names = ['Dal Makhani', 'Aloo Tikki Chaat'];
    expect(unplacedDishNames(names, placements)).toEqual(['Aloo Tikki Chaat']);
    var seeds = placementRowsToSeed(placements, names, { 'Dal Makhani': ['mains'], 'Aloo Tikki Chaat': ['chaat'] });
    expect(seeds).toEqual([{ dish_name: 'Aloo Tikki Chaat', catalogue_section_id: 'chaat' }]);
  });
  it('does not re-seed a dish that already has a placement at ANY of its native ids', function () {
    var placements = [{ dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'phera' }];
    var seeds = placementRowsToSeed(placements, ['Assorted Soft Drinks'], { 'Assorted Soft Drinks': ['assembly', 'phera'] });
    expect(seeds).toEqual([]);
  });
  it('de-dupes within one call for a dish native to the same id twice', function () {
    var seeds = placementRowsToSeed([], ['X'], { X: ['a', 'a'] });
    expect(seeds).toEqual([{ dish_name: 'X', catalogue_section_id: 'a' }]);
  });
});

describe('computeSectionDiffEntries', function () {
  it('a dish removed from one of its two placements is NOT a false removal at the other', function () {
    var info = { shared: { name: 'Shared Section', dishNames: new Set(['Soft Drinks']) } };
    var placements = [{ dish_name: 'Soft Drinks', catalogue_section_id: 'other' }]; // only at 'other', not 'shared'
    var entries = computeSectionDiffEntries({ placements: placements, pkgCatalogueInfoByCatId: info, catalogueSections: catalogueSections, resolveDept: dept });
    var sharedEntry = entries.find(function (e) { return e.catId === 'shared'; });
    expect(sharedEntry.removed).toEqual(['Soft Drinks']);
    expect(sharedEntry.wholeSectionRemoved).toBe(false); // baseline.size is 1, threshold requires > 1
  });

  it('no_auto_select dishes do not count as removed when unpicked, but DO count as added when picked', function () {
    var info = { soup: { name: 'Soup Station', dishNames: new Set(['Tomato Soup', 'Sweet Corn Soup']) } };
    var noAuto = new Set(['Tomato Soup', 'Sweet Corn Soup']);
    var placements = [{ dish_name: 'Tomato Soup', catalogue_section_id: 'soup' }];
    var entries = computeSectionDiffEntries({ placements: placements, pkgCatalogueInfoByCatId: info, noAutoSelectDishNames: noAuto, catalogueSections: catalogueSections, resolveDept: dept });
    var e = entries.find(function (x) { return x.catId === 'soup'; });
    expect(e.added).toEqual(['Tomato Soup']);
    expect(e.removed).toEqual([]);
  });

  it('whole-section-removed threshold is baseline > 1 AND every dish gone — exactly 2 trips it, exactly 1 does not', function () {
    var info = {
      two: { name: 'Two Dish Section', dishNames: new Set(['A', 'B']) },
      one: { name: 'One Dish Section', dishNames: new Set(['C']) },
    };
    var entries = computeSectionDiffEntries({ placements: [], pkgCatalogueInfoByCatId: info, catalogueSections: catalogueSections, resolveDept: dept });
    expect(entries.find(function (e) { return e.catId === 'two'; }).wholeSectionRemoved).toBe(true);
    expect(entries.find(function (e) { return e.catId === 'one'; }).wholeSectionRemoved).toBe(false);
  });

  it('ignores a placement with a null catalogue_section_id', function () {
    var entries = computeSectionDiffEntries({ placements: [{ dish_name: 'X', catalogue_section_id: null }], pkgCatalogueInfoByCatId: {}, catalogueSections: catalogueSections, resolveDept: dept });
    expect(entries).toEqual([]);
  });
});

describe('groupSectionDiffByDept reconciles with groupSectionDiffByPackageSection', function () {
  var info = buildPkgCatalogueInfoByCatId(pkgSecs, catalogueSections);
  var placements = [
    { dish_name: 'Dal Makhani', catalogue_section_id: 'adhoc-under-mains' }, // added, rolls up under Indian Main Course
    { dish_name: 'Something Else', catalogue_section_id: 'adhoc-orphan' },  // added, no linked ancestor -> outside
    { dish_name: 'Hyderabadi Biryani', catalogue_section_id: 'cyclic-a' },  // added, cyclic parent chain -> outside, must not infinite-loop
  ];
  var entries = computeSectionDiffEntries({ placements: placements, pkgCatalogueInfoByCatId: info, catalogueSections: catalogueSections, resolveDept: dept });

  it('groupSectionDiffByDept reproduces the exact added/{name,catId} and removedSections/excluded shape', function () {
    var byDept = groupSectionDiffByDept(entries, SALES_DEPTS);
    expect(byDept.kit.added).toEqual(expect.arrayContaining([{ name: 'Dal Makhani', catId: 'adhoc-under-mains' }]));
    // Soup Station has a 2-dish baseline, both gone -> whole section removed.
    // Chaat Station and the top-level "mains" id each have only a 1-dish
    // baseline (the >1 threshold excludes them) -> individual excluded entries.
    expect(byDept.kit.removedSections.map(function (s) { return s.name; })).toEqual(['Soup Station']);
    expect(byDept.kit.excluded).toEqual(expect.arrayContaining([
      { name: 'Aloo Tikki Chaat', sectionName: 'Chaat Station' },
      { name: 'Dal Makhani', sectionName: 'Indian Main Course' },
    ]));
  });

  it('groupSectionDiffByPackageSection rolls an ad-hoc id under its linked ancestor, and buckets an unlinked one as outside', function () {
    var byPkg = groupSectionDiffByPackageSection({ entries: entries, pkgSections: pkgSecs, catalogueSections: catalogueSections });
    var mainsSection = byPkg.sections.find(function (s) { return s.label === 'Indian Main Course'; });
    // Dal Makhani is added at 'adhoc-under-mains' (an ad-hoc id that rolls up
    // under this same top section) AND separately removed at its own native
    // 'mains' id -- both land in this one section, so the net-out pass below
    // cancels it out as a same-section move rather than showing "+Dal
    // Makhani / -Dal Makhani" in one box. See the next test for that pass
    // directly, and 'reconciliation' further below for how this makes the
    // package-section view's totals legitimately diverge from the dept view's.
    expect(mainsSection.added).not.toContain('Dal Makhani');
    expect(mainsSection.removed).not.toContain('Dal Makhani');
    expect(byPkg.outside.length).toBe(2); // 'Something Else' (orphan) and 'Hyderabadi Biryani' (cyclic, terminates safely)
    expect(byPkg.notCompared).toEqual(['Mocktails']);
  });

  it('nets out a dish added at one catalogue id and removed at another when both roll up under the same top section, leaving an unrelated removal in that section untouched', function () {
    var info2 = buildPkgCatalogueInfoByCatId(pkgSecs, catalogueSections);
    // Hyderabadi Biryani moved from its native 'mains-sub' to the parent
    // 'mains' id (same top section either way) -- nets out to no change.
    // Dal Makhani (native to 'mains', no placement at all) is a genuine,
    // unrelated removal that must survive the net-out untouched.
    var entries2 = computeSectionDiffEntries({
      placements: [{ dish_name: 'Hyderabadi Biryani', catalogue_section_id: 'mains' }],
      pkgCatalogueInfoByCatId: info2, catalogueSections: catalogueSections, resolveDept: dept,
    });
    var byPkg = groupSectionDiffByPackageSection({ entries: entries2, pkgSections: pkgSecs, catalogueSections: catalogueSections });
    var mainsSection = byPkg.sections.find(function (s) { return s.label === 'Indian Main Course'; });
    expect(mainsSection.added).not.toContain('Hyderabadi Biryani');
    expect(mainsSection.removed).not.toContain('Hyderabadi Biryani');
    expect(mainsSection.removed).toEqual(['Dal Makhani']);
  });

  it('reconciliation: package-section view nets out a same-section move; dept view (the live FP editor’s own grouping, unchanged) still reports it as a plain add/remove pair', function () {
    var byDept = groupSectionDiffByDept(entries, SALES_DEPTS);
    var byPkg = groupSectionDiffByPackageSection({ entries: entries, pkgSections: pkgSecs, catalogueSections: catalogueSections });
    var deptAddedTotal = Object.keys(byDept).reduce(function (sum, k) { return sum + byDept[k].added.length; }, 0);
    var pkgAddedTotal = byPkg.sections.reduce(function (sum, s) { return sum + s.added.length; }, 0)
      + byPkg.outside.reduce(function (sum, s) { return sum + s.added.length; }, 0);
    // Dal Makhani is the one dish netted out above -- the two totals now
    // deliberately differ by exactly that one dish, not by accident.
    expect(deptAddedTotal - pkgAddedTotal).toBe(1);
  });
});

describe('classifyEventMenuData', function () {
  it('tiers an event with no package at all', function () {
    expect(classifyEventMenuData({ pkgName: null }).tier).toBe('no_package');
  });
  it('tiers an uninitialized event with an empty raw menu as "default"', function () {
    expect(classifyEventMenuData({ pkgName: 'X', eventItemsInitialized: false, rawMenu: [] }).tier).toBe('default');
  });
  it('tiers an uninitialized event whose raw menu differs from the package default as "legacy"', function () {
    expect(classifyEventMenuData({ pkgName: 'X', eventItemsInitialized: false, rawMenu: ['Custom Dish'], rawMenuEqualsPackageDefault: false }).tier).toBe('legacy');
  });
  it('tiers an initialized event with zero event_items as "empty"', function () {
    expect(classifyEventMenuData({ pkgName: 'X', eventItemsInitialized: true, itemCount: 0 }).tier).toBe('empty');
  });
  it('tiers an initialized event with unplaced dishes as "partial", else "full"', function () {
    expect(classifyEventMenuData({ pkgName: 'X', eventItemsInitialized: true, itemCount: 5, unplacedCount: 2 }).tier).toBe('partial');
    expect(classifyEventMenuData({ pkgName: 'X', eventItemsInitialized: true, itemCount: 5, unplacedCount: 0 }).tier).toBe('full');
  });
});

describe('classifyPkgWeddingOnlyDishNames', function () {
  it('exclusive: a dish ONLY ever listed under Assembly Menu/Phera Menu in this package', function () {
    var secs = [{ name: 'Assembly Menu', dishes: ['Finger Sandwiches'] }];
    var out = classifyPkgWeddingOnlyDishNames(secs);
    expect(out.exclusive).toEqual({ 'Finger Sandwiches': true });
    expect(out.multiHome).toEqual({});
  });

  it('multiHome: a dish ALSO listed under a different section of the same package', function () {
    var secs = [
      { name: 'Assembly Menu', dishes: ['Mineral Water 250ml'] },
      { name: 'Beverages', dishes: ['Mineral Water 250ml'] },
    ];
    var out = classifyPkgWeddingOnlyDishNames(secs);
    expect(out.exclusive).toEqual({});
    expect(out.multiHome).toEqual({ 'Mineral Water 250ml': true });
  });

  it('checks subsections too, on both the wedding-only side and the "other section" side', function () {
    var secs = [
      { name: 'Starters', dishes: [], subsections: [{ name: 'Phera Menu', dishes: ['Namak Pare'] }] },
      { name: 'Snacks', dishes: [], subsections: [{ name: 'Namkeen', dishes: ['Namak Pare'] }] },
    ];
    var out = classifyPkgWeddingOnlyDishNames(secs);
    expect(out.multiHome).toEqual({ 'Namak Pare': true });
  });

  it('a dish never listed under Assembly Menu/Phera Menu at all appears in neither set', function () {
    var secs = [{ name: 'Beverages', dishes: ['Cappuccino'] }];
    var out = classifyPkgWeddingOnlyDishNames(secs);
    expect(out.exclusive).toEqual({});
    expect(out.multiHome).toEqual({});
  });
});

describe('stripWeddingOnlyCatalogueIds', function () {
  var catSecs = [
    { id: 'cat-assembly', name: 'Assembly Menu' },
    { id: 'cat-bev', name: 'Beverages' },
  ];
  var pkgSecsForInfo = [
    { name: 'Assembly Menu', catalogue_section_id: 'cat-assembly', dishes: ['Mineral Water 250ml'] },
    { name: 'Beverages', catalogue_section_id: 'cat-bev', dishes: ['Mineral Water 250ml'] },
  ];
  var info = buildPkgCatalogueInfoByCatId(pkgSecsForInfo, catSecs);
  var rawByDish = buildCatalogueIdsByPkgDishName(info);

  it('drops the Assembly Menu/Phera Menu catalogue id from a multi-home dish, keeping its other native id', function () {
    var out = stripWeddingOnlyCatalogueIds(rawByDish, info, 'Corporate');
    expect(out['Mineral Water 250ml']).toEqual(['cat-bev']);
  });

  it('is a pure no-op passthrough for a Wedding event', function () {
    var out = stripWeddingOnlyCatalogueIds(rawByDish, info, 'Wedding');
    expect(out).toBe(rawByDish);
  });

  it('is a pure no-op passthrough when no eventType is passed at all', function () {
    var out = stripWeddingOnlyCatalogueIds(rawByDish, info, undefined);
    expect(out).toBe(rawByDish);
  });

  it('drops a dish entirely (no key at all) when its ONLY native id was the wedding-only one', function () {
    var exclusiveInfo = buildPkgCatalogueInfoByCatId(
      [{ name: 'Assembly Menu', catalogue_section_id: 'cat-assembly', dishes: ['Finger Sandwiches'] }],
      catSecs
    );
    var exclusiveByDish = buildCatalogueIdsByPkgDishName(exclusiveInfo);
    var out = stripWeddingOnlyCatalogueIds(exclusiveByDish, exclusiveInfo, 'Corporate');
    expect(Object.prototype.hasOwnProperty.call(out, 'Finger Sandwiches')).toBe(false);
  });
});
