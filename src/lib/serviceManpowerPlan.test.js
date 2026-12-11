import { describe, it, expect } from 'vitest';
import { SERVICE_MANPOWER_FIELDS, SERVICE_MANPOWER_ROLES, SERVICE_MANPOWER_PROFILES, resolveServiceManpowerProfile } from './serviceManpowerPlan.js';

describe('SERVICE_MANPOWER_FIELDS', () => {
  it('has 16 particulars with unique keys', () => {
    expect(SERVICE_MANPOWER_FIELDS.length).toBe(16);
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
