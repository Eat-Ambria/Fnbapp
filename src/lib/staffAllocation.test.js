import { describe, it, expect } from 'vitest';
import { calcTierStaff } from './staffAllocation.js';

describe('calcTierStaff', () => {
  it('returns null staff for a rule with no ref points', () => {
    expect(calcTierStaff({ ref: [] }, 300).staff).toBe(null);
    expect(calcTierStaff(null, 300).staff).toBe(null);
  });

  it('picks the lowest ref point when pax is below every ref', () => {
    const r = calcTierStaff({ ref: [{ pax: 100, staff: 10 }, { pax: 200, staff: 20 }], per100: 0, per50: 0 }, 50);
    expect(r.staff).toBe(10);
    expect(r.basePax).toBe(100);
  });

  it('is a pure step lookup when per100/per50 are 0 (the Kitchen Manpower Plan case)', () => {
    const rule = { ref: [{ pax: 0, staff: 2 }, { pax: 200, staff: 4 }, { pax: 600, staff: 6 }], per100: 0, per50: 0 };
    expect(calcTierStaff(rule, 0).staff).toBe(2);
    expect(calcTierStaff(rule, 199).staff).toBe(2);
    expect(calcTierStaff(rule, 200).staff).toBe(4);
    expect(calcTierStaff(rule, 325).staff).toBe(4);
    expect(calcTierStaff(rule, 599).staff).toBe(4);
    expect(calcTierStaff(rule, 600).staff).toBe(6);
    expect(calcTierStaff(rule, 1200).staff).toBe(6); // flat forever above the top ref, no extrapolation
  });

  it('extrapolates per100/per50 above the chosen ref point (the pre-existing Service Waiters allocation behavior)', () => {
    // Same numbers as DeptView.jsx's own ALLOC_FALLBACK["Magnum Veg"], to
    // prove the extracted helper is byte-identical to the inline math it replaced.
    const rule = { ref: [{ pax: 100, staff: 17 }, { pax: 200, staff: 26 }], per100: 6, per50: 3 };
    expect(calcTierStaff(rule, 100).staff).toBe(17);
    expect(calcTierStaff(rule, 150).staff).toBe(17 + 3); // remainder 50 -> +per50
    expect(calcTierStaff(rule, 175).staff).toBe(17 + 3); // remainder 75 (>=50) -> flat +per50, not proportional
    expect(calcTierStaff(rule, 130).staff).toBe(17 + Math.round((30 / 100) * 6)); // remainder 30 (<50) -> proportional
    expect(calcTierStaff(rule, 200).staff).toBe(26);
    expect(calcTierStaff(rule, 300).staff).toBe(26 + 6); // one full 100-pax step above its own ref
  });

  it('does not require ref to be pre-sorted', () => {
    const rule = { ref: [{ pax: 600, staff: 6 }, { pax: 0, staff: 2 }, { pax: 200, staff: 4 }], per100: 0, per50: 0 };
    expect(calcTierStaff(rule, 325).staff).toBe(4);
  });
});
