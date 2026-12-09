import { describe, it, expect } from 'vitest';
import { normSectionLabel, buildSectionTimingLookup, timingFieldGroup, formatSectionTiming } from './sectionTimingMap.js';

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
});
