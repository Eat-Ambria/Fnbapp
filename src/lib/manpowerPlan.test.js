import { describe, it, expect } from 'vitest';
import { computeManpowerRow, setLabelFor, fruitVarietyShort, effectiveCellFor, countersBorrowingFrom } from './manpowerPlan.js';

// A tiny fake catalogue: dish name -> section names (ANY membership, same
// shape sectionIdsFor would resolve in the real app, just pre-baked here so
// these tests don't need dish_section_links/supabase at all).
const SECTIONS = {
  'Hara Bhara Kebab': ['Kebab Counter'],
  'Dahi Kebab': ['Kebab Counter'],
  'Galouti Kebab': ['Galouti Counter'],
  'Assorted Soft Drinks': ['Assembly Menu', 'Phera Menu'],
  'Pani Puri': ['Chaat Station'],
  'Dahi Bhalla': ['Chaat Station'],
  'Ragda Pattice': ['Chaat Station'],
  '6 Indian + 6 Imported Fruits': ['Fruit Counter'],
};
function sectionsForDish(name) { return SECTIONS[name] || []; }

const BASE_RULES = {
  tandoor_base: { ref: [{ pax: 0, staff: 2 }, { pax: 200, staff: 4 }, { pax: 600, staff: 6 }], per100: 0, per50: 0 },
  tandoor_fulka: { ref: [{ pax: 0, staff: 2 }], per100: 0, per50: 0 },
  snacks_base: { ref: [{ pax: 0, staff: 2 }], per100: 0, per50: 0 },
  chinese_conti_base: { ref: [{ pax: 0, staff: 2 }], per100: 0, per50: 0 },
  fruit_base: { ref: [{ pax: 0, staff: 2 }, { pax: 200, staff: 3 }, { pax: 500, staff: 4 }], per100: 0, per50: 0 },
};

function rule(counter_key, label, match_type, match_value, headcount, extra) {
  return Object.assign({ counter_key, label, match_type, match_value, headcount, is_active: true, sort_order: 0 }, extra || {});
}

describe('computeManpowerRow', () => {
  it('applies only the pax-tier bases when no dishes/triggers are present', () => {
    const r = computeManpowerRow({ dishNames: [], sectionsForDish, baseRules: BASE_RULES, triggerRules: [], pax: 325 });
    expect(r.tandoor.total).toBe(4 + 2); // tandoor_base(325->4) + tandoor_fulka(flat 2)
    expect(r.snacks.total).toBe(2);
    expect(r.chinese.total).toBe(2);
    expect(r.conti.total).toBe(0); // conti has no base of its own
    expect(r.indian_curry.total).toBe(0);
    expect(r.indian_sweet.total).toBe(0);
    expect(r.chaat.total).toBe(0);
    expect(r.other.total).toBe(0); // fruit_base gated on an actual fruit dish being present -- none here
    expect(r.other.variety).toEqual([]);
  });

  it('does not apply fruit_base at all when the function has no fruit dishes on its menu, even within a staffed pax tier', () => {
    // Regression test for a real Day Sheet/Manpower Plan mismatch: a
    // function with zero dishes tagged to the Fruit Counter section still
    // got "Fruit 2" added purely from its pax tier, while the Day Sheet
    // (driven by actual dish assignment) correctly showed no fruit section
    // for it at all.
    const r = computeManpowerRow({ dishNames: ['Something Unrelated'], sectionsForDish, baseRules: BASE_RULES, triggerRules: [], pax: 150 });
    expect(r.other.total).toBe(0);
    expect(r.other.variety).toEqual([]);
  });

  it('gives every base-rule breakdown entry a plain flat "N <label>" count -- no "set" unit conversion for Tandoor', () => {
    const r = computeManpowerRow({ dishNames: [], sectionsForDish, baseRules: BASE_RULES, triggerRules: [], pax: 325 });
    const base = r.tandoor.breakdown.find(b => b.label === 'Tandoor Boys');
    const fulka = r.tandoor.breakdown.find(b => b.label === 'Fulka');
    expect(base.display).toBe('4 Tandoor Boys'); // 325 pax -> 4 people, shown flat
    expect(fulka.display).toBe('2 Fulka'); // flat 2 people
    const snacksBase = r.snacks.breakdown.find(b => b.label === 'Snacks');
    expect(snacksBase.display).toBe('2 Snacks');
  });

  it('matches an exact dish (match_type "dish")', () => {
    const rules = [rule('indian_curry', 'Veg Tawa', 'dish', 'Assorted Vegetable On Tawa Live', 1)];
    const withDish = computeManpowerRow({ dishNames: ['Assorted Vegetable On Tawa Live'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 325 });
    expect(withDish.indian_curry.total).toBe(1);
    const withoutDish = computeManpowerRow({ dishNames: ['Something Else'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 325 });
    expect(withoutDish.indian_curry.total).toBe(0);
  });

  it('matches a substring pattern (match_type "dish_pattern"), case-insensitively', () => {
    const rules = [rule('chinese', 'Sushi', 'dish_pattern', 'sushi', 2)];
    const r = computeManpowerRow({ dishNames: ['Assorted SUSHI Platter'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(r.chinese.total).toBe(2);
  });

  it('matches ANY selected dish belonging to a section (match_type "section"), not just a primary/first one', () => {
    const rules = [rule('chinese', 'Assembly Menu present', 'section', 'Assembly Menu', 1)];
    // "Assorted Soft Drinks" belongs to BOTH Assembly Menu and Phera Menu —
    // this must still fire, proving ANY-membership rather than a single
    // primary-section pick (the primarySectionFor bug this plan explicitly avoids).
    const r = computeManpowerRow({ dishNames: ['Assorted Soft Drinks'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(r.chinese.total).toBe(1);
  });

  it('a share_group fires at most once even if multiple members match', () => {
    const rules = [
      rule('conti', 'Vol-au-vent', 'dish_pattern', 'vol-au-vent', 1, { share_group: 'g', sort_order: 1 }),
      rule('conti', 'Bruschetta', 'dish_pattern', 'bruschetta', 1, { share_group: 'g', sort_order: 2 }),
    ];
    const bothPresent = computeManpowerRow({ dishNames: ['Vol-au-vent Trio', 'Bruschetta Basket'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(bothPresent.conti.total).toBe(1); // not 2
    const onePresent = computeManpowerRow({ dishNames: ['Bruschetta Basket'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(onePresent.conti.total).toBe(1);
  });

  it('counts Chaat as 1 person per selected Chaat Station dish, not as a trigger rule', () => {
    const r = computeManpowerRow({
      dishNames: ['Pani Puri', 'Dahi Bhalla', 'Ragda Pattice', 'Something Unrelated'],
      sectionsForDish, baseRules: {}, triggerRules: [], pax: 0,
    });
    expect(r.chaat.total).toBe(3);
  });

  it('reports Fruit Counter variety for display without adding to the Other total', () => {
    const r = computeManpowerRow({
      dishNames: ['6 Indian + 6 Imported Fruits'],
      sectionsForDish, baseRules: BASE_RULES, triggerRules: [], pax: 325,
    });
    expect(r.other.total).toBe(3); // fruit_base(325) only
    expect(r.other.variety).toEqual(['6 Indian + 6 Imported Fruits']);
  });

  it('gives every breakdown entry a stable key, so a per-line manual override can target one contributor without position-matching', () => {
    const rules = [
      rule('tandoor', 'Meerut', 'dish_pattern', 'meerut', 1, { id: 'rule-meerut', sort_order: 10 }),
      rule('tandoor', 'Muradabadi Dal', 'dish_pattern', 'muradabadi', 1, { id: 'rule-muradabadi', sort_order: 20 }),
    ];
    const r = computeManpowerRow({
      dishNames: ['Meerut Ka Seekh Kebab', 'Muradabadi Dal'],
      sectionsForDish, baseRules: BASE_RULES, triggerRules: rules, pax: 325,
    });
    const keys = r.tandoor.breakdown.map(b => b.key);
    expect(keys).toContain('tandoor_base');
    expect(keys).toContain('tandoor_fulka');
    expect(keys).toContain('rule-meerut');
    expect(keys).toContain('rule-muradabadi');
    expect(new Set(keys).size).toBe(keys.length); // all unique within the counter
  });

  it('falls back to the rule label as its key when a trigger rule has no id (e.g. a hand-built test fixture)', () => {
    const rules = [rule('chinese', 'Sushi', 'dish_pattern', 'sushi', 2)];
    const r = computeManpowerRow({ dishNames: ['Sushi Platter'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(r.chinese.breakdown[0].key).toBe('Sushi');
  });

  it('gives the Chaat count entry a fixed key since it is not a rule row', () => {
    const r = computeManpowerRow({ dishNames: ['Pani Puri'], sectionsForDish, baseRules: {}, triggerRules: [], pax: 0 });
    expect(r.chaat.breakdown[0].key).toBe('chaat_count');
  });

  it('setLabelFor recomputes the plain "N <label>" display text for an overridden headcount, same format for every base rule', () => {
    expect(setLabelFor('tandoor_base', 8)).toBe('8 Tandoor Boys');
    expect(setLabelFor('tandoor_fulka', 4)).toBe('4 Fulka');
    expect(setLabelFor('snacks_base', 6)).toBe('6 Snacks');
    expect(setLabelFor('fruit_base', 5)).toBe('5 Fruit');
    expect(setLabelFor('not_a_real_rule', 6)).toBeNull(); // unknown rule key, no label to attach a count to
  });

  it('ignores an inactive rule', () => {
    const rules = [rule('chinese', 'Sushi', 'dish_pattern', 'sushi', 2, { is_active: false })];
    const r = computeManpowerRow({ dishNames: ['Sushi Platter'], sectionsForDish, baseRules: {}, triggerRules: rules, pax: 0 });
    expect(r.chinese.total).toBe(0);
  });

  it('reproduces the photographed sheet\'s row 1 (Ambria, 325 pax) for every confirmed-real rule', () => {
    const dishNames = [
      'Assorted Vegetable On Tawa Live',
      'Meerut Ka Seekh Kebab', 'Muradabadi Dal',
      'Hara Bhara Kebab', 'Dahi Kebab', 'Galouti Kebab',
      'Crystal Dimsum Basket', 'Sushi Platter', 'Mongolian Noodles',
      'Pizza', 'Pasta Arrabiata', 'Paneer Shawarma', 'Green Salad', 'Maggie',
      'Jalebi', 'Halwa Tawa', 'Ghewar', 'Tilla Kulfi', 'Doodh Ki Kadhai Live',
      'Pani Puri', 'Dahi Bhalla', 'Ragda Pattice', 'Sev Puri', 'Bhel Puri',
      'Golgappa', 'Aloo Tikki Chaat', 'Papdi Chaat', 'Raj Kachori', 'Kachori Chaat', 'Matar Chaat',
    ];
    const bigSections = Object.assign({}, SECTIONS, {
      'Pani Puri': ['Chaat Station'], 'Dahi Bhalla': ['Chaat Station'], 'Ragda Pattice': ['Chaat Station'],
      'Sev Puri': ['Chaat Station'], 'Bhel Puri': ['Chaat Station'], 'Golgappa': ['Chaat Station'],
      'Aloo Tikki Chaat': ['Chaat Station'], 'Papdi Chaat': ['Chaat Station'], 'Raj Kachori': ['Chaat Station'],
      'Kachori Chaat': ['Chaat Station'], 'Matar Chaat': ['Chaat Station'],
    });
    const triggerRules = [
      rule('tandoor', 'Meerut', 'dish_pattern', 'meerut', 1, { sort_order: 10 }),
      rule('tandoor', 'Muradabadi Dal', 'dish_pattern', 'muradabadi', 1, { sort_order: 20 }),
      rule('snacks', 'Kebab Counter', 'section', 'Kebab Counter', 1, { sort_order: 10 }),
      rule('snacks', 'Galouti Counter', 'section', 'Galouti Counter', 1, { sort_order: 20 }),
      rule('indian_curry', 'Veg Tawa', 'dish', 'Assorted Vegetable On Tawa Live', 1, { sort_order: 10 }),
      rule('chinese', 'Dimsum', 'dish_pattern', 'dimsum', 3, { sort_order: 10 }),
      rule('chinese', 'Sushi', 'dish_pattern', 'sushi', 2, { sort_order: 20 }),
      rule('chinese', 'Mongolian', 'dish_pattern', 'mongolian', 1, { sort_order: 30 }),
      rule('conti', 'Pizza', 'dish_pattern', 'pizza', 1, { sort_order: 10 }),
      rule('conti', 'Pasta', 'dish_pattern', 'pasta', 1, { sort_order: 20 }),
      rule('conti', 'Shawarma', 'dish_pattern', 'shawarma', 1, { sort_order: 30 }),
      rule('conti', 'Salad', 'dish_pattern', 'salad', 1, { sort_order: 40 }),
      rule('conti', 'Maggi', 'dish_pattern', 'maggi', 1, { sort_order: 50 }),
      rule('indian_sweet', 'Jalebi', 'dish_pattern', 'jalebi', 1, { sort_order: 10 }),
      rule('indian_sweet', 'Halwa', 'dish_pattern', 'halwa', 1, { sort_order: 20 }),
      rule('indian_sweet', 'Ghewar', 'dish_pattern', 'ghewar', 2, { sort_order: 30 }),
      rule('indian_sweet', 'Tilla Kulfi', 'dish_pattern', 'tilla kulfi', 2, { sort_order: 40 }),
      rule('indian_sweet', 'Doodh Ki Kadhai', 'dish_pattern', 'doodh ki kadhai', 2, { sort_order: 50 }),
    ];
    const r = computeManpowerRow({
      dishNames, sectionsForDish: function (n) { return bigSections[n] || []; },
      baseRules: BASE_RULES, triggerRules, pax: 325,
    });
    expect(r.tandoor.total).toBe(4 + 2 + 1 + 1); // base(4) + fulka(2) + meerut(1) + muradabadi(1)
    expect(r.snacks.total).toBe(2 + 1 + 1); // base(2) + kebab(1) + galouti(1)
    expect(r.indian_curry.total).toBe(1);
    expect(r.chinese.total).toBe(2 + 3 + 2 + 1); // base(2) + dimsum(3) + sushi(2) + mongolian(1)
    expect(r.conti.total).toBe(5); // pizza+pasta+shawarma+salad+maggi, no base of its own
    expect(r.indian_sweet.total).toBe(1 + 1 + 2 + 2 + 2); // jalebi+halwa+ghewar+tillakulfi+doodhkikadhai
    expect(r.chaat.total).toBe(11); // 11 named chaat dishes above
    expect(r.other.total).toBe(0); // no fruit dish listed in this fixture -- fruit_base does not apply
  });
});

describe('effectiveCellFor / countersBorrowingFrom', () => {
  it('folds chinese_conti_base into conti, marked as borrowed', () => {
    const r = computeManpowerRow({
      dishNames: ['Pizza'], sectionsForDish,
      baseRules: BASE_RULES,
      triggerRules: [rule('conti', 'Pizza', 'dish_pattern', 'pizza', 1)],
      pax: 325,
    });
    expect(r.conti.total).toBe(1); // own column alone under-counts -- no base of its own
    const eff = effectiveCellFor(r, 'conti');
    expect(eff.total).toBe(2 + 1); // chinese_conti_base(2, shared) + pizza(1)
    const borrowed = eff.breakdown.filter(b => b.borrowed);
    expect(borrowed).toHaveLength(1);
    expect(borrowed[0].borrowedFrom).toBe('chinese');
    expect(borrowed[0].headcount).toBe(2);
  });

  it('leaves a non-borrowing counter (and chinese itself) unchanged', () => {
    const r = computeManpowerRow({ dishNames: [], sectionsForDish, baseRules: BASE_RULES, triggerRules: [], pax: 325 });
    expect(effectiveCellFor(r, 'chinese')).toEqual(r.chinese);
    expect(effectiveCellFor(r, 'tandoor')).toEqual(r.tandoor);
  });

  it('does not fabricate a borrowed entry when the lender has no base this function', () => {
    const r = computeManpowerRow({ dishNames: [], sectionsForDish, baseRules: {}, triggerRules: [], pax: 325 });
    expect(r.chinese.total).toBe(0);
    expect(effectiveCellFor(r, 'conti')).toEqual(r.conti);
  });

  it('countersBorrowingFrom reports the reverse mapping', () => {
    expect(countersBorrowingFrom('chinese')).toEqual(['conti']);
    expect(countersBorrowingFrom('conti')).toEqual([]);
    expect(countersBorrowingFrom('tandoor')).toEqual([]);
  });
});

describe('fruitVarietyShort', () => {
  it('shortens the real catalogue dish name to "N+N"', () => {
    expect(fruitVarietyShort('6 Indian + 6 Imported Fruits')).toBe('6+6');
    expect(fruitVarietyShort('5 Indian & 5 Imported Fruits')).toBe('5+5');
  });
  it('falls back to the original name for anything that does not match the pattern', () => {
    expect(fruitVarietyShort('Seasonal Fruit Platter')).toBe('Seasonal Fruit Platter');
    expect(fruitVarietyShort('')).toBe('');
  });
});
