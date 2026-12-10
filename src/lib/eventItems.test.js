// Tests for eventItems.js's pure, exported dept-resolution helpers —
// buildEventPlacementDeptContext / resolveDeptsForDish / isKitchenTrackedDept
// / resolveDeptForDish. These had NO test coverage before this file (flagged
// by a Fable-model audit requested by the user) — exactly the functions
// behind the "does a dish placed in 2 departments get kitchen-tracked
// correctly" question that prompted both the audit and this fix.

import { describe, it, expect } from 'vitest';
import { buildEventPlacementDeptContext, resolveDeptsForDish, isKitchenTrackedDept, resolveDeptForDish, resolveEffectiveFunctionType } from './eventItems.js';

describe('buildEventPlacementDeptContext', () => {
  const sections = [
    { id: 'cat-kit-a', sales_dept: 'kit' },
    { id: 'cat-kit-b', sales_dept: 'kit' },
    { id: 'cat-bev', sales_dept: 'bev' },
    { id: 'cat-sub-no-dept', sales_dept: null, parent_section_id: 'cat-bev' },
    { id: 'cat-no-parent-no-dept', sales_dept: null },
  ];

  it('collapses 2 placements in the SAME department to one entry', () => {
    const out = buildEventPlacementDeptContext([
      { dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-kit-a' },
      { dish_name: 'Assorted Soft Drinks', catalogue_section_id: 'cat-kit-b' },
    ], sections);
    expect(out['Assorted Soft Drinks']).toEqual(['kit']);
  });

  it('keeps 2 placements in DIFFERENT departments as 2 distinct entries', () => {
    const out = buildEventPlacementDeptContext([
      { dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-kit-a' },
      { dish_name: 'Mineral Water 250ml', catalogue_section_id: 'cat-bev' },
    ], sections);
    expect(out['Mineral Water 250ml']).toEqual(['kit', 'bev']);
  });

  it('inherits a subsection\'s dept from its parent when its own sales_dept is unset', () => {
    const out = buildEventPlacementDeptContext([
      { dish_name: 'Fruit Punch', catalogue_section_id: 'cat-sub-no-dept' },
    ], sections);
    expect(out['Fruit Punch']).toEqual(['bev']);
  });

  it('falls back to kit for a section with no dept and no parent', () => {
    const out = buildEventPlacementDeptContext([
      { dish_name: 'Mystery Dish', catalogue_section_id: 'cat-no-parent-no-dept' },
    ], sections);
    expect(out['Mystery Dish']).toEqual(['kit']);
  });

  it('ignores a malformed placement row (no dish_name / no catalogue_section_id)', () => {
    const out = buildEventPlacementDeptContext([
      { dish_name: null, catalogue_section_id: 'cat-kit-a' },
      { dish_name: 'Steam Rice', catalogue_section_id: null },
    ], sections);
    expect(out).toEqual({});
  });
});

describe('resolveDeptsForDish', () => {
  const ctx = {
    allDishesByName: {},
    sectionSalesDeptMap: {},
    metaDeptByName: {},
    dishNameToPkgDept: { 'Gajar Halwa': 'kit' },
    sectionOverrideDept: {},
  };

  it('uses real placements when any exist, ignoring the fallback chain entirely', () => {
    const placementDepts = { 'Mineral Water 250ml': ['kit', 'bev'] };
    expect(resolveDeptsForDish('Mineral Water 250ml', placementDepts, ctx)).toEqual(['kit', 'bev']);
  });

  it('falls back to the single-dept chain for a dish with zero placements', () => {
    const placementDepts = {};
    expect(resolveDeptsForDish('Gajar Halwa', placementDepts, ctx)).toEqual(['kit']);
  });
});

describe('isKitchenTrackedDept', () => {
  it('is tracked when the only department is kit', () => {
    expect(isKitchenTrackedDept(['kit'])).toBe(true);
  });

  it('is NOT tracked when the only department is bev', () => {
    expect(isKitchenTrackedDept(['bev'])).toBe(false);
  });

  it('is NOT tracked when the only department is frt', () => {
    expect(isKitchenTrackedDept(['frt'])).toBe(false);
  });

  // THE BUG this whole fix exists for: a dish genuinely placed in BOTH kit
  // and bev (the "Mineral Water 250ml" case) must resolve to Beverages only,
  // never also kept in Kitchen tracking just because it also has a
  // kitchen-side placement — bev/frt win outright, not "tracked unless
  // EVERY dept is bev/frt".
  it('bev wins outright over kit when a dish spans both', () => {
    expect(isKitchenTrackedDept(['kit', 'bev'])).toBe(false);
  });

  it('frt wins outright over kit when a dish spans both', () => {
    expect(isKitchenTrackedDept(['frt', 'kit'])).toBe(false);
  });

  it('is tracked when the dish spans kit and bak (bak is not a special exception)', () => {
    expect(isKitchenTrackedDept(['kit', 'bak'])).toBe(true);
  });

  it('handles an empty or missing dept list as tracked (vacuously true — no bev/frt present)', () => {
    expect(isKitchenTrackedDept([])).toBe(true);
    expect(isKitchenTrackedDept(undefined)).toBe(true);
  });
});

describe('resolveDeptForDish', () => {
  it('follows the documented precedence: pinned > override > package > catalogue > meta > default', () => {
    const ctx = {
      allDishesByName: { 'Golden Coin': { section_id: 'cat-x' } },
      sectionSalesDeptMap: { 'cat-x': 'bak' },
      metaDeptByName: { 'Golden Coin': 'svc' },
      dishNameToPkgDept: { 'Golden Coin': 'kit' },
      sectionOverrideDept: {},
    };
    // Package dept ('kit') wins over catalogue ('bak') and meta ('svc').
    expect(resolveDeptForDish('Golden Coin', ctx)).toBe('kit');
  });

  it('falls all the way through to DEFAULT_DEPT when nothing resolves', () => {
    const ctx = { allDishesByName: {}, sectionSalesDeptMap: {}, metaDeptByName: {}, dishNameToPkgDept: {}, sectionOverrideDept: {} };
    expect(resolveDeptForDish('Totally Unmapped Dish', ctx)).toBe('kit');
  });

  it('a pinned ice-cream/tea/coffee dish always resolves to bev, even with conflicting overrides', () => {
    const ctx = {
      allDishesByName: {},
      sectionSalesDeptMap: {},
      metaDeptByName: {},
      dishNameToPkgDept: { 'Hazelnut Coffee': 'kit' },
      sectionOverrideDept: { 'Hazelnut Coffee': 'kit' },
    };
    expect(resolveDeptForDish('Hazelnut Coffee', ctx)).toBe('bev');
  });
});

describe('resolveEffectiveFunctionType', () => {
  it('prefers the LMS raw function-type code over a stale/generic events.type', () => {
    // Reported live, 2026-12-10: a genuine Wedding whose events.type column
    // was still the generic lms-sync fallback ("Function") lost its
    // Assembly/Phera Menu, even though the SAME event's own Function Plan
    // print view correctly labeled it "Wedding" via this exact code lookup.
    const event = { type: 'Function', lms_raw: { fiscd_function_type: 3 } };
    expect(resolveEffectiveFunctionType(event)).toBe('Wedding');
  });

  it('falls back to events.type when there is no lms_raw at all (a manually-created, non-LMS event)', () => {
    expect(resolveEffectiveFunctionType({ type: 'Corporate', lms_raw: null })).toBe('Corporate');
    expect(resolveEffectiveFunctionType({ type: 'Corporate' })).toBe('Corporate');
  });

  it('falls back to events.type when the raw code has no entry in the lookup', () => {
    expect(resolveEffectiveFunctionType({ type: 'Function', lms_raw: { fiscd_function_type: 9999 } })).toBe('Function');
  });

  it('falls back to events.type when the raw code resolves to null in the lookup (code 13)', () => {
    expect(resolveEffectiveFunctionType({ type: 'Function', lms_raw: { fiscd_function_type: 13 } })).toBe('Function');
  });

  it('returns an empty string for a falsy event, or when neither source has a value', () => {
    expect(resolveEffectiveFunctionType(null)).toBe('');
    expect(resolveEffectiveFunctionType({})).toBe('');
  });
});
