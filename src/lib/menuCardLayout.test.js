import { describe, it, expect } from 'vitest';
import { sectionNameSlug, dishVoteSlug, resolveSectionPhoto } from './menuCardLayout.js';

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
