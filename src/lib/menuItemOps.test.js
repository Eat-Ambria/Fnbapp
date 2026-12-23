// Tests for filterAutoSeedable — see its own header comment in menuItemOps.js
// for why it exists (Soup-Station-style "pick 2-3 of 8-10" sections/dishes
// must never be bulk-added as a package's auto-selected defaults).
//
// supabase.js's `supabase` singleton is mocked so these never make a real
// network call — the dish-level (dishes_master.no_auto_select) and
// PACKAGE-OVERRIDE-level (MENU_PACKAGE_NO_AUTO_OVERRIDES) filtering both run
// entirely off in-memory state (getAllDishes/DISH_MASTER, same fixture
// mechanism recipeData.test.js already uses); only the whole-CATALOGUE-
// SECTION-level exclusion needs the mocked `dish_catalogue_sections` query.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setDishMaster } from '../data/recipeData.js';
import { MENU_PACKAGE_NO_AUTO_OVERRIDES, MENU_PACKAGE_SECTIONS } from '../data/menuPackages.js';
import { excludeMarkerFor } from './catalogueSection.js';

var noAutoSectionIds = [];
var dbCalls = [];
var freshOverridesRow = {}; // menu_section_overrides the mocked "fresh read" (.select().eq().single()) returns
var dishesMasterRows = []; // unused now addSectionFromLibrary reads dish_section_links instead — kept so the old .in().eq() mock shape still resolves if anything else exercises it
var dishSectionLinksRows = []; // rows addSectionFromLibrary's fetchDishNamesInSections (dish_section_links) returns
// toggleDishItem/addDishItem's upsert+ignoreDuplicates race guard — true
// simulates PostgREST's real response when ON CONFLICT DO NOTHING actually
// fired (nothing inserted, so .select().maybeSingle() sees zero rows: data
// null, error null), false simulates an ordinary successful insert.
var upsertShouldConflict = false;
// A genuine, unrelated DB failure (not the conflict no-op case above) — must
// still propagate as a real thrown error, not get swallowed the same way.
var upsertShouldFailWith = null; // {code, message} | null
vi.mock('./supabase.js', () => ({
  supabase: {
    from(table) {
      return {
        select() {
          return {
            eq() {
              return {
                single() {
                  return Promise.resolve({ data: { menu_section_overrides: freshOverridesRow }, error: null });
                },
                // dish_catalogue_sections' no-auto-select query (filterAutoSeedable)
                // awaits the eq() call directly, with no .single() — give the
                // returned object both shapes (then/single) so either caller works.
                then(resolve) {
                  if (table !== 'dish_catalogue_sections') { resolve({ data: [], error: null }); return; }
                  resolve({ data: noAutoSectionIds.map(function (id) { return { id: id }; }), error: null });
                },
              };
            },
            in(col, values) {
              // fetchDishNamesInSections awaits select().in() directly (no .eq());
              // table-gated the same way the dish_catalogue_sections then() above is.
              if (table === 'dish_section_links') return Promise.resolve({ data: dishSectionLinksRows, error: null });
              return {
                eq() { return Promise.resolve({ data: dishesMasterRows, error: null }); },
              };
            },
          };
        },
        delete() {
          return {
            eq(fk, fkValue) {
              // Three real call shapes share this first .eq(): bulk removal
              // chains a second .in(col, values) (addSectionFromLibrary/
              // removeAdHocSection); toggleDishItem's single-dish removal
              // chains a second .eq(col, value) and resolves there;
              // toggleDishPlacement's scoped-placement removal chains a
              // THIRD .eq(col2, value2) (dish_name, then catalogue_section_id)
              // before resolving. The second .eq()'s own return is both
              // awaitable (a thenable, so a bare 2-level chain behaves
              // exactly as before) AND itself chainable with one more .eq(),
              // recording col2/value2 onto the same dbCalls entry rather than
              // pushing a second, disconnected one.
              var chained = {
                in(col, values) {
                  dbCalls.push({ table: table, op: 'delete', fk: fk, fkValue: fkValue, col: col, values: values.slice() });
                  return Promise.resolve({ error: null });
                },
                eq(col, value) {
                  var call = { table: table, op: 'delete', fk: fk, fkValue: fkValue, col: col, value: value };
                  return {
                    eq(col2, value2) {
                      call.col2 = col2; call.value2 = value2;
                      dbCalls.push(call);
                      return Promise.resolve({ error: null });
                    },
                    then(resolve, reject) {
                      dbCalls.push(call);
                      resolve({ error: null });
                    },
                  };
                },
              };
              return chained;
            },
          };
        },
        insert(rows) {
          return {
            select() {
              dbCalls.push({ table: table, op: 'insert', rows: rows.map(function (r) { return { ...r }; }) });
              return Promise.resolve({ data: rows, error: null });
            },
          };
        },
        upsert(rowOrRows, opts) {
          return {
            select() {
              return {
                maybeSingle() {
                  dbCalls.push({ table: table, op: 'upsert', row: { ...rowOrRows }, opts: opts });
                  if (upsertShouldFailWith) {
                    return Promise.resolve({ data: null, error: upsertShouldFailWith });
                  }
                  if (upsertShouldConflict) {
                    // ON CONFLICT DO NOTHING actually fired — maybeSingle
                    // reports zero rows as data:null, error:null (no error
                    // code to sniff), unlike .single()'s PGRST116.
                    return Promise.resolve({ data: null, error: null });
                  }
                  return Promise.resolve({ data: { ...rowOrRows, id: 'new-row-id' }, error: null });
                },
                // seedPlacementsForDishes' bulk upsert awaits select() directly
                // (no .maybeSingle() — it inserts a whole array of rows at
                // once, not one row it expects back as a single object).
                then(resolve) {
                  dbCalls.push({ table: table, op: 'upsert', rows: rowOrRows.map(function (r) { return { ...r }; }), opts: opts });
                  if (upsertShouldFailWith) { resolve({ data: null, error: upsertShouldFailWith }); return; }
                  resolve({ data: rowOrRows.map(function (r, i) { return { ...r, id: 'new-row-id-' + i }; }), error: null });
                },
              };
            },
          };
        },
        update(fields) {
          return {
            eq(col, value) {
              dbCalls.push({ table: table, op: 'update', fields: { ...fields }, col: col, value: value });
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  },
}));

const { filterAutoSeedable, loadPackageDefaultItems, computePackageSwitchDiff, saveSectionOverride, addSectionFromLibrary, removeAdHocSection, toggleDishItem, addDishItem, toggleDishPlacement, removeSectionPlacements, seedPlacementsForDishes } = await import('./menuItemOps.js');

const ITEMS_CONFIG = {
  itemsTable: 'event_items', itemsFk: 'event_id', itemsFkValue: 'EVT-1',
  parentTable: 'events', parentIdValue: 'EVT-1', initializedColumn: 'event_items_initialized',
  placementsTable: 'event_item_placements',
};

const PKG_NAME = '__menuitemops_test_pkg__';

describe('filterAutoSeedable', () => {
  beforeEach(() => {
    setDishMaster({});
    delete MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME];
    noAutoSectionIds = [];
    dishSectionLinksRows = [];
  });

  it('keeps a plain dish with no no_auto_select flag anywhere', async () => {
    setDishMaster({ 'Paneer Tikka': { is_active: true } });
    const out = await filterAutoSeedable(['Paneer Tikka'], PKG_NAME);
    expect(out).toEqual(['Paneer Tikka']);
  });

  it('drops a dish flagged no_auto_select on dishes_master itself', async () => {
    setDishMaster({ 'Sweet Corn Soup': { is_active: true, no_auto_select: true } });
    const out = await filterAutoSeedable(['Sweet Corn Soup', 'Paneer Tikka'], PKG_NAME);
    expect(out).toEqual(['Paneer Tikka']);
  });

  it('drops every dish in a WHOLE catalogue section flagged no_auto_select (Soup Station: pick 2-3 of 8-10)', async () => {
    noAutoSectionIds = ['sec_soup_station'];
    setDishMaster({
      'Sweet Corn Soup': { is_active: true, section_id: 'sec_soup_station' },
      'Tamatar Dhaniya Ka Shorba': { is_active: true, section_id: 'sec_soup_station' },
      'Paneer Tikka': { is_active: true, section_id: 'sec_starters' },
    });
    const out = await filterAutoSeedable(['Sweet Corn Soup', 'Tamatar Dhaniya Ka Shorba', 'Paneer Tikka'], PKG_NAME);
    expect(out).toEqual(['Paneer Tikka']);
  });

  it('a package override of true (never auto-select here) drops a dish even with no catalogue-level flag', async () => {
    setDishMaster({ 'Khao Suey': { is_active: true } });
    MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Khao Suey': true };
    const out = await filterAutoSeedable(['Khao Suey'], PKG_NAME);
    expect(out).toEqual([]);
  });

  it('a package override of false (always auto-select here) WINS OUTRIGHT over a catalogue-level no_auto_select flag', async () => {
    setDishMaster({ 'Khao Suey': { is_active: true, no_auto_select: true } });
    MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Khao Suey': false };
    const out = await filterAutoSeedable(['Khao Suey'], PKG_NAME);
    expect(out).toEqual(['Khao Suey']);
  });

  it('a package override of false ALSO wins outright over a whole no_auto_select SECTION, not just a dish-level flag', async () => {
    noAutoSectionIds = ['sec_soup_station'];
    setDishMaster({ 'Khao Suey': { is_active: true, section_id: 'sec_soup_station' } });
    MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Khao Suey': false };
    const out = await filterAutoSeedable(['Khao Suey'], PKG_NAME);
    expect(out).toEqual(['Khao Suey']);
  });

  it('a dish with no override falls back to the dishes_master flag, independent of OTHER dishes in the same package having overrides', async () => {
    setDishMaster({
      'Sweet Corn Soup': { is_active: true, no_auto_select: true }, // no override for this one
      'Khao Suey': { is_active: true, no_auto_select: true }, // overridden to always-select
    });
    MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Khao Suey': false };
    const out = await filterAutoSeedable(['Sweet Corn Soup', 'Khao Suey'], PKG_NAME);
    expect(out).toEqual(['Khao Suey']);
  });

  it('a falsy/missing pkgName never throws and just applies the catalogue-level defaults', async () => {
    setDishMaster({ 'Paneer Tikka': { is_active: true } });
    const out = await filterAutoSeedable(['Paneer Tikka'], null);
    expect(out).toEqual(['Paneer Tikka']);
  });

  it('an empty/null/undefined dishNames list never throws and resolves to an empty array', async () => {
    expect(await filterAutoSeedable([], PKG_NAME)).toEqual([]);
    expect(await filterAutoSeedable(null, PKG_NAME)).toEqual([]);
    expect(await filterAutoSeedable(undefined, PKG_NAME)).toEqual([]);
  });

  describe('wedding-only sections (Assembly Menu / Phera Menu) — package-scoped', () => {
    beforeEach(() => {
      delete MENU_PACKAGE_SECTIONS[PKG_NAME];
    });
    afterEach(() => {
      delete MENU_PACKAGE_SECTIONS[PKG_NAME];
    });

    it('drops a dish that THIS package itself places under its own "Assembly Menu" section, for a non-Wedding event', async () => {
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [{ name: 'Assembly Menu', dishes: ['Finger Sandwiches'] }];
      setDishMaster({ 'Finger Sandwiches': { is_active: true } });
      const out = await filterAutoSeedable(['Finger Sandwiches'], PKG_NAME, 'Corporate');
      expect(out).toEqual([]);
    });

    it('keeps the same dish when eventType is exactly "Wedding"', async () => {
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [{ name: 'Assembly Menu', dishes: ['Finger Sandwiches'] }];
      setDishMaster({ 'Finger Sandwiches': { is_active: true } });
      const out = await filterAutoSeedable(['Finger Sandwiches'], PKG_NAME, 'Wedding');
      expect(out).toEqual(['Finger Sandwiches']);
    });

    it('keeps the same dish when no eventType is passed at all — old call sites (Proposals) are unaffected', async () => {
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [{ name: 'Assembly Menu', dishes: ['Finger Sandwiches'] }];
      setDishMaster({ 'Finger Sandwiches': { is_active: true } });
      const out = await filterAutoSeedable(['Finger Sandwiches'], PKG_NAME);
      expect(out).toEqual(['Finger Sandwiches']);
    });

    it('also checks a nested subsection named "Phera Menu", not just a top-level section', async () => {
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [{ name: 'Starters', dishes: [], subsections: [{ name: 'Phera Menu', dishes: ['Namak Pare'] }] }];
      setDishMaster({ 'Namak Pare': { is_active: true } });
      const out = await filterAutoSeedable(['Namak Pare', 'Paneer Tikka'], PKG_NAME, 'Birthday');
      expect(out).toEqual(['Paneer Tikka']);
    });

    it('fix: a dish globally catalogue-tagged "Assembly Menu" but NOT placed under THIS package\'s own Assembly Menu section is NOT dropped — it stays wherever this package actually puts it', async () => {
      // "Assorted Soft Drinks" carries the catalogue's Assembly Menu TAG in
      // some other package, but in THIS package it's grouped under its own
      // "Beverages" section instead — the whole point of the package-scoped
      // fix (see filterAutoSeedable's comment: the first version used a
      // catalogue-wide tag lookup and wrongly dropped dishes like this).
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [
        { name: 'Assembly Menu', dishes: ['Finger Sandwiches'] },
        { name: 'Beverages', dishes: ['Assorted Soft Drinks'] },
      ];
      setDishMaster({ 'Finger Sandwiches': { is_active: true }, 'Assorted Soft Drinks': { is_active: true } });
      const out = await filterAutoSeedable(['Finger Sandwiches', 'Assorted Soft Drinks'], PKG_NAME, 'Corporate');
      expect(out).toEqual(['Assorted Soft Drinks']);
    });

    it('fix 2: a dish THIS package itself ALSO places under a different, real section (e.g. Beverages) stays selected — only its Assembly/Phera placement should ever disappear, not the dish itself', async () => {
      // "Mineral Water 250ml" sits under both this package's "Assembly Menu"
      // AND its own "Beverages" section — a real catering staple that's also
      // put on the wedding assembly counter. The first version of this rule
      // dropped it from event_items entirely (reported live: stripped it out
      // of the Beverage/Mineral Water section too). classifyPkgWeddingOnlyDishNames'
      // multiHome case means filterAutoSeedable must leave it alone — the
      // placement-level suppression (stripWeddingOnlyCatalogueIds) is what
      // keeps it off the Assembly Menu catalogue id specifically, tested in
      // menuSectionDiff.test.js.
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [
        { name: 'Assembly Menu', dishes: ['Mineral Water 250ml'] },
        { name: 'Beverages', dishes: ['Mineral Water 250ml'] },
      ];
      setDishMaster({ 'Mineral Water 250ml': { is_active: true } });
      const out = await filterAutoSeedable(['Mineral Water 250ml'], PKG_NAME, 'Corporate');
      expect(out).toEqual(['Mineral Water 250ml']);
    });

    it('a dish not present anywhere in this package\'s own sections at all (no MENU_PACKAGE_SECTIONS entry for this package) is never dropped by this rule', async () => {
      setDishMaster({ 'Finger Sandwiches': { is_active: true } });
      const out = await filterAutoSeedable(['Finger Sandwiches'], PKG_NAME, 'Corporate');
      expect(out).toEqual(['Finger Sandwiches']);
    });

    it('the wedding-only exclusion wins outright even over a package override that would otherwise force-select the dish', async () => {
      MENU_PACKAGE_SECTIONS[PKG_NAME] = [{ name: 'Assembly Menu', dishes: ['Finger Sandwiches'] }];
      setDishMaster({ 'Finger Sandwiches': { is_active: true } });
      MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Finger Sandwiches': false };
      const out = await filterAutoSeedable(['Finger Sandwiches'], PKG_NAME, 'Corporate');
      expect(out).toEqual([]);
    });
  });
});

describe('loadPackageDefaultItems', () => {
  beforeEach(() => { dbCalls = []; freshOverridesRow = {}; });

  function row(name, extra) { return Object.assign({ dish_name: name, is_addon: false, ordering: 0 }, extra || {}); }

  it('is purely additive when every current selection is already in the default set (no removal, no DB delete call at all)', async () => {
    const dishItems = [row('Paneer Tikka')];
    const onOptimistic = vi.fn();
    const result = await loadPackageDefaultItems(ITEMS_CONFIG, dishItems, ['Paneer Tikka', 'Dal Makhani'], onOptimistic);
    expect(result.removed).toEqual([]);
    expect(result.added.map(a => a.dish_name)).toEqual(['Dal Makhani']);
    expect(dbCalls.some(c => c.op === 'delete')).toBe(false);
    const next = onOptimistic.mock.calls[0][0].map(x => x.dish_name);
    expect(next.sort()).toEqual(['Dal Makhani', 'Paneer Tikka']);
  });

  it('REMOVES a selected dish that is NOT in the new default set — a custom add-on', async () => {
    const dishItems = [row('Paneer Tikka'), row('Custom Add-on Dish', { is_addon: true })];
    const onOptimistic = vi.fn();
    const result = await loadPackageDefaultItems(ITEMS_CONFIG, dishItems, ['Paneer Tikka'], onOptimistic);
    expect(result.removed).toEqual(['Custom Add-on Dish']);
    expect(result.added).toEqual([]);
    const delCall = dbCalls.find(c => c.op === 'delete');
    expect(delCall.values).toEqual(['Custom Add-on Dish']);
    const next = onOptimistic.mock.calls[0][0].map(x => x.dish_name);
    expect(next).toEqual(['Paneer Tikka']);
  });

  it('REMOVES a package dish that was individually picked from a no-auto-select section, if it is no longer in the filtered default set', async () => {
    // Sweet Corn Soup is a real package dish (is_addon: false) but not part
    // of the auto-seedable default set passed in here — the whole point of
    // this reset: a manually-picked no-auto-select soup gets cleared too.
    const dishItems = [row('Paneer Tikka'), row('Sweet Corn Soup')];
    const result = await loadPackageDefaultItems(ITEMS_CONFIG, dishItems, ['Paneer Tikka'], vi.fn());
    expect(result.removed).toEqual(['Sweet Corn Soup']);
  });

  it('does both an add AND a remove in one call, and never touches a dish present in both the old selection and the new defaults', async () => {
    const dishItems = [row('Paneer Tikka'), row('Old Addon', { is_addon: true, ordering: 7 })];
    const onOptimistic = vi.fn();
    const result = await loadPackageDefaultItems(ITEMS_CONFIG, dishItems, ['Paneer Tikka', 'Dal Makhani'], onOptimistic);
    expect(result.removed).toEqual(['Old Addon']);
    expect(result.added.map(a => a.dish_name)).toEqual(['Dal Makhani']);
    const next = onOptimistic.mock.calls[0][0];
    const paneer = next.find(x => x.dish_name === 'Paneer Tikka');
    expect(paneer.ordering).toBe(0); // the ORIGINAL row object, untouched — not re-inserted
  });

  it('a menu that already exactly matches the default set does nothing at all — no delete, no insert, no onOptimistic call', async () => {
    const dishItems = [row('Paneer Tikka'), row('Dal Makhani')];
    const onOptimistic = vi.fn();
    const result = await loadPackageDefaultItems(ITEMS_CONFIG, dishItems, ['Paneer Tikka', 'Dal Makhani'], onOptimistic);
    expect(result).toEqual({ added: [], removed: [] });
    expect(dbCalls).toEqual([]);
    expect(onOptimistic).not.toHaveBeenCalled();
  });

  it('marks the parent row initialized after a change, via config.parentTable/initializedColumn', async () => {
    await loadPackageDefaultItems(ITEMS_CONFIG, [], ['Paneer Tikka'], vi.fn());
    const updateCall = dbCalls.find(c => c.op === 'update');
    expect(updateCall.table).toBe('events');
    expect(updateCall.fields).toEqual({ event_items_initialized: true });
    expect(updateCall.col).toBe('id');
    expect(updateCall.value).toBe('EVT-1');
  });
});

// Tests for the Dashboard.jsx package-switch reseed decision logic itself —
// see computePackageSwitchDiff's own header comment for the "old package
// stuff bleeding into the new package" bug this exists to close. A gap an
// adversarial review flagged: this logic previously lived inline inside
// Dashboard.jsx's syncEventItemsOnPackageChange with no test at all.
describe('computePackageSwitchDiff', () => {
  beforeEach(() => {
    setDishMaster({});
    delete MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME];
    noAutoSectionIds = [];
  });

  function item(name, isAddon) { return { dish_name: name, is_addon: !!isAddon }; }

  it('THE BLEED BUG ITSELF: a dish common to the OLD and NEW package raw dish lists, but no-auto-select in the new package, is removed — not kept just because it shares a name with something the new package also lists', async () => {
    // Exercises the real filterAutoSeedable too, not just reasoned about —
    // "Sweet Corn Soup" is in both packages' raw lists (simulated by the
    // caller already knowing that; filterAutoSeedable only sees the NEW
    // package's own dish list + its own no_auto_select_overrides), but the
    // NEW package has it flagged "never auto-select here".
    setDishMaster({ 'Sweet Corn Soup': { is_active: true }, 'Paneer Tikka': { is_active: true } });
    MENU_PACKAGE_NO_AUTO_OVERRIDES[PKG_NAME] = { 'Sweet Corn Soup': true };
    const seedDishes = await filterAutoSeedable(['Sweet Corn Soup', 'Paneer Tikka'], PKG_NAME);
    expect(seedDishes).toEqual(['Paneer Tikka']); // confirms the premise: the new package's own filtered defaults exclude it

    const existing = [item('Sweet Corn Soup'), item('Paneer Tikka')]; // both package-sourced, both already selected from the OLD package
    const { toRemove, toAdd } = computePackageSwitchDiff(existing, seedDishes);
    expect(toRemove).toEqual(['Sweet Corn Soup']); // the bleed: removed, not kept
    expect(toAdd).toEqual([]); // Paneer Tikka already present, not re-added
  });

  it('a genuine custom add-on survives a package switch even though it is not in the new package default set at all', () => {
    const existing = [item('Paneer Tikka'), item('Chef Special Platter', true)];
    const { toRemove } = computePackageSwitchDiff(existing, ['Paneer Tikka']);
    expect(toRemove).toEqual([]); // the add-on is NOT removed
  });

  it('an add-on with is_addon null/undefined (a pre-column legacy row) is treated as package-sourced, NOT as a protected add-on', () => {
    const existing = [{ dish_name: 'Old Legacy Dish' }]; // is_addon entirely absent
    const { toRemove } = computePackageSwitchDiff(existing, ['Paneer Tikka']);
    expect(toRemove).toEqual(['Old Legacy Dish']);
  });

  it('adds a new package dish not yet present, and never re-adds (or duplicates) one already present as an add-on under the same name', () => {
    const existing = [item('Chef Special Platter', true)];
    const { toAdd } = computePackageSwitchDiff(existing, ['Chef Special Platter', 'Dal Makhani']);
    expect(toAdd).toEqual(['Dal Makhani']);
  });

  it('a menu that already exactly matches the new seed set does nothing', () => {
    const existing = [item('Paneer Tikka'), item('Dal Makhani')];
    const { toRemove, toAdd } = computePackageSwitchDiff(existing, ['Paneer Tikka', 'Dal Makhani']);
    expect(toRemove).toEqual([]);
    expect(toAdd).toEqual([]);
  });

  it('empty/null existingItems or seedDishes never throws', () => {
    expect(computePackageSwitchDiff([], [])).toEqual({ toRemove: [], toAdd: [] });
    expect(computePackageSwitchDiff(null, null)).toEqual({ toRemove: [], toAdd: [] });
    expect(computePackageSwitchDiff(undefined, undefined)).toEqual({ toRemove: [], toAdd: [] });
  });
});

describe('saveSectionOverride', () => {
  beforeEach(() => { dbCalls = []; freshOverridesRow = {}; });

  it('writes a multi-id array value as-is, both optimistically and to the DB', async () => {
    const onOptimistic = vi.fn();
    const next = await saveSectionOverride(ITEMS_CONFIG, {}, 'Steam Rice', ['cat-driver-food', 'cat-rice-factory'], onOptimistic);
    expect(next).toEqual({ 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] });
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] });
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({ 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] });
  });

  it('an EMPTY array clears the tag, same as a falsy scalar — it must not be stored as a truthy empty list', async () => {
    const onOptimistic = vi.fn();
    const next = await saveSectionOverride(ITEMS_CONFIG, { 'Steam Rice': ['cat-driver-food'] }, 'Steam Rice', [], onOptimistic);
    expect(next).toEqual({});
    expect(onOptimistic).toHaveBeenCalledWith({});
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({});
  });

  it('a plain scalar id still behaves exactly as before (single-value placement, unaffected by the array support added for multi-tagging)', async () => {
    const onOptimistic = vi.fn();
    const next = await saveSectionOverride(ITEMS_CONFIG, {}, 'Custom Dish', 'cat-tandoor', onOptimistic);
    expect(next).toEqual({ 'Custom Dish': 'cat-tandoor' });
  });

  it('a falsy scalar still clears the tag as before', async () => {
    const onOptimistic = vi.fn();
    const next = await saveSectionOverride(ITEMS_CONFIG, { 'Custom Dish': 'cat-tandoor' }, 'Custom Dish', null, onOptimistic);
    expect(next).toEqual({});
  });

  it('merges against a FRESH read of menu_section_overrides, not the stale snapshot passed in — another tag added elsewhere in between survives', async () => {
    freshOverridesRow = { 'Gajar Halwa': 'cat-desserts' }; // written by someone else since this caller's own sectionOverrides snapshot was taken
    const onOptimistic = vi.fn();
    await saveSectionOverride(ITEMS_CONFIG, {}, 'Steam Rice', ['cat-driver-food', 'cat-other'], onOptimistic);
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({ 'Gajar Halwa': 'cat-desserts', 'Steam Rice': ['cat-driver-food', 'cat-other'] });
  });

  it('a 1-item array collapses to a plain scalar — byte-identical shape to the original single-value behavior', async () => {
    const next = await saveSectionOverride(ITEMS_CONFIG, {}, 'Custom Dish', ['cat-tandoor'], vi.fn());
    expect(next).toEqual({ 'Custom Dish': 'cat-tandoor' });
  });

  // --- A deselect handler records a per-event exclusion marker
  // (catalogueSection.js's excludeMarkerFor) for a dish shown under 2+
  // pills. Every OTHER caller of this function (confirmTag, confirmCustom)
  // seeds its `ids` from normalizeOverrideIds, which never includes a
  // marker — so retagging a dish for any unrelated reason used to silently
  // wipe out its exclusion, with no error, the first time the dish was
  // touched again. ---

  it('preserves an existing exclusion marker when the dish is retagged for an unrelated reason', async () => {
    const existing = { 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') };
    freshOverridesRow = existing; // the persisted row this marker was already written to
    const onOptimistic = vi.fn();
    const next = await saveSectionOverride(ITEMS_CONFIG, existing, 'Dahi Ke Sholey', ['cat-new-tag'], onOptimistic);
    expect(next).toEqual({ 'Dahi Ke Sholey': ['cat-new-tag', excludeMarkerFor('sec-snacks')] });
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({ 'Dahi Ke Sholey': ['cat-new-tag', excludeMarkerFor('sec-snacks')] });
  });

  it('preserves an existing exclusion marker even when the caller clears every real tag', async () => {
    const existing = { 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') };
    freshOverridesRow = existing;
    const next = await saveSectionOverride(ITEMS_CONFIG, existing, 'Dahi Ke Sholey', null, vi.fn());
    expect(next).toEqual({ 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') });
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({ 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') });
  });

  it('merges a marker against a FRESH read too, not just the stale snapshot — another tab\'s deselect survives', async () => {
    freshOverridesRow = { 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') }; // added elsewhere since this caller's snapshot was taken
    const onOptimistic = vi.fn();
    await saveSectionOverride(ITEMS_CONFIG, {}, 'Dahi Ke Sholey', ['cat-new-tag'], onOptimistic);
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({ 'Dahi Ke Sholey': ['cat-new-tag', excludeMarkerFor('sec-snacks')] });
  });

  // --- restoreDishToThisSection (MenuBuilderView.jsx's ItemsTab) taps a card
  // kept visible-but-excluded to re-include it in that one placement — this
  // is the one caller that actually WANTS to drop a marker it already has,
  // which the merge above deliberately resists for every other caller. Without
  // clearMarkers, this just re-derived the "preserved" marker from the still-
  // live stored row and wrote it straight back, making the restore tap a
  // silent no-op (reported: clicking the unchecked card did nothing). ---

  it('clearMarkers drops a specific exclusion marker instead of preserving it', async () => {
    const existing = { 'Dahi Ke Sholey': excludeMarkerFor('sec-snacks') };
    freshOverridesRow = existing;
    const next = await saveSectionOverride(ITEMS_CONFIG, existing, 'Dahi Ke Sholey', [], vi.fn(), ['sec-snacks']);
    expect(next).toEqual({});
    const update = dbCalls.find(c => c.op === 'update');
    expect(update.fields.menu_section_overrides).toEqual({});
  });

  it('clearMarkers only drops the named marker, preserving a sibling one and any real tag', async () => {
    const existing = { 'Dahi Ke Sholey': ['cat-new-tag', excludeMarkerFor('sec-snacks'), excludeMarkerFor('sec-other')] };
    freshOverridesRow = existing;
    const next = await saveSectionOverride(ITEMS_CONFIG, existing, 'Dahi Ke Sholey', ['cat-new-tag'], vi.fn(), ['sec-snacks']);
    expect(next).toEqual({ 'Dahi Ke Sholey': ['cat-new-tag', excludeMarkerFor('sec-other')] });
  });
});

// --- toggleDishItem/addDishItem keep dishItems live via a realtime
// subscription specifically so two tabs/devices can work the same event at
// once — both toggling/adding the same dish on within that subscription's
// propagation window used to throw "duplicate key value violates unique
// constraint ..._dish_name_key" on whichever insert landed second. Both now
// upsert with ignoreDuplicates (ON CONFLICT DO NOTHING); maybeSingle reports
// that no-op branch as data:null, error:null rather than a real failure —
// these tests exercise both outcomes. ---

describe('toggleDishItem', () => {
  beforeEach(() => { dbCalls = []; upsertShouldConflict = false; upsertShouldFailWith = null; });

  it('adds a dish via a plain successful upsert, unselected to selected', async () => {
    const onOptimistic = vi.fn();
    const result = await toggleDishItem(ITEMS_CONFIG, [], 'Paneer Tikka', true, onOptimistic);
    expect(result.action).toBe('added');
    expect(result.nextItems.map(x => x.dish_name)).toEqual(['Paneer Tikka']);
    const upsert = dbCalls.find(c => c.op === 'upsert');
    expect(upsert.opts).toEqual({ onConflict: 'event_id,dish_name', ignoreDuplicates: true });
    expect(upsert.row.dish_name).toBe('Paneer Tikka');
  });

  it('a racing duplicate insert (ON CONFLICT DO NOTHING) keeps the optimistic state instead of throwing', async () => {
    upsertShouldConflict = true;
    const onOptimistic = vi.fn();
    const result = await toggleDishItem(ITEMS_CONFIG, [], 'Paneer Tikka', true, onOptimistic);
    expect(result.action).toBe('added');
    expect(result.nextItems.map(x => x.dish_name)).toEqual(['Paneer Tikka']);
    // Called once for the optimistic add, never a second time with a
    // "reconciled" row — there's no real row here to reconcile with.
    expect(onOptimistic).toHaveBeenCalledTimes(1);
  });

  it('still throws a genuine, non-conflict DB error instead of swallowing it', async () => {
    upsertShouldFailWith = { code: '23503', message: 'fk violation' };
    await expect(toggleDishItem(ITEMS_CONFIG, [], 'Paneer Tikka', true, vi.fn())).rejects.toEqual(upsertShouldFailWith);
  });

  it('removing an already-selected dish still works unchanged (delete path untouched by this fix)', async () => {
    const onOptimistic = vi.fn();
    const existing = [{ dish_name: 'Paneer Tikka', is_addon: false }];
    const result = await toggleDishItem(ITEMS_CONFIG, existing, 'Paneer Tikka', true, onOptimistic);
    expect(result.action).toBe('removed');
    expect(result.nextItems).toEqual([]);
  });
});

describe('addDishItem', () => {
  beforeEach(() => { dbCalls = []; upsertShouldConflict = false; upsertShouldFailWith = null; });

  it('adds a dish via a plain successful upsert', async () => {
    const onOptimistic = vi.fn();
    const result = await addDishItem(ITEMS_CONFIG, [], 'Papdi Chaat', onOptimistic);
    expect(result.nextItems.map(x => x.dish_name)).toEqual(['Papdi Chaat']);
    expect(result.row.dish_name).toBe('Papdi Chaat');
    const upsert = dbCalls.find(c => c.op === 'upsert');
    expect(upsert.opts).toEqual({ onConflict: 'event_id,dish_name', ignoreDuplicates: true });
  });

  it('a racing duplicate add (ON CONFLICT DO NOTHING) returns the existing row instead of throwing, without duplicating dishItems', async () => {
    upsertShouldConflict = true;
    const onOptimistic = vi.fn();
    const existing = [{ dish_name: 'Papdi Chaat', is_addon: true }];
    const result = await addDishItem(ITEMS_CONFIG, existing, 'Papdi Chaat', onOptimistic);
    expect(result.nextItems).toBe(existing); // unchanged — nothing new to append
    expect(result.row.dish_name).toBe('Papdi Chaat');
    expect(onOptimistic).not.toHaveBeenCalled();
  });
});

// --- toggleDishPlacement is the core per-pill toggle of the menu-placement
// rebuild: a dish's "section" is now a real event_item_placements row, not
// a guess re-derived from a package definition + a JSON blob of tags/
// markers. Unlike the old exclusion-marker convention, a scoped removal is
// just deleting the one row that represented that one placement — no
// marker, no merge-on-write. ---

describe('toggleDishPlacement', () => {
  beforeEach(() => { dbCalls = []; upsertShouldConflict = false; upsertShouldFailWith = null; });

  it('placing a brand-new dish selects it AND adds its one placement', async () => {
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await toggleDishPlacement(ITEMS_CONFIG, [], [], 'Papdi Chaat', 'cat-chaat-station', true, onItems, onPlacements);
    expect(result.action).toBe('added-placement');
    expect(result.nextItems.map(x => x.dish_name)).toEqual(['Papdi Chaat']);
    expect(result.nextPlacements).toEqual([{ event_id: 'EVT-1', dish_name: 'Papdi Chaat', catalogue_section_id: 'cat-chaat-station', id: 'new-row-id' }]);
    const upsert = dbCalls.find(c => c.op === 'upsert' && c.table === 'event_item_placements');
    expect(upsert.opts).toEqual({ onConflict: 'event_id,dish_name,catalogue_section_id', ignoreDuplicates: true });
  });

  it('adding a second placement to an already-selected dish does not re-select it', async () => {
    const existingItems = [{ dish_name: 'Mineral Water 250ml', is_addon: false }];
    const existingPlacements = [{ event_id: 'EVT-1', dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-beverages' }];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await toggleDishPlacement(ITEMS_CONFIG, existingItems, existingPlacements, 'Mineral Water 250ml', 'cat-assembly-menu', true, onItems, onPlacements);
    expect(result.action).toBe('added-placement');
    expect(result.nextItems).toBe(existingItems); // untouched — already selected
    expect(result.nextPlacements.length).toBe(2);
    const itemsUpsert = dbCalls.find(c => c.op === 'upsert' && c.table === 'event_items');
    expect(itemsUpsert).toBeUndefined(); // never re-inserted
  });

  it('unchecking one of 2+ placements removes only that one, keeping the dish selected', async () => {
    const items = [{ dish_name: 'Mineral Water 250ml', is_addon: false }];
    const placements = [
      { event_id: 'EVT-1', dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-beverages' },
      { event_id: 'EVT-1', dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-assembly-menu' },
    ];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await toggleDishPlacement(ITEMS_CONFIG, items, placements, 'Mineral Water 250ml', 'cat-assembly-menu', true, onItems, onPlacements);
    expect(result.action).toBe('removed-placement');
    expect(result.nextItems).toBe(items); // dish stays selected
    expect(result.nextPlacements).toEqual([{ event_id: 'EVT-1', dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-beverages' }]);
    const del = dbCalls.find(c => c.op === 'delete' && c.table === 'event_item_placements');
    expect(del.col).toBe('dish_name');
    expect(del.value).toBe('Mineral Water 250ml');
    expect(del.col2).toBe('catalogue_section_id');
    expect(del.value2).toBe('cat-assembly-menu');
  });

  it('unchecking a dish\'s ONLY placement fully removes it from the menu', async () => {
    const items = [{ dish_name: 'Papdi Chaat', is_addon: true }];
    const placements = [{ event_id: 'EVT-1', dish_name: 'Papdi Chaat', catalogue_section_id: 'cat-chaat-station' }];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await toggleDishPlacement(ITEMS_CONFIG, items, placements, 'Papdi Chaat', 'cat-chaat-station', true, onItems, onPlacements);
    expect(result.action).toBe('removed');
    expect(result.nextItems).toEqual([]);
    expect(result.nextPlacements).toEqual([]);
    const del = dbCalls.find(c => c.op === 'delete' && c.table === 'event_items');
    expect(del).toBeTruthy();
  });

  // Regression, real event 2026-12-16: a placement row still in local state
  // for a dish whose event_items row is already gone (Load defaults had
  // removed it; a racing write resurrected the stale placement). The card
  // showed checked; unchecking it used to delegate to toggleDishItem's bare
  // toggle, which saw "not selected" and INSERTED the dish as an add-on
  // with no placement — it then printed under "Extras" on the client menu.
  it('unchecking a stale placement whose dish is NOT in dishItems never inserts the dish', async () => {
    const items = [{ dish_name: 'Margherita Pizza', is_addon: false }];
    const placements = [
      { event_id: 'EVT-1', dish_name: 'Margherita Pizza', catalogue_section_id: 'cat-pizza' },
      { event_id: 'EVT-1', dish_name: '5 Indian & 5 Imported Fruits', catalogue_section_id: 'cat-fruit-counter' },
    ];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await toggleDishPlacement(ITEMS_CONFIG, items, placements, '5 Indian & 5 Imported Fruits', 'cat-fruit-counter', false, onItems, onPlacements);
    expect(result.action).toBe('removed');
    expect(dbCalls.filter(c => c.op === 'upsert' || c.op === 'insert')).toEqual([]);
    const del = dbCalls.find(c => c.op === 'delete' && c.table === 'event_items');
    expect(del.col).toBe('dish_name');
    expect(del.value).toBe('5 Indian & 5 Imported Fruits');
    expect(result.nextItems).toEqual(items);
    expect(result.nextPlacements).toEqual([placements[0]]);
    expect(onPlacements).toHaveBeenLastCalledWith([placements[0]]);
  });
});

describe('removeSectionPlacements', () => {
  beforeEach(() => { dbCalls = []; });

  it('removes every placement at the given ids, keeping a dish that also lives elsewhere', async () => {
    const items = [
      { dish_name: 'Assorted Soft Drinks', is_addon: false },
      { dish_name: 'Chili Paneer Dry', is_addon: false },
    ];
    const placements = [
      { event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-assembly-menu' },
      { event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-phera-menu' },
      { event_id: 'EVT-1', dish_name: 'Chili Paneer Dry', catalogue_section_id: 'cat-assembly-menu' },
    ];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await removeSectionPlacements(ITEMS_CONFIG, items, placements, ['cat-assembly-menu'], onItems, onPlacements);
    // Assorted Soft Drinks survives via Phera Menu; Chili Paneer Dry had only
    // this one placement and comes off the menu entirely.
    expect(result.nextPlacements).toEqual([{ event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-phera-menu' }]);
    expect(result.nextItems.map(x => x.dish_name)).toEqual(['Assorted Soft Drinks']);
    const itemsDel = dbCalls.find(c => c.op === 'delete' && c.table === 'event_items');
    expect(itemsDel.values).toEqual(['Chili Paneer Dry']);
  });

  it('a section with no placements at all is a no-op', async () => {
    const items = [{ dish_name: 'Paneer Tikka', is_addon: false }];
    const placements = [{ event_id: 'EVT-1', dish_name: 'Paneer Tikka', catalogue_section_id: 'cat-tandoori' }];
    const onItems = vi.fn();
    const onPlacements = vi.fn();
    const result = await removeSectionPlacements(ITEMS_CONFIG, items, placements, ['cat-unrelated'], onItems, onPlacements);
    expect(result.nextItems).toBe(items);
    expect(result.nextPlacements).toBe(placements);
    expect(dbCalls.length).toBe(0);
  });
});

describe('seedPlacementsForDishes', () => {
  beforeEach(() => { dbCalls = []; upsertShouldFailWith = null; });

  it('seeds one placement per resolved catalogue id for a dish with zero placements', async () => {
    const onPlacements = vi.fn();
    const dishCatalogueIds = { 'Assorted Soft Drinks': ['cat-assembly-menu', 'cat-phera-menu'] };
    const result = await seedPlacementsForDishes(ITEMS_CONFIG, [], ['Assorted Soft Drinks'], dishCatalogueIds, onPlacements);
    expect(result).toEqual([
      { event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-assembly-menu', id: 'new-row-id-0' },
      { event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-phera-menu', id: 'new-row-id-1' },
    ]);
    const upsert = dbCalls.find(c => c.op === 'upsert' && c.table === 'event_item_placements');
    expect(upsert.rows.length).toBe(2);
    expect(onPlacements).toHaveBeenCalled();
  });

  it('skips a dish entirely once it has even one real placement, never resurrecting a deliberately scoped-removed one', async () => {
    const onPlacements = vi.fn();
    const existing = [{ event_id: 'EVT-1', dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-assembly-menu' }];
    const dishCatalogueIds = { 'Assorted Soft Drinks': ['cat-assembly-menu', 'cat-phera-menu'] };
    const result = await seedPlacementsForDishes(ITEMS_CONFIG, existing, ['Assorted Soft Drinks'], dishCatalogueIds, onPlacements);
    expect(result).toBe(existing); // untouched — no-op
    expect(dbCalls.length).toBe(0);
    expect(onPlacements).not.toHaveBeenCalled();
  });

  it('still seeds a dish\'s own native placement even if it already has an UNRELATED, non-native placement', async () => {
    const onPlacements = vi.fn();
    // "Steam Rice" was manually tagged into an unrelated section (e.g. via
    // "Add to section") before its own native Rice Factory placement was
    // ever seeded — the unrelated tag must not permanently block seeding
    // the real one too.
    const existing = [{ event_id: 'EVT-1', dish_name: 'Steam Rice', catalogue_section_id: 'cat-driver-food' }];
    const dishCatalogueIds = { 'Steam Rice': ['cat-rice-factory'] };
    const result = await seedPlacementsForDishes(ITEMS_CONFIG, existing, ['Steam Rice'], dishCatalogueIds, onPlacements);
    expect(result).toEqual([
      { event_id: 'EVT-1', dish_name: 'Steam Rice', catalogue_section_id: 'cat-driver-food' },
      { event_id: 'EVT-1', dish_name: 'Steam Rice', catalogue_section_id: 'cat-rice-factory', id: 'new-row-id-0' },
    ]);
  });

  it('leaves a dish with no resolvable catalogue id alone (Extras, not an error)', async () => {
    const onPlacements = vi.fn();
    const result = await seedPlacementsForDishes(ITEMS_CONFIG, [], ['Custom Add-on'], {}, onPlacements);
    expect(result).toEqual([]);
    expect(dbCalls.length).toBe(0);
  });

  it('is a true no-op (no DB call) when every dish already has a placement', async () => {
    const onPlacements = vi.fn();
    const existing = [{ event_id: 'EVT-1', dish_name: 'Papdi Chaat', catalogue_section_id: 'cat-chaat-station' }];
    const result = await seedPlacementsForDishes(ITEMS_CONFIG, existing, ['Papdi Chaat'], { 'Papdi Chaat': ['cat-chaat-station'] }, onPlacements);
    expect(result).toBe(existing);
    expect(dbCalls.length).toBe(0);
    expect(onPlacements).not.toHaveBeenCalled();
  });

  // Regression, same real event: the boot self-heal handed this function a
  // render-time snapshot, and both of its writes were absolute arrays built
  // from that snapshot — so a "Load defaults" prune landing in between was
  // overwritten, bringing back the placements of dishes just removed.
  it('with a live getter, never writes back a placement that was pruned while the upsert was in flight', async () => {
    const stale = { event_id: 'EVT-1', dish_name: 'Old Composite Dish', catalogue_section_id: 'cat-pizza' };
    let live = [stale];
    const setLive = (next) => { live = next; };
    const pending = seedPlacementsForDishes(ITEMS_CONFIG, live, ['Margherita Pizza'], { 'Margherita Pizza': ['cat-pizza'] }, setLive, () => live);
    // The optimistic write has already happened synchronously; now the
    // reset prunes the dish it just removed, before the upsert resolves.
    expect(live.length).toBe(2);
    live = live.filter(p => p.dish_name !== 'Old Composite Dish');
    await pending;
    expect(live).toEqual([
      { event_id: 'EVT-1', dish_name: 'Margherita Pizza', catalogue_section_id: 'cat-pizza', id: 'new-row-id-0' },
    ]);
  });

  it('with a live getter, bases the seed on the CURRENT placements, not the snapshot argument', async () => {
    const stale = { event_id: 'EVT-1', dish_name: 'Old Composite Dish', catalogue_section_id: 'cat-pizza' };
    let live = []; // already pruned by the time the effect's async body runs
    await seedPlacementsForDishes(ITEMS_CONFIG, [stale], ['Margherita Pizza'], { 'Margherita Pizza': ['cat-pizza'] }, (next) => { live = next; }, () => live);
    expect(live.map(p => p.dish_name)).toEqual(['Margherita Pizza']);
  });

  it('with a live getter, does not re-add a seeded row that was removed while the upsert was in flight', async () => {
    let live = [];
    const pending = seedPlacementsForDishes(ITEMS_CONFIG, live, ['Margherita Pizza'], { 'Margherita Pizza': ['cat-pizza'] }, (next) => { live = next; }, () => live);
    live = [];
    await pending;
    expect(live).toEqual([]);
  });
});

describe('addSectionFromLibrary', () => {
  // setDishMaster registers names as active (getAllDishes({includeInactive:
  // false}) is how this function now cross-checks dish_section_links rows,
  // which carry no is_active column of their own).
  beforeEach(() => { dbCalls = []; freshOverridesRow = {}; dishesMasterRows = []; dishSectionLinksRows = []; });
  afterEach(() => { setDishMaster({}); });

  it('bulk-tags every dish found under the catalogue section to the target pill', async () => {
    setDishMaster({ 'Hummus': { is_active: true }, 'Shawarma': { is_active: true } });
    dishSectionLinksRows = [{ dish_name: 'Hummus' }, { dish_name: 'Shawarma' }];
    const onOptimistic = vi.fn();
    await addSectionFromLibrary(ITEMS_CONFIG, {}, 'cat-lebanese', 'cat-lebanese', [], onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Hummus': 'cat-lebanese', 'Shawarma': 'cat-lebanese' });
  });

  it('ADDS to a dish\'s existing multi-section tag instead of clobbering it — caught by adversarial review', async () => {
    setDishMaster({ 'Steam Rice': { is_active: true } });
    dishSectionLinksRows = [{ dish_name: 'Steam Rice' }];
    const onOptimistic = vi.fn();
    const existing = { 'Steam Rice': ['cat-driver-food'] };
    await addSectionFromLibrary(ITEMS_CONFIG, existing, 'cat-rice-factory', 'cat-rice-factory', [], onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] });
  });

  it('does not duplicate a tag the dish already carries', async () => {
    setDishMaster({ 'Steam Rice': { is_active: true } });
    dishSectionLinksRows = [{ dish_name: 'Steam Rice' }];
    const onOptimistic = vi.fn();
    const existing = { 'Steam Rice': 'cat-rice-factory' };
    await addSectionFromLibrary(ITEMS_CONFIG, existing, 'cat-rice-factory', 'cat-rice-factory', [], onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': 'cat-rice-factory' });
  });

  it('a dish whose only catalogue-section link is a retired dish is excluded (dish_section_links has no is_active column of its own)', async () => {
    setDishMaster({ 'Steam Rice': { is_active: false } });
    dishSectionLinksRows = [{ dish_name: 'Steam Rice' }];
    const onOptimistic = vi.fn();
    await addSectionFromLibrary(ITEMS_CONFIG, {}, 'cat-rice-factory', 'cat-rice-factory', [], onOptimistic);
    expect(onOptimistic).not.toHaveBeenCalled();
  });

  it('no dishes found under the catalogue section is a no-op (no write at all)', async () => {
    dishSectionLinksRows = [];
    const onOptimistic = vi.fn();
    await addSectionFromLibrary(ITEMS_CONFIG, {}, 'cat-empty', 'cat-empty', [], onOptimistic);
    expect(onOptimistic).not.toHaveBeenCalled();
    expect(dbCalls.length).toBe(0);
  });

  it('preserves an exclusion marker on a dish swept into this bulk tag', async () => {
    setDishMaster({ 'Steam Rice': { is_active: true } });
    dishSectionLinksRows = [{ dish_name: 'Steam Rice' }];
    const onOptimistic = vi.fn();
    const existing = { 'Steam Rice': excludeMarkerFor('sec-old-home') };
    await addSectionFromLibrary(ITEMS_CONFIG, existing, 'cat-rice-factory', 'cat-rice-factory', [], onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': ['cat-rice-factory', excludeMarkerFor('sec-old-home')] });
  });
});

describe('removeAdHocSection', () => {
  beforeEach(() => { dbCalls = []; freshOverridesRow = {}; });

  it('clears a plain scalar tag pointing at the removed pill, same as before', async () => {
    const onOptimistic = vi.fn();
    await removeAdHocSection(ITEMS_CONFIG, { 'Hummus': 'cat-lebanese' }, { id: 'cat-lebanese' }, onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({});
  });

  it('strips only the removed pill\'s id out of a multi-section array, keeping the dish\'s OTHER tag(s) — caught by adversarial review', async () => {
    const onOptimistic = vi.fn();
    await removeAdHocSection(ITEMS_CONFIG, { 'Steam Rice': ['cat-driver-food', 'cat-rice-factory', 'cat-third'] }, { id: 'cat-driver-food' }, onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': ['cat-rice-factory', 'cat-third'] });
  });

  it('collapses to a plain scalar when only one id of a multi-section array survives', async () => {
    const onOptimistic = vi.fn();
    await removeAdHocSection(ITEMS_CONFIG, { 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] }, { id: 'cat-driver-food' }, onOptimistic);
    const written = onOptimistic.mock.calls[0][0];
    expect(written['Steam Rice']).toBe('cat-rice-factory'); // scalar, not ['cat-rice-factory']
  });

  it('removing a pill that matches none of a multi-tagged dish\'s ids leaves it untouched', async () => {
    const onOptimistic = vi.fn();
    await removeAdHocSection(ITEMS_CONFIG, { 'Steam Rice': ['cat-driver-food', 'cat-rice-factory'] }, { id: 'cat-unrelated' }, onOptimistic);
    expect(onOptimistic).not.toHaveBeenCalled();
  });

  it('includes subGroup ids in what gets stripped, same as before', async () => {
    const onOptimistic = vi.fn();
    const grp = { id: 'cat-main', subGroups: [{ id: 'cat-main-sub' }] };
    await removeAdHocSection(ITEMS_CONFIG, { 'Dal': ['cat-main-sub', 'cat-extra'] }, grp, onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Dal': 'cat-extra' });
  });

  it('nothing tagged to the removed pill at all is a no-op', async () => {
    const onOptimistic = vi.fn();
    await removeAdHocSection(ITEMS_CONFIG, { 'Hummus': 'cat-other' }, { id: 'cat-lebanese' }, onOptimistic);
    expect(onOptimistic).not.toHaveBeenCalled();
  });

  it('preserves an exclusion marker for an unrelated section when this pill\'s own tags are stripped away', async () => {
    const onOptimistic = vi.fn();
    const existing = { 'Steam Rice': ['cat-driver-food', excludeMarkerFor('sec-unrelated')] };
    await removeAdHocSection(ITEMS_CONFIG, existing, { id: 'cat-driver-food' }, onOptimistic);
    expect(onOptimistic).toHaveBeenCalledWith({ 'Steam Rice': excludeMarkerFor('sec-unrelated') }); // collapsed to scalar — only the marker survives
  });
});
