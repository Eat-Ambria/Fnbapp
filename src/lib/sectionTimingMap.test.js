import { describe, it, expect } from 'vitest';
import { normSectionLabel, buildSectionTimingLookup, timingFieldGroup, formatSectionTiming, buildSectionParentByChildName, resolveTimingField } from './sectionTimingMap.js';

describe('normSectionLabel', function () {
  it('trims and lowercases', function () {
    expect(normSectionLabel('  Pan Asian Snacks  ')).toBe('pan asian snacks');
  });
  it('handles null/undefined', function () {
    expect(normSectionLabel(null)).toBe('');
    expect(normSectionLabel(undefined)).toBe('');
  });
});

describe('buildSectionTimingLookup', function () {
  it('keys by normalized label', function () {
    var map = buildSectionTimingLookup([
      { section_label: 'Pan Asian Snacks', timing_field: 'snacks_time' },
      { section_label: '  Soup Station ', timing_field: 'live_start_time' },
    ]);
    expect(map.get('pan asian snacks')).toBe('snacks_time');
    expect(map.get('soup station')).toBe('live_start_time');
    expect(map.get('chinese mains')).toBeUndefined();
  });
  it('skips rows with no section_label', function () {
    var map = buildSectionTimingLookup([{ timing_field: 'snacks_time' }]);
    expect(map.size).toBe(0);
  });
  it('handles empty/missing input', function () {
    expect(buildSectionTimingLookup(null).size).toBe(0);
    expect(buildSectionTimingLookup([]).size).toBe(0);
  });
});

describe('timingFieldGroup', function () {
  it('finds a known field', function () {
    expect(timingFieldGroup('snacks_time')).toEqual({ id: 'snacks_time', label: 'Snacks', end: 'snacks_end_time' });
  });
  it('returns null for an unknown field', function () {
    expect(timingFieldGroup('not_a_real_field')).toBeNull();
  });
});

describe('formatSectionTiming', function () {
  it('joins start and end when both are set', function () {
    var row = { live_start_time: '07:00 PM', live_end_time: '12:00 AM' };
    expect(formatSectionTiming(row, 'live_start_time')).toBe('07:00 PM–12:00 AM');
  });
  it('shows just the start when there is no end value', function () {
    var row = { snacks_time: '07:00 PM', snacks_end_time: null };
    expect(formatSectionTiming(row, 'snacks_time')).toBe('07:00 PM');
  });
  it('shows just the start for a field with no end counterpart at all', function () {
    var row = { main_course_time: '08:00 PM' };
    expect(formatSectionTiming(row, 'main_course_time')).toBe('08:00 PM');
  });
  it('returns empty string when neither bound is set', function () {
    expect(formatSectionTiming({}, 'snacks_time')).toBe('');
  });
  it('returns empty string for a null fp row', function () {
    expect(formatSectionTiming(null, 'snacks_time')).toBe('');
  });
  it('returns empty string for an unknown field', function () {
    expect(formatSectionTiming({ snacks_time: '07:00 PM' }, 'not_a_real_field')).toBe('');
  });
  it('hides assembly_time when assembly_enabled is false, even if a time is set', function () {
    var row = { assembly_time: '06:00 PM', assembly_enabled: false };
    expect(formatSectionTiming(row, 'assembly_time')).toBe('');
  });
  it('shows assembly_time when assembly_enabled is true', function () {
    var row = { assembly_time: '06:00 PM', assembly_enabled: true };
    expect(formatSectionTiming(row, 'assembly_time')).toBe('06:00 PM');
  });
});

describe('buildSectionParentByChildName', function () {
  var sectionsById = {
    'p1': { id: 'p1', name: 'Chinese & Pan Asian', parent_section_id: null },
    'c1': { id: 'c1', name: 'Pan Asian Snacks', parent_section_id: 'p1' },
    'c2': { id: 'c2', name: '  Soup Station ', parent_section_id: 'p1' },
    'orphan': { id: 'orphan', name: 'Orphaned Child', parent_section_id: 'missing-parent-id' },
  };
  it('maps each normalized child name to its parent\'s own (unnormalized) name', function () {
    var map = buildSectionParentByChildName(sectionsById);
    expect(map.get('pan asian snacks')).toBe('Chinese & Pan Asian');
    expect(map.get('soup station')).toBe('Chinese & Pan Asian');
  });
  it('does not map a top-level section (no parent_section_id) as anyone\'s child', function () {
    var map = buildSectionParentByChildName(sectionsById);
    expect(map.get('chinese & pan asian')).toBeUndefined();
  });
  it('drops a child whose parent_section_id points at nothing in the map, rather than throwing', function () {
    var map = buildSectionParentByChildName(sectionsById);
    expect(map.get('orphaned child')).toBeUndefined();
  });
  it('handles empty/missing input', function () {
    expect(buildSectionParentByChildName(null).size).toBe(0);
    expect(buildSectionParentByChildName({}).size).toBe(0);
  });
  it('is immune to a prototype-polluting section name (returns a Map, not a plain object)', function () {
    var map = buildSectionParentByChildName({
      'p1': { id: 'p1', name: 'Parent', parent_section_id: null },
      'c1': { id: 'c1', name: '__proto__', parent_section_id: 'p1' },
    });
    expect(map.get('constructor')).toBeUndefined();
    expect(map.get('__proto__')).toBe('Parent');
  });
});

describe('resolveTimingField', function () {
  var timingMap = buildSectionTimingLookup([
    { section_label: 'Chinese & Pan Asian', timing_field: 'live_start_time' },
    { section_label: 'Soup Station', timing_field: 'snacks_time' },
  ]);
  var parentByChild = new Map([
    ['pan asian snacks', 'Chinese & Pan Asian'],
    ['dimsum counter', 'Chinese & Pan Asian'],
    ['soup station', 'Chinese & Pan Asian'],
  ]);

  it('prefers a direct mapping on the label itself over an inherited parent mapping', function () {
    // Soup Station has its OWN direct mapping (snacks_time) but is also
    // listed as a child of Chinese & Pan Asian (live_start_time) — direct
    // must win, not the parent's.
    expect(resolveTimingField('Soup Station', timingMap, parentByChild)).toBe('snacks_time');
  });
  it('falls back to the parent mapping when the label has none of its own', function () {
    expect(resolveTimingField('Pan Asian Snacks', timingMap, parentByChild)).toBe('live_start_time');
    expect(resolveTimingField('Dimsum Counter', timingMap, parentByChild)).toBe('live_start_time');
  });
  it('returns undefined when neither the label nor its parent has a mapping', function () {
    expect(resolveTimingField('Hot Desserts', timingMap, parentByChild)).toBeUndefined();
  });
  it('returns undefined for a falsy label or a missing sectionTimingMap', function () {
    expect(resolveTimingField('', timingMap, parentByChild)).toBeUndefined();
    expect(resolveTimingField(null, timingMap, parentByChild)).toBeUndefined();
    expect(resolveTimingField('Pan Asian Snacks', null, parentByChild)).toBeUndefined();
  });
});
