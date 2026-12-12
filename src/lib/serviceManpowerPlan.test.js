import { describe, it, expect } from 'vitest';
import { SERVICE_MANPOWER_FIELDS, SERVICE_MANPOWER_ROLES, SERVICE_MANPOWER_PROFILES, resolveServiceManpowerProfile, resolvePaxTierIndex, computeServiceManpowerPlan, applyManpowerOverrides } from './serviceManpowerPlan.js';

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

  it('extrapolates past the highest tier from the trend between the two highest tiers', () => {
    var plan = computeServiceManpowerPlan(baselineRow, 900);
    expect(plan.tierIndex).toBe(2);
    expect(plan.tierPax).toBe(600);
    expect(plan.exceedsConfiguredTiers).toBe(true);
    expect(plan.extrapolated).toBe(true);
    expect(plan.trendFromPax).toBe(400);
    // floor: waiter [4,6,8] -> slope (8-6)/(600-400)=0.01/pax -> 8+0.01*300=11
    // floor: captain [1,1,2] -> slope (2-1)/200=0.005/pax -> 2+0.005*300=3.5 -> 4
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 11, captain: 4 });
    // chaat: waiter [2,3,4] -> slope (4-3)/200=0.005/pax -> 4+0.005*300=5.5 -> 6
    // chaat: captain [0,0,1] -> slope (1-0)/200=0.005/pax -> 1+0.005*300=2.5 -> 3
    var chaatRow = plan.rows.filter(function (r) { return r.key === 'chaat'; })[0];
    expect(chaatRow).toEqual({ key: 'chaat', label: 'Chaat', waiter: 6, captain: 3 });
    // an unconfigured field has a flat 0/0 trend -> stays 0, never goes negative
    var unconfigured = plan.rows.filter(function (r) { return r.key === 'soft_drink'; })[0];
    expect(unconfigured).toEqual({ key: 'soft_drink', label: 'Soft Drink', waiter: 0, captain: 0 });
    expect(plan.totals).toEqual({ waiter: 11 + 6, captain: 4 + 3 });
  });

  it('never extrapolates below the highest configured tier\'s own value', () => {
    // A field with a flat or DECREASING trend between its two highest tiers
    // must never drop below what the highest tier itself says.
    var flatRow = {
      pax_breakpoints: [200, 400],
      values: { floor: { waiter: [5, 5], captain: [2, 1] } },
    };
    var plan = computeServiceManpowerPlan(flatRow, 1000);
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow.waiter).toBe(5); // flat trend, no change
    expect(floorRow.captain).toBe(1); // decreasing trend clamped at the top tier's own value
  });

  it('falls back to flatly reusing the highest tier when only one tier is configured', () => {
    var oneTierRow = {
      pax_breakpoints: [300],
      values: { floor: { waiter: [5], captain: [2] } },
    };
    var plan = computeServiceManpowerPlan(oneTierRow, 900);
    expect(plan.exceedsConfiguredTiers).toBe(true);
    expect(plan.extrapolated).toBe(false);
    expect(plan.trendFromPax).toBeNull();
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 5, captain: 2 });
  });

  it('treats a duplicate top tier (zero span) as unextrapolatable, with trendFromPax null to match', () => {
    // Two breakpoints share the same pax value, so there's no slope to take
    // (zero-width span) — must not divide by zero, and `trendFromPax` must
    // stay null in lockstep with `extrapolated` being false, not leak the
    // second-highest tier's pax just because a loTier object happened to exist.
    var dupTopRow = {
      pax_breakpoints: [200, 600, 600],
      values: { floor: { waiter: [4, 8, 8], captain: [1, 2, 2] } },
    };
    var plan = computeServiceManpowerPlan(dupTopRow, 900);
    expect(plan.exceedsConfiguredTiers).toBe(true);
    expect(plan.extrapolated).toBe(false);
    expect(plan.trendFromPax).toBeNull();
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 8, captain: 2 });
  });

  it('extrapolates below the lowest tier from the trend between the two lowest tiers', () => {
    var plan = computeServiceManpowerPlan(baselineRow, 30);
    expect(plan.tierIndex).toBe(0);
    expect(plan.tierPax).toBe(200);
    expect(plan.exceedsConfiguredTiers).toBe(false);
    expect(plan.belowConfiguredTiers).toBe(true);
    expect(plan.extrapolatedLow).toBe(true);
    expect(plan.trendToPax).toBe(400);
    // floor: waiter [4,6,8] -> slope (6-4)/200=0.01/pax -> 4+0.01*(30-200)=2.3 -> 2
    // floor: captain [1,1,2] -> slope (1-1)/200=0 -> flat at 1
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 2, captain: 1 });
    // chaat: waiter [2,3,4] -> slope (3-2)/200=0.005/pax -> 2+0.005*(30-200)=1.15 -> 1
    // chaat: captain [0,0,1] -> flat at 0
    var chaatRow = plan.rows.filter(function (r) { return r.key === 'chaat'; })[0];
    expect(chaatRow).toEqual({ key: 'chaat', label: 'Chaat', waiter: 1, captain: 0 });
    // an unconfigured field has a flat 0/0 trend -> stays 0, never goes negative
    var unconfigured = plan.rows.filter(function (r) { return r.key === 'soft_drink'; })[0];
    expect(unconfigured).toEqual({ key: 'soft_drink', label: 'Soft Drink', waiter: 0, captain: 0 });
  });

  it('never extrapolates above the lowest configured tier\'s own value, going down', () => {
    // A field with a flat or DECREASING trend from the bottom tier upward
    // must never exceed what the bottom tier itself says, as pax drops.
    var flatRow = {
      pax_breakpoints: [200, 400],
      values: { floor: { waiter: [5, 5], captain: [2, 1] } },
    };
    var plan = computeServiceManpowerPlan(flatRow, 20);
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow.waiter).toBe(5); // flat trend, no change
    expect(floorRow.captain).toBe(2); // increasing-as-pax-drops trend clamped at the bottom tier's own value
  });

  it('floors an extrapolated-low value at 0, never negative', () => {
    var steepRow = {
      pax_breakpoints: [200, 400],
      values: { floor: { waiter: [2, 10], captain: [0, 0] } },
    };
    var plan = computeServiceManpowerPlan(steepRow, 10);
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow.waiter).toBe(0); // slope would go deeply negative — floored at 0
  });

  it('falls back to flatly reusing the lowest tier when only one tier is configured', () => {
    var oneTierRow = {
      pax_breakpoints: [300],
      values: { floor: { waiter: [5], captain: [2] } },
    };
    var plan = computeServiceManpowerPlan(oneTierRow, 50);
    expect(plan.belowConfiguredTiers).toBe(true);
    expect(plan.extrapolatedLow).toBe(false);
    expect(plan.trendToPax).toBeNull();
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 5, captain: 2 });
  });

  it('treats a duplicate bottom tier (zero span) as unextrapolatable, with trendToPax null to match', () => {
    var dupBottomRow = {
      pax_breakpoints: [200, 200, 600],
      values: { floor: { waiter: [4, 4, 8], captain: [1, 1, 2] } },
    };
    var plan = computeServiceManpowerPlan(dupBottomRow, 50);
    expect(plan.belowConfiguredTiers).toBe(true);
    expect(plan.extrapolatedLow).toBe(false);
    expect(plan.trendToPax).toBeNull();
    var floorRow = plan.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 4, captain: 1 });
  });

  it('returns null when the row has no pax tiers configured', () => {
    expect(computeServiceManpowerPlan({ pax_breakpoints: [], values: {} }, 300)).toBeNull();
    expect(computeServiceManpowerPlan(null, 300)).toBeNull();
  });
});

describe('applyManpowerOverrides', () => {
  var baselineRow = {
    pax_breakpoints: [200, 400, 600],
    values: {
      floor: { waiter: [4, 6, 8], captain: [1, 1, 2] },
      chaat: { waiter: [2, 3, 4], captain: [0, 0, 1] },
    },
  };
  var plan = computeServiceManpowerPlan(baselineRow, 250); // tier 1: floor 6/1, chaat 3/0

  it('passes every row through unchanged with no overrides', () => {
    var merged = applyManpowerOverrides(plan, {});
    var floorRow = merged.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow).toEqual({ key: 'floor', label: 'Floor', waiter: 6, captain: 1, computedWaiter: 6, computedCaptain: 1, waiterOverridden: false, captainOverridden: false });
    expect(merged.totals).toEqual(plan.totals);
  });

  it('substitutes only the overridden role, keeping the computed value for the other', () => {
    var merged = applyManpowerOverrides(plan, { floor: { waiter: 9 } });
    var floorRow = merged.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow.waiter).toBe(9);
    expect(floorRow.waiterOverridden).toBe(true);
    expect(floorRow.captain).toBe(1); // untouched role keeps the computed value
    expect(floorRow.captainOverridden).toBe(false);
    expect(floorRow.computedWaiter).toBe(6); // the pre-override value is preserved for a reset/badge
  });

  it('recomputes totals from the final (overridden where present) values', () => {
    var merged = applyManpowerOverrides(plan, { floor: { waiter: 9 }, chaat: { captain: 5 } });
    expect(merged.totals).toEqual({ waiter: 9 + 3, captain: 1 + 5 });
  });

  it('treats null/undefined override fields as "not overridden", not as an override to 0', () => {
    var merged = applyManpowerOverrides(plan, { floor: { waiter: null, captain: undefined } });
    var floorRow = merged.rows.filter(function (r) { return r.key === 'floor'; })[0];
    expect(floorRow.waiter).toBe(6);
    expect(floorRow.waiterOverridden).toBe(false);
    expect(floorRow.captain).toBe(1);
    expect(floorRow.captainOverridden).toBe(false);
  });

  it('is a no-op pass-through for a null plan', () => {
    expect(applyManpowerOverrides(null, { floor: { waiter: 9 } })).toBeNull();
  });

  it('does not mutate the plan passed in', () => {
    var before = JSON.stringify(plan);
    applyManpowerOverrides(plan, { floor: { waiter: 9 } });
    expect(JSON.stringify(plan)).toBe(before);
  });
});
