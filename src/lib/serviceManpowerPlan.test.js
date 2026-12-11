import { describe, it, expect } from 'vitest';
import { SERVICE_MANPOWER_FIELDS, SERVICE_MANPOWER_ROLES, SERVICE_MANPOWER_PROFILES, resolveServiceManpowerProfile, resolvePaxTierIndex, computeServiceManpowerPlan } from './serviceManpowerPlan.js';

describe('SERVICE_MANPOWER_FIELDS', () => {
  it('has 13 particulars with unique keys', () => {
    expect(SERVICE_MANPOWER_FIELDS.length).toBe(13);
    var keys = SERVICE_MANPOWER_FIELDS.map(function (f) { return f.key; });
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('SERVICE_MANPOWER_ROLES', () => {
  it('is exactly Waiter and Captain', () => {
    expect(SERVICE_MANPOWER_ROLES.map(function (r) { return r.key; })).toEqual(['waiter', 'captain']);
  });
});

describe('resolveServiceManpowerProfile', () => {
  it('resolves any package with "Luxury" in the name to the luxury profile', () => {
    expect(resolveServiceManpowerProfile('Luxury Veg')).toBe('luxury');
    expect(resolveServiceManpowerProfile('Luxury Non-Veg')).toBe('luxury');
    expect(resolveServiceManpowerProfile('LUXURY NON VEG')).toBe('luxury');
  });

  it('falls back to multicuisine for every other package', () => {
    expect(resolveServiceManpowerProfile('Multi-Cuisine Veg')).toBe('multicuisine');
    expect(resolveServiceManpowerProfile('Multi Cuisine Non Veg')).toBe('multicuisine');
    expect(resolveServiceManpowerProfile('Double Magnum - Veg')).toBe('multicuisine');
    expect(resolveServiceManpowerProfile('Magnum Veg')).toBe('multicuisine');
    expect(resolveServiceManpowerProfile('Sapphire Non - Veg')).toBe('multicuisine');
  });

  it('falls back to multicuisine for empty/unknown input', () => {
    expect(resolveServiceManpowerProfile('')).toBe('multicuisine');
    expect(resolveServiceManpowerProfile(null)).toBe('multicuisine');
    expect(resolveServiceManpowerProfile(undefined)).toBe('multicuisine');
  });

  it('every resolvable key names a real profile in SERVICE_MANPOWER_PROFILES', () => {
    var profileKeys = SERVICE_MANPOWER_PROFILES.map(function (p) { return p.key; });
    expect(profileKeys).toContain(resolveServiceManpowerProfile('Luxury Veg'));
    expect(profileKeys).toContain(resolveServiceManpowerProfile('Multi-Cuisine Veg'));
  });
});

describe('resolvePaxTierIndex', () => {
  var bp = [200, 400, 600];

  it('picks the first breakpoint >= pax (ceiling, not floor)', () => {
    expect(resolvePaxTierIndex(bp, 50)).toBe(0);
    expect(resolvePaxTierIndex(bp, 200)).toBe(0);
    expect(resolvePaxTierIndex(bp, 201)).toBe(1);
    expect(resolvePaxTierIndex(bp, 400)).toBe(1);
    expect(resolvePaxTierIndex(bp, 401)).toBe(2);
    expect(resolvePaxTierIndex(bp, 600)).toBe(2);
  });

  it('falls back to the highest tier when pax exceeds every breakpoint', () => {
    expect(resolvePaxTierIndex(bp, 900)).toBe(2);
  });

  it('works even when breakpoints are stored out of order', () => {
    expect(resolvePaxTierIndex([600, 200, 400], 250)).toBe(2); // index of 400 in the unsorted array
  });

  it('returns -1 for no configured tiers', () => {
    expect(resolvePaxTierIndex([], 300)).toBe(-1);
    expect(resolvePaxTierIndex(null, 300)).toBe(-1);
  });
});

describe('computeServiceManpowerPlan', () => {
  var baselineRow = {
    pax_breakpoints: [200, 400, 600],
    values: {
      floor: { waiter: [4, 6, 8], captain: [1, 1, 2] },
      chaat: { waiter: [2, 3, 4], captain: [0, 0, 1] },
    },
  };

  it('returns per-field headcounts for the resolved tier, defaulting unconfigured fields to 0', () => {
    var plan = computeServiceManpowerPlan(baselineRow, 250);
    expect(plan.tierIndex).toBe(1);
    expect(plan.tierPax).toBe(400);
    expect(plan.exceedsConfiguredTiers).toBe(false);
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 6, captain: 1 });
    var unconfigured = plan.rows.filter(function (r) { return r.key === 'soft_drink'; })[0];
    expect(unconfigured).toEqual({ key: 'soft_drink', label: 'Soft Drink', waiter: 0, captain: 0 });
  });

  it('sums every particular into the totals, not just the ones seeded above', () => {
    var plan = computeServiceManpowerPlan(baselineRow, 400);
    expect(plan.totals).toEqual({ waiter: 6 + 3, captain: 1 + 0 });
  });

  it('flags exceedsConfiguredTiers and uses the highest tier beyond every breakpoint', () => {
    var plan = computeServiceManpowerPlan(baselineRow, 900);
    expect(plan.tierIndex).toBe(2);
    expect(plan.exceedsConfiguredTiers).toBe(true);
  });

  it('returns null when the row has no pax tiers configured', () => {
    expect(computeServiceManpowerPlan({ pax_breakpoints: [], values: {} }, 300)).toBeNull();
    expect(computeServiceManpowerPlan(null, 300)).toBeNull();
  });
});
