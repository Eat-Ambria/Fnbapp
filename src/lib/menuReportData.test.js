import { describe, it, expect } from 'vitest';
import { salesPersonBucket, computeEventReport, quickClassifyEvent, fyBoundsForOffset, dedupeLmsEvents } from './menuReportData.js';
import { hydrateMenuPackages, hydrateMenuPackageSections } from '../data/menuPackages.js';
import { setDishMaster } from '../data/recipeData.js';

var catalogueSections = [
  { id: 'soup', name: 'Soup Station' },
  { id: 'mains', name: 'Indian Main Course' },
];

hydrateMenuPackages({ 'Test Package': ['Tomato Soup', 'Dal Makhani'] });
hydrateMenuPackageSections({
  'Test Package': [
    { name: 'Soup Station', catalogue_section_id: 'soup', dishes: ['Tomato Soup'] },
    { name: 'Indian Main Course', catalogue_section_id: 'mains', dishes: ['Dal Makhani'] },
  ],
});
setDishMaster({
  'Tomato Soup': { is_active: true },
  'Minestrone Soup': { is_active: true },
  'Dal Makhani': { is_active: true },
});

describe('computeEventReport', function () {
  it('classifies an event with no package as no_package, with no diff', function () {
    var r = computeEventReport({ id: 'E0', menu_package: '' }, { items: [], placements: [], catalogueSections: catalogueSections });
    expect(r.classification.tier).toBe('no_package');
    expect(r.diff).toBeNull();
  });

  it('classifies a package event whose Items tab was never opened as default/legacy, with no diff', function () {
    var r = computeEventReport(
      { id: 'E1', menu_package: 'Test Package', event_items_initialized: false, menu: ['Tomato Soup', 'Dal Makhani'] },
      { items: [], placements: [], catalogueSections: catalogueSections }
    );
    expect(r.classification.tier).toBe('default');
    expect(r.diff).toBeNull();
  });

  it('diffs an initialized event per package section: an added dish in one section, a removed dish in another', function () {
    var event = { id: 'E2', menu_package: 'Test Package', event_items_initialized: true };
    var items = [{ event_id: 'E2', dish_name: 'Tomato Soup' }, { event_id: 'E2', dish_name: 'Minestrone Soup' }];
    var placements = [
      { event_id: 'E2', dish_name: 'Tomato Soup', catalogue_section_id: 'soup' },
      { event_id: 'E2', dish_name: 'Minestrone Soup', catalogue_section_id: 'soup' },
    ];
    var r = computeEventReport(event, { items: items, placements: placements, catalogueSections: catalogueSections });
    expect(r.classification.tier).toBe('full');
    var soupSection = r.diff.sections.find(function (s) { return s.label === 'Soup Station'; });
    var mainsSection = r.diff.sections.find(function (s) { return s.label === 'Indian Main Course'; });
    expect(soupSection.added).toEqual(['Minestrone Soup']);
    expect(mainsSection.removed).toEqual(['Dal Makhani']);
  });

  it('classifies an initialized event with zero selected dishes as empty', function () {
    var r = computeEventReport(
      { id: 'E3', menu_package: 'Test Package', event_items_initialized: true },
      { items: [], placements: [], catalogueSections: catalogueSections }
    );
    expect(r.classification.tier).toBe('empty');
  });

  it('a legacy menu missing a package dish is a SUBSET of the default, not an exact match -- must classify as legacy, not default', function () {
    var r = computeEventReport(
      { id: 'E4', menu_package: 'Test Package', event_items_initialized: false, menu: ['Tomato Soup'] },
      { items: [], placements: [], catalogueSections: catalogueSections }
    );
    expect(r.classification.tier).toBe('legacy');
  });

  it('a package with no baseline dishes anywhere has nothing to diff against, same as the live FP editor’s own early-out', function () {
    hydrateMenuPackages({ 'Test Package': ['Tomato Soup', 'Dal Makhani'], 'Empty Package': ['x'] });
    hydrateMenuPackageSections({
      'Test Package': [
        { name: 'Soup Station', catalogue_section_id: 'soup', dishes: ['Tomato Soup'] },
        { name: 'Indian Main Course', catalogue_section_id: 'mains', dishes: ['Dal Makhani'] },
      ],
      'Empty Package': [{ name: 'Soup Station', catalogue_section_id: 'soup', dishes: [] }],
    });
    var r = computeEventReport(
      { id: 'E5', menu_package: 'Empty Package', event_items_initialized: true },
      { items: [{ event_id: 'E5', dish_name: 'Tomato Soup' }], placements: [{ event_id: 'E5', dish_name: 'Tomato Soup', catalogue_section_id: 'soup' }], catalogueSections: catalogueSections }
    );
    expect(r.classification.tier).toBe('no_package');
    expect(r.diff).toBeNull();
    // Restore for any later test in this file.
    hydrateMenuPackages({ 'Test Package': ['Tomato Soup', 'Dal Makhani'] });
    hydrateMenuPackageSections({
      'Test Package': [
        { name: 'Soup Station', catalogue_section_id: 'soup', dishes: ['Tomato Soup'] },
        { name: 'Indian Main Course', catalogue_section_id: 'mains', dishes: ['Dal Makhani'] },
      ],
    });
  });

  it('non-Wedding events never virtual-seed a multi-home dish\'s placement at Assembly Menu — only its real other section, matching the live editor\'s stripWeddingOnlyCatalogueIds', function () {
    var catalogueSectionsWithAssembly = catalogueSections.concat([{ id: 'assembly', name: 'Assembly Menu' }, { id: 'bev', name: 'Beverages' }]);
    hydrateMenuPackages({ 'Wedding Pkg': ['Mineral Water 250ml'] });
    hydrateMenuPackageSections({
      'Wedding Pkg': [
        { name: 'Assembly Menu', catalogue_section_id: 'assembly', dishes: ['Mineral Water 250ml'] },
        { name: 'Beverages', catalogue_section_id: 'bev', dishes: ['Mineral Water 250ml'] },
      ],
    });
    var items = [{ event_id: 'E6', dish_name: 'Mineral Water 250ml' }];

    var corporate = computeEventReport(
      { id: 'E6', type: 'Corporate', menu_package: 'Wedding Pkg', event_items_initialized: true },
      { items: items, placements: [], catalogueSections: catalogueSectionsWithAssembly }
    );
    var assemblySectionCorporate = corporate.diff.sections.find(function (s) { return s.label === 'Assembly Menu'; });
    var bevSectionCorporate = corporate.diff.sections.find(function (s) { return s.label === 'Beverages'; });
    expect(assemblySectionCorporate.removed).toEqual(['Mineral Water 250ml']);
    expect(bevSectionCorporate.added).toEqual([]);
    expect(bevSectionCorporate.removed).toEqual([]);

    var wedding = computeEventReport(
      { id: 'E6', type: 'Wedding', menu_package: 'Wedding Pkg', event_items_initialized: true },
      { items: items, placements: [], catalogueSections: catalogueSectionsWithAssembly }
    );
    var assemblySectionWedding = wedding.diff.sections.find(function (s) { return s.label === 'Assembly Menu'; });
    expect(assemblySectionWedding.removed).toEqual([]);

    // Restore for any later test in this file.
    hydrateMenuPackages({ 'Test Package': ['Tomato Soup', 'Dal Makhani'] });
    hydrateMenuPackageSections({
      'Test Package': [
        { name: 'Soup Station', catalogue_section_id: 'soup', dishes: ['Tomato Soup'] },
        { name: 'Indian Main Course', catalogue_section_id: 'mains', dishes: ['Dal Makhani'] },
      ],
    });
  });
});

describe('quickClassifyEvent', function () {
  it('matches computeEventReport’s own classification for the exact same non-initialized event -- the Reports list badge and the detail overlay can never disagree', function () {
    var event = { id: 'E6', menu_package: 'Test Package', event_items_initialized: false, menu: ['Tomato Soup'] };
    var quick = quickClassifyEvent(event);
    var full = computeEventReport(event, { items: [], placements: [], catalogueSections: catalogueSections });
    expect(quick.classification).toEqual(full.classification);
    expect(quick.classification.tier).toBe('legacy');
  });
});

describe('fyBoundsForOffset', function () {
  it('a date in April counts as the START of that calendar year’s FY', function () {
    var fy = fyBoundsForOffset('2026-04-01', 0);
    expect(fy).toEqual({ from: '2026-04-01', to: '2027-03-31', label: 'FY 2026–27' });
  });
  it('a date in March counts as the END of the PRIOR calendar year’s FY, not its own', function () {
    var fy = fyBoundsForOffset('2026-03-31', 0);
    expect(fy).toEqual({ from: '2025-04-01', to: '2026-03-31', label: 'FY 2025–26' });
  });
  it('a date in December falls mid-FY, same as the one containing April of that year', function () {
    var fy = fyBoundsForOffset('2026-12-09', 0);
    expect(fy).toEqual({ from: '2026-04-01', to: '2027-03-31', label: 'FY 2026–27' });
  });
  it('steps a whole FY back/forward per unit of offset, independent of which month `today` falls in', function () {
    expect(fyBoundsForOffset('2026-12-09', -1)).toEqual({ from: '2025-04-01', to: '2026-03-31', label: 'FY 2025–26' });
    expect(fyBoundsForOffset('2026-12-09', 1)).toEqual({ from: '2027-04-01', to: '2028-03-31', label: 'FY 2027–28' });
  });
  it('a January–March `today` combined with a non-zero offset still steps from the PRIOR calendar year’s FY', function () {
    expect(fyBoundsForOffset('2027-02-15', -1)).toEqual({ from: '2025-04-01', to: '2026-03-31', label: 'FY 2025–26' });
  });
});

describe('salesPersonBucket', function () {
  it('prefers the resolved name when present', function () {
    expect(salesPersonBucket({ id: 'LMS-V-1-2026-01-01', sales_person_name: 'Rohit Malhotra' }))
      .toEqual({ key: 'name:Rohit Malhotra', label: 'Rohit Malhotra' });
  });
  it('buckets a non-LMS event as Manual entry', function () {
    expect(salesPersonBucket({ id: 'abc123' })).toEqual({ key: 'manual', label: 'Manual entry' });
  });
  it('buckets an LMS event with an id but no resolved name as unresolved', function () {
    expect(salesPersonBucket({ id: 'LMS-V-1-2026-01-01', lms_entered_by_id: '7' }))
      .toEqual({ key: 'unresolved:7', label: 'LMS user #7 (unresolved)' });
  });
  it('buckets an LMS event with neither id nor name as Unknown', function () {
    expect(salesPersonBucket({ id: 'LMS-V-1-2026-01-01' })).toEqual({ key: 'unknown', label: 'Unknown' });
  });
  it('handles a null event', function () {
    expect(salesPersonBucket(null)).toEqual({ key: 'unknown', label: 'Unknown' });
  });
});

describe('dedupeLmsEvents', function () {
  it('collapses two rows sharing contract/date/guest/session down to the one with the later lms_synced_at', function () {
    var older = { id: 'LMS-V-00433-2026-06-29', lms_contract: '00433', date: '2026-06-29', guest: 'Mr X', lms_synced_at: '2026-01-01T00:00:00Z', lms_raw: { fiscd_session: 'Dinner' }, pax: 200 };
    var newer = { id: 'LMS-V-00433-2026-06-29-456', lms_contract: '00433', date: '2026-06-29', guest: 'Mr X', lms_synced_at: '2026-06-01T00:00:00Z', lms_raw: { fiscd_session: 'Dinner' }, pax: 200 };
    var result = dedupeLmsEvents([older, newer]);
    expect(result).toEqual([newer]);
  });

  it('keeps two sibling functions under the same contract+date+guest as separate rows when their session differs', function () {
    var lunch = { id: 'E-L', lms_contract: '00312', date: '2026-07-01', guest: 'Mrs Y', lms_synced_at: '2026-01-01T00:00:00Z', lms_raw: { chcd_session: 'Lunch' } };
    var dinner = { id: 'E-D', lms_contract: '00312', date: '2026-07-01', guest: 'Mrs Y', lms_synced_at: '2026-01-01T00:00:00Z', lms_raw: { chcd_session: 'Dinner' } };
    var result = dedupeLmsEvents([lunch, dinner]);
    expect(result).toEqual([lunch, dinner]);
  });

  it('leaves manually-created events (no lms_contract) completely untouched, even sharing date/guest', function () {
    var a = { id: 'manual-1', date: '2026-07-01', guest: 'Mrs Y' };
    var b = { id: 'manual-2', date: '2026-07-01', guest: 'Mrs Y' };
    expect(dedupeLmsEvents([a, b])).toEqual([a, b]);
  });

  it('keeps the first-seen row deterministically when lms_synced_at ties or is missing', function () {
    var first = { id: 'E-1', lms_contract: '00900', date: '2026-08-01', guest: 'Mr Z', lms_raw: {} };
    var second = { id: 'E-2', lms_contract: '00900', date: '2026-08-01', guest: 'Mr Z', lms_raw: {} };
    expect(dedupeLmsEvents([first, second])).toEqual([first]);
  });
});
