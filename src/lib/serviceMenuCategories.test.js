import { describe, it, expect } from 'vitest';
import { topSectionIdFor, computeMenuByCategory } from './serviceMenuCategories.js';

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

describe('computeMenuByCategory', function () {
  var sectionsById = {
    chaat_station: { id: 'chaat_station', parent_section_id: null },
    mains_top: { id: 'mains_top', parent_section_id: null },
    mains_sub: { id: 'mains_sub', parent_section_id: 'mains_top' },
    assembly: { id: 'assembly', parent_section_id: null },
    unmapped_sec: { id: 'unmapped_sec', parent_section_id: null },
  };
  var categoryMapBySection = {
    chaat_station: 'chaat',
    mains_top: 'main_course',
    assembly: 'assembly_menu',
  };

  it('groups a dish under the category its section maps to', function () {
    var dishSectionsMap = { 'Aloo Tikki': [{ section_id: 'chaat_station' }] };
    var out = computeMenuByCategory(['Aloo Tikki'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.chaat).toEqual(['Aloo Tikki']);
    expect(out.main_course).toEqual([]);
  });

  it('resolves a subsection dish to its top-level ancestor\'s category', function () {
    var dishSectionsMap = { 'Hyderabadi Biryani': [{ section_id: 'mains_sub' }] };
    var out = computeMenuByCategory(['Hyderabadi Biryani'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.main_course).toEqual(['Hyderabadi Biryani']);
  });

  it('shows a dish under every category any of its sections maps to, deduped', function () {
    var dishSectionsMap = { 'Mini Samosa': [{ section_id: 'chaat_station' }, { section_id: 'assembly' }, { section_id: 'mains_sub' }] };
    var out = computeMenuByCategory(['Mini Samosa'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.chaat).toEqual(['Mini Samosa']);
    expect(out.assembly_menu).toEqual(['Mini Samosa']);
    expect(out.main_course).toEqual(['Mini Samosa']);
  });

  it('a dish whose only section has no category mapping appears nowhere', function () {
    var dishSectionsMap = { 'Mystery Dish': [{ section_id: 'unmapped_sec' }] };
    var out = computeMenuByCategory(['Mystery Dish'], dishSectionsMap, sectionsById, categoryMapBySection);
    Object.keys(out).forEach(function (cat) { expect(out[cat]).not.toContain('Mystery Dish'); });
  });

  it('a dish with no section memberships at all appears nowhere, no crash', function () {
    var dishSectionsMap = {};
    var out = computeMenuByCategory(['No Section Dish'], dishSectionsMap, sectionsById, categoryMapBySection);
    Object.keys(out).forEach(function (cat) { expect(out[cat]).not.toContain('No Section Dish'); });
  });

  it('dish lists come back alphabetically sorted', function () {
    var dishSectionsMap = {
      'Zebra Kebab': [{ section_id: 'chaat_station' }],
      'Apple Chaat': [{ section_id: 'chaat_station' }],
    };
    var out = computeMenuByCategory(['Zebra Kebab', 'Apple Chaat'], dishSectionsMap, sectionsById, categoryMapBySection);
    expect(out.chaat).toEqual(['Apple Chaat', 'Zebra Kebab']);
  });

  it('every one of the 6 fixed categories is always present, even with no data', function () {
    var out = computeMenuByCategory([], {}, {}, {});
    expect(Object.keys(out).sort()).toEqual(['assembly_menu', 'beverages', 'chaat', 'main_course', 'pass_around_snacks', 'pre_dining_live']);
  });
});
