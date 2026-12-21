import { describe, it, expect } from 'vitest';
import { topSectionIdFor, computeMenuByCategory, attachGroupTimings } from './serviceMenuCategories.js';

describe('topSectionIdFor', function () {
  it('returns the section itself when it has no parent', function () {
    var byId = { s1: { id: 's1', parent_section_id: null } };
    expect(topSectionIdFor('s1', byId)).toBe('s1');
  });

  it('walks up one level of subsection to the top-level ancestor', function () {
    var byId = {
      sub: { id: 'sub', parent_section_id: 'top' },
      top: { id: 'top', parent_section_id: null },
    };
    expect(topSectionIdFor('sub', byId)).toBe('top');
  });

  it('does not loop forever on a malformed cyclic parent chain', function () {
    var byId = {
      a: { id: 'a', parent_section_id: 'b' },
      b: { id: 'b', parent_section_id: 'a' },
    };
    expect(topSectionIdFor('a', byId)).toBeTruthy();
  });

  it('returns the id unchanged when it is missing from sectionsById', function () {
    expect(topSectionIdFor('ghost', {})).toBe('ghost');
  });
});

// Helper: flatten a category's groups back into one sorted dish-name array,
// for assertions that don't care about grouping — keeps the "which dishes
// landed in which category" tests readable while the grouping-specific
// tests check group shape directly.
function allDishesIn(groups) {
  var set = {};
  (groups || []).forEach(function (g) { g.dishes.forEach(function (d) { set[d] = true; }); });
  return Object.keys(set).sort(function (a, b) { return a.localeCompare(b); });
}

describe('computeMenuByCategory', function () {
  var sectionsById = {
    chaat_station: { id: 'chaat_station', name: 'Chaat Station', sort_order: 10, parent_section_id: null },
    mains_top: { id: 'mains_top', name: 'Main Course', sort_order: 20, parent_section_id: null },
    mains_sub: { id: 'mains_sub', name: 'Hyderabadi Cuisine', sort_order: 5, parent_section_id: 'mains_top' },
    assembly: { id: 'assembly', name: 'Assembly', sort_order: 30, parent_section_id: null },
    unmapped_sec: { id: 'unmapped_sec', name: 'Unmapped', sort_order: 40, parent_section_id: null },
  };
  var categoryMapBySection = {
    chaat_station: 'chaat',
    mains_top: 'main_course',
    assembly: 'assembly_menu',
  };

  it('groups a dish under the category its section maps to', function () {
    var dishSectionsMap = { 'Aloo Tikki': [{ section_id: 'chaat_station' }] };
    var out = computeMenuByCategory(['Aloo Tikki'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(allDishesIn(out.chaat)).toEqual(['Aloo Tikki']);
    expect(out.main_course).toEqual([]);
  });

  it('resolves a subsection dish to its top-level ancestor\'s category, but groups it under its own (sub)section', function () {
    var dishSectionsMap = { 'Hyderabadi Biryani': [{ section_id: 'mains_sub' }] };
    var out = computeMenuByCategory(['Hyderabadi Biryani'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(allDishesIn(out.main_course)).toEqual(['Hyderabadi Biryani']);
    expect(out.main_course).toEqual([
      { sectionId: 'mains_sub', label: 'Hyderabadi Cuisine', sortOrder: 5, dishes: ['Hyderabadi Biryani'] },
    ]);
  });

  it('shows a dish under every category any of its sections maps to, deduped', function () {
    var dishSectionsMap = { 'Mini Samosa': [{ section_id: 'chaat_station' }, { section_id: 'assembly' }, { section_id: 'mains_sub' }] };
    var out = computeMenuByCategory(['Mini Samosa'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(allDishesIn(out.chaat)).toEqual(['Mini Samosa']);
    expect(allDishesIn(out.assembly_menu)).toEqual(['Mini Samosa']);
    expect(allDishesIn(out.main_course)).toEqual(['Mini Samosa']);
  });

  it('a dish whose only section has no category mapping appears nowhere', function () {
    var dishSectionsMap = { 'Mystery Dish': [{ section_id: 'unmapped_sec' }] };
    var out = computeMenuByCategory(['Mystery Dish'], dishSectionsMap, sectionsById, categoryMapBySection);
    Object.keys(out).forEach(function (cat) { expect(allDishesIn(out[cat])).not.toContain('Mystery Dish'); });
  });

  it('a dish with no section memberships at all appears nowhere, no crash', function () {
    var dishSectionsMap = {};
    var out = computeMenuByCategory(['No Section Dish'], dishSectionsMap, sectionsById, categoryMapBySection);
    Object.keys(out).forEach(function (cat) { expect(allDishesIn(out[cat])).not.toContain('No Section Dish'); });
  });

  it('dish lists within a group come back alphabetically sorted', function () {
    var dishSectionsMap = {
      'Zebra Kebab': [{ section_id: 'chaat_station' }],
      'Apple Chaat': [{ section_id: 'chaat_station' }],
    };
    var out = computeMenuByCategory(['Zebra Kebab', 'Apple Chaat'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.chaat).toEqual([
      { sectionId: 'chaat_station', label: 'Chaat Station', sortOrder: 10, dishes: ['Apple Chaat', 'Zebra Kebab'] },
    ]);
  });

  it('groups two distinct sections rolling up to the same category separately, ordered by sort_order', function () {
    var dishSectionsMap = {
      'Hyderabadi Biryani': [{ section_id: 'mains_sub' }],
      'Dal Makhani': [{ section_id: 'mains_top' }],
    };
    var out = computeMenuByCategory(['Hyderabadi Biryani', 'Dal Makhani'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.main_course).toEqual([
      { sectionId: 'mains_sub', label: 'Hyderabadi Cuisine', sortOrder: 5, dishes: ['Hyderabadi Biryani'] },
      { sectionId: 'mains_top', label: 'Main Course', sortOrder: 20, dishes: ['Dal Makhani'] },
    ]);
  });

  it('falls back to a placeholder label and a low sort priority for a section missing from sectionsById', function () {
    var dishSectionsMap = { 'Ghost Dish': [{ section_id: 'ghost_sec' }] };
    var categoryMap = { ghost_sec: 'chaat' };
    var out = computeMenuByCategory(['Ghost Dish'], dishSectionsMap, {}, categoryMap);
    expect(out.chaat).toEqual([
      { sectionId: 'ghost_sec', label: 'Other', sortOrder: 9999, dishes: ['Ghost Dish'] },
    ]);
  });

  it('every one of the 6 fixed categories is always present, even with no data', function () {
    var out = computeMenuByCategory([], {}, {}, {});
    expect(Object.keys(out).sort()).toEqual(['assembly_menu', 'beverages', 'chaat', 'main_course', 'pass_around_snacks', 'pre_dining_live']);
  });
});

describe('attachGroupTimings', function () {
  var groups = [
    { sectionId: 'galouti', label: 'Galouti Counter', sortOrder: 10, dishes: ['Beetroot Galouti'] },
    { sectionId: 'kebab', label: 'Kebab Counter', sortOrder: 20, dishes: ['Corn Kebab'] },
    { sectionId: 'dimsum', label: 'Dimsum Counter', sortOrder: 30, dishes: ['Paneer Momo'] },
    { sectionId: 'pizza', label: 'Pizza & Garlic Bread', sortOrder: 40, dishes: ['Pizza Section'] },
    { sectionId: 'south', label: 'South Indian', sortOrder: 50, dishes: ['Tomato Chutney'] },
  ];
  function resolverFor(byLabel) {
    return function (label) { return byLabel[label] || ''; };
  }

  it('sorts timed groups ascending by start time, earliest first', function () {
    var out = attachGroupTimings(groups, resolverFor({
      'Galouti Counter': '7:00 PM', 'Kebab Counter': '6:30 PM', 'Dimsum Counter': '7:30 PM',
    }));
    expect(out.map(function (g) { return g.label; })).toEqual([
      'Kebab Counter', 'Galouti Counter', 'Dimsum Counter', 'Pizza & Garlic Bread', 'South Indian',
    ]);
  });

  it('a start-end range sorts by its start time', function () {
    var out = attachGroupTimings(groups, resolverFor({
      'South Indian': '6:00 PM\u201311:00 PM', 'Galouti Counter': '7:00 PM',
    }));
    expect(out[0].label).toBe('South Indian');
    expect(out[0].time).toBe('6:00 PM\u201311:00 PM');
  });

  it('groups with no mapped timing sort after every timed group, keeping their relative sort_order among each other', function () {
    var out = attachGroupTimings(groups, resolverFor({ 'Galouti Counter': '7:00 PM' }));
    expect(out.map(function (g) { return g.label; })).toEqual([
      'Galouti Counter', 'Kebab Counter', 'Dimsum Counter', 'Pizza & Garlic Bread', 'South Indian',
    ]);
    expect(out[1].hasTime).toBe(false);
    expect(out[1].time).toBe('');
  });

  it('no group has a mapped timing: order is unchanged from input (stable sort)', function () {
    var out = attachGroupTimings(groups, resolverFor({}));
    expect(out.map(function (g) { return g.label; })).toEqual(groups.map(function (g) { return g.label; }));
    expect(out.every(function (g) { return !g.hasTime; })).toBe(true);
  });

  it('an unparsable time string is treated as no time, never a guessed sort position', function () {
    var out = attachGroupTimings(groups, resolverFor({ 'Galouti Counter': 'TBD' }));
    var galouti = out.filter(function (g) { return g.label === 'Galouti Counter'; })[0];
    expect(galouti.hasTime).toBe(true); // a non-empty string IS shown as the time text...
    expect(galouti.timeSortMinutes).toBe(null); // ...but never sorted as if it were parseable
  });

  it('does not mutate the input groups array or its objects', function () {
    var original = JSON.parse(JSON.stringify(groups));
    attachGroupTimings(groups, resolverFor({ 'Kebab Counter': '7:00 PM' }));
    expect(groups).toEqual(original);
  });

  it('with no resolver, every group comes back with no time, no crash', function () {
    var out = attachGroupTimings(groups, null);
    expect(out.every(function (g) { return !g.hasTime && g.time === ''; })).toBe(true);
  });

  it('a post-midnight group (e.g. windup at 1:00 AM) sorts AFTER a late-evening group, given the function start as an anchor', function () {
    var out = attachGroupTimings(groups, resolverFor({
      'Galouti Counter': '7:00 PM', 'Kebab Counter': '11:30 PM', 'Dimsum Counter': '1:00 AM',
    }), '6:00 PM');
    expect(out.map(function (g) { return g.label; })).toEqual([
      'Galouti Counter', 'Kebab Counter', 'Dimsum Counter', 'Pizza & Garlic Bread', 'South Indian',
    ]);
    expect(out[2].time).toBe('1:00 AM'); // the displayed label is untouched by the wraparound fix
  });

  it('without a function-start anchor, a post-midnight time is NOT wrapped (sorts as the earliest clock time, matching pre-anchor behavior)', function () {
    var out = attachGroupTimings(groups, resolverFor({
      'Galouti Counter': '7:00 PM', 'Dimsum Counter': '1:00 AM',
    }));
    expect(out[0].label).toBe('Dimsum Counter');
  });

  it('a function starting after midnight (anchor itself post-midnight) does not wrap a same-early-morning group that is still later than the anchor', function () {
    var out = attachGroupTimings(groups, resolverFor({
      'Galouti Counter': '1:00 AM', 'Kebab Counter': '2:00 AM',
    }), '12:30 AM');
    expect(out.map(function (g) { return g.label; })).toEqual([
      'Galouti Counter', 'Kebab Counter', 'Dimsum Counter', 'Pizza & Garlic Bread', 'South Indian',
    ]);
  });
});
