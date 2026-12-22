import { describe, it, expect } from 'vitest';
import {
  sectionNameSlug, dishVoteSlug, resolveSectionPhoto,
  dishWeight, sectionWeight, isBigSection, packSheets, SHEET_CAPACITY,
} from './menuCardLayout.js';

describe('sectionNameSlug — real section names from a live 228-item menu', function () {
  // Table captured from an actual Playwright run against a real booked event
  // (kanishk_test, Luxury Non Veg, 55 sections) — this is the regression
  // guard for the whole SECTION_ART table, not just the specific bugs below.
  var cases = [
    ['Refreshing Station', 'beverages'],
    ['Fresh Juice', 'beverages'],
    ['Shakes', 'beverages'],
    ['Assorted Juices', 'beverages'],
    ['Aerated Soft Drinks', 'beverages'],
    ['Mineral Water', 'beverages'],
    ['Mocktails', 'mocktails'],
    ['Tea', 'atelier'],
    ['Coffee', 'atelier'],
    ['Beverage', 'beverages'],
    ['Teppanyaki Mains - Live', 'maincourse'],
    ['Tandoori Snacks', 'tandoor'],
    ['Achar / Pickles', 'accompaniments'],
    ['Awadhi Cuisine', 'maincourse'],
    ['Lebanese', 'international'],
    ['Halwa Factory', 'desserts'],
    ['Hyderabadi Cuisine', 'maincourse'],
    ['Hot Desserts', 'desserts'],
    ['Pan Asian Snacks', 'tandoor'],
    ['Galouti Counter', 'live'],
    ['Chinese Mains', 'asian'],
    ['Papad', 'accompaniments'],
    ['Chaat Station', 'chaat'],
    ['Continental Snacks', 'tandoor'],
    ['Kebab Counter', 'tandoor'],
    ['Amritsari Cuisine', 'maincourse'],
    ['Cold Desserts', 'desserts'],
    ['Italian Mains', 'international'],
    ['Thai Mains', 'international'],
    ['Chutney Station', 'accompaniments'],
    ['Dimsum Counter', 'live'],
    ['Kachi Rasoi', 'maincourse'],
    ['Meerut Ka Tandoor', 'tandoor'],
    ['Tilla Kulfi', 'desserts'],
    ['Pizza & Garlic Bread', 'accompaniments'],
    ['European Mains', 'maincourse'],
    ['Soup Station', 'salads'],
    ['Live Station', 'live'],
    ['Sushi Counter', 'asian'],
    ['Salads', 'salads'],
    ['Tawa Legacy Of Bablu (Meerut)', 'live'],
    ['Yogurt Station', 'accompaniments'],
    ['Tres Culturas Cuisine', 'international'],
    ['Assorted Indian Breads', 'accompaniments'],
    ['Rice Factory', 'maincourse'],
    ['Modern Indian Desserts', 'desserts'],
    ['Assembly Menu', 'live'],
    ['Phera Menu', 'maincourse'],
    ['Cheesecake', 'desserts'],
    ['Mousse', 'desserts'],
    ['Pastry', 'desserts'],
    ['Cake', 'desserts'],
    ['Brownie', 'desserts'],
    ['Tiramisu', 'desserts'],
    ['Fruit Counter', 'live'],
  ];

  cases.forEach(function ([name, expected]) {
    it('"' + name + '" -> ' + expected, function () {
      expect(sectionNameSlug(name)).toBe(expected);
    });
  });
});

describe('sectionNameSlug — short-token false-match guards', function () {
  it('does not match maincourse via "dal" inside "Medallions"', function () {
    expect(sectionNameSlug('Chicken Medallions')).toBe(null);
  });

  it('does not match atelier via "tea" inside "Steamed"', function () {
    expect(sectionNameSlug('Steamed Dumplings')).toBe(null);
  });

  it('still matches maincourse via "rice", not desserts via "ice"', function () {
    expect(sectionNameSlug('Rice Factory')).toBe('maincourse');
  });

  it('still matches "Mains" (plural) for a bare "main" section name', function () {
    expect(sectionNameSlug('Signature Mains')).toBe('maincourse');
  });
});

describe('dishVoteSlug', function () {
  it('returns the majority slug when at least half the dishes agree', function () {
    var items = [
      { dish_name: 'Tandoori Paneer Tikka' },
      { dish_name: 'Chicken Seekh Kebab' },
      { dish_name: 'House Special' },
    ];
    expect(dishVoteSlug(items)).toBe('tandoor');
  });

  it('returns null when no slug reaches a majority', function () {
    var items = [
      { dish_name: 'Tandoori Something' },
      { dish_name: 'Chinese Something' },
      { dish_name: 'Random Thing' },
    ];
    expect(dishVoteSlug(items)).toBe(null);
  });

  it('returns null for an empty or missing item list', function () {
    expect(dishVoteSlug([])).toBe(null);
    expect(dishVoteSlug(null)).toBe(null);
  });
});

describe('resolveSectionPhoto — full fallback chain', function () {
  it('always prefers an uploaded section photo, regardless of name/items', function () {
    var r = resolveSectionPhoto({
      name: 'Lebanese', image: 'https://example.com/custom.jpg',
      items: [{ dish_name: 'Hummus' }], deptId: 'kit',
    });
    expect(r).toEqual({ src: 'https://example.com/custom.jpg', tier: 'uploaded' });
  });

  it('matches on the section name when no photo is uploaded', function () {
    var r = resolveSectionPhoto({ name: 'Refreshing Station', items: [{ dish_name: 'Jaljeera' }], deptId: 'bev' });
    expect(r).toEqual({ src: 'menu/beverages.webp', tier: 'name' });
  });

  it('falls back to a dish-name vote when the section name matches nothing', function () {
    var r = resolveSectionPhoto({
      name: 'Zzqx Twelve', // matches nothing in SECTION_ART
      items: [{ dish_name: 'Tandoori Paneer' }, { dish_name: 'Seekh Kebab' }],
      deptId: 'kit',
    });
    expect(r).toEqual({ src: 'menu/tandoor.webp', tier: 'vote' });
  });

  it('prefers name-matching over a dish-name vote when both would apply', function () {
    var r = resolveSectionPhoto({
      name: 'XYZ Counter Delight', // "counter" hits the live catch-all
      items: [{ dish_name: 'Tandoori Paneer' }, { dish_name: 'Seekh Kebab' }], // would vote tandoor
      deptId: 'kit',
    });
    expect(r).toEqual({ src: 'menu/live.webp', tier: 'name' });
  });

  it('uses a dish photo when neither the name nor a dish-vote majority matches', function () {
    var r = resolveSectionPhoto({
      name: 'XYZ Zzyzx',
      items: [{ dish_name: 'House Special A' }, { dish_name: 'House Special B' }],
      dishImageMap: { 'House Special A': '', 'House Special B': 'https://example.com/dish.jpg' },
      deptId: 'kit',
    });
    expect(r).toEqual({ src: 'https://example.com/dish.jpg', tier: 'dishPhoto' });
  });

  it('falls back to the department photo when nothing else matches', function () {
    var r = resolveSectionPhoto({ name: 'Xyzzy Foo', items: [{ dish_name: 'Zzyzx Bar' }], deptId: 'kit' });
    expect(r).toEqual({ src: 'menu/maincourse.webp', tier: 'deptFallback' });
  });

  it('returns a null src when deptId has no fallback and nothing else matched', function () {
    var r = resolveSectionPhoto({ name: 'Xyzzy Foo', items: [{ dish_name: 'Zzyzx Bar' }], deptId: 'unknown-dept' });
    expect(r).toEqual({ src: null, tier: 'none' });
  });

  it('respects a custom base path', function () {
    var r = resolveSectionPhoto({ name: 'Mocktails', items: [], deptId: 'bev', base: '/Fnbapp/' });
    expect(r).toEqual({ src: '/Fnbapp/menu/mocktails.webp', tier: 'name' });
  });
});

describe('dishWeight / sectionWeight', function () {
  it('a dish with no description weighs one row', function () {
    expect(dishWeight(0)).toBe(1);
    expect(dishWeight(null)).toBe(1);
  });

  it('a description adds one row per ~42 characters', function () {
    expect(dishWeight(42)).toBe(2);
    expect(dishWeight(43)).toBe(3);
    expect(dishWeight(84)).toBe(3);
  });

  it('section weight is the header plus every dish weight', function () {
    expect(sectionWeight([0, 0])).toBeCloseTo(2.2 + 1 + 1);
  });

  it('an empty section is just the header weight', function () {
    expect(sectionWeight([])).toBeCloseTo(2.2);
    expect(sectionWeight(undefined)).toBeCloseTo(2.2);
  });

  it('an alt-group merge (fewer printed rows) lowers the section weight', function () {
    // Two alternative dishes already collapsed to one printed line upstream
    // (see MenuBuilderPreview.jsx's dedupeAltGroups) weigh less than if both
    // had been counted separately — this is why the merge has to happen
    // before weight is computed, not after.
    var unmerged = sectionWeight([0, 0, 0]);
    var merged = sectionWeight([0, 0]);
    expect(merged).toBeLessThan(unmerged);
  });
});

describe('isBigSection', function () {
  it('flags a section at/above the big-section threshold', function () {
    expect(isBigSection(27 * 0.55, 27)).toBe(true);
    expect(isBigSection(27 * 0.55 - 0.01, 27)).toBe(false);
  });

  it('defaults to SHEET_CAPACITY when none is given', function () {
    expect(isBigSection(SHEET_CAPACITY * 0.55)).toBe(true);
  });
});

describe('packSheets', function () {
  function page(key, deptId, weight, photoTier) {
    return {
      key: key, title: key, deptId: deptId, weight: weight,
      items: [{ dish_name: key }],
      photo: photoTier ? { src: key + '.webp', tier: photoTier } : null,
    };
  }

  it('groups consecutive small sections in the same department onto one sheet', function () {
    var sheets = packSheets([page('a', 'kit', 5), page('b', 'kit', 5), page('c', 'kit', 5)], { capacity: 27 });
    expect(sheets.length).toBe(1);
    expect(sheets[0].blocks.map(function (b) { return b.key; })).toEqual(['a', 'b', 'c']);
  });

  it('never groups across a department boundary', function () {
    var sheets = packSheets([page('a', 'bev', 5), page('b', 'kit', 5)], { capacity: 27 });
    expect(sheets.length).toBe(2);
  });

  it('never exceeds capacity', function () {
    var sheets = packSheets([page('a', 'kit', 20), page('b', 'kit', 20)], { capacity: 27 });
    expect(sheets.length).toBe(2);
  });

  it('a big section always stays alone, even next to small ones', function () {
    var sheets = packSheets([page('a', 'kit', 16), page('b', 'kit', 2), page('c', 'kit', 2)], { capacity: 27 });
    expect(sheets.length).toBe(2);
    expect(sheets[0].blocks.length).toBe(1);
    expect(sheets[1].blocks.map(function (b) { return b.key; })).toEqual(['b', 'c']);
  });

  it('caps a shared sheet at maxBlocksPerSheet', function () {
    var pages = [page('a', 'kit', 1), page('b', 'kit', 1), page('c', 'kit', 1), page('d', 'kit', 1)];
    var sheets = packSheets(pages, { capacity: 27, maxBlocksPerSheet: 3 });
    expect(sheets[0].blocks.length).toBe(3);
    expect(sheets[1].blocks.length).toBe(1);
  });

  it('a small section with no small neighbor in its own department stays alone', function () {
    var sheets = packSheets([page('a', 'bev', 5), page('b', 'kit', 5), page('c', 'bak', 5)], { capacity: 27 });
    expect(sheets.length).toBe(3);
  });

  it('never reorders sections', function () {
    var sheets = packSheets([page('a', 'kit', 5), page('b', 'kit', 5), page('c', 'bev', 5)], { capacity: 27 });
    var flat = [];
    sheets.forEach(function (s) { s.blocks.forEach(function (b) { flat.push(b.key); }); });
    expect(flat).toEqual(['a', 'b', 'c']);
  });

  it('empty or missing input produces no sheets', function () {
    expect(packSheets([])).toEqual([]);
    expect(packSheets(undefined)).toEqual([]);
  });

  it("picks the sheet's most specific photo tier among its blocks", function () {
    var sheets = packSheets([page('a', 'kit', 3, 'deptFallback'), page('b', 'kit', 3, 'name')], { capacity: 27 });
    expect(sheets[0].photo.tier).toBe('name');
  });

  it('breaks a photo-tier tie by the heaviest block', function () {
    var sheets = packSheets([
      { key: 'a', title: 'a', deptId: 'kit', weight: 3, items: [], photo: { src: 'a.webp', tier: 'name' } },
      { key: 'b', title: 'b', deptId: 'kit', weight: 6, items: [], photo: { src: 'b.webp', tier: 'name' } },
    ], { capacity: 27 });
    expect(sheets[0].photo.src).toBe('b.webp');
  });

  it('a sheet with no photographed block at all has no photo', function () {
    var sheets = packSheets([page('a', 'kit', 3), page('b', 'kit', 3)], { capacity: 27 });
    expect(sheets[0].photo).toBe(null);
  });
});
