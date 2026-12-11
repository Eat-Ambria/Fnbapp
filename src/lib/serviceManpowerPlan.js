// Service Manpower Plan -- Phase 1: shared, pure constants/rules behind the
// admin "master control" baseline editor (ServiceManpowerBaselineConfig.jsx),
// reading/writing the service_manpower_baselines table (see
// supabase/migrations/20261211000000_service_manpower_baselines.sql).
//
// This is a SEPARATE feature from the Kitchen Manpower Plan
// (src/lib/manpowerPlan.js) -- different department (Service, not Kitchen),
// different shape (a flat pax-tier baseline per "particular x role", not
// dish/section-triggered add-ons). The per-event picker/calculator (phase 2:
// pick a date -> pick an event -> compute+override its own manpower) is
// later work; this file only has what the baseline editor needs so far.

// The 16 "particulars" from the real paper Service manpower form, in the
// form's own order -- the one (now-illegible, struck-through) duplicate row
// on the photographed sheet is deliberately omitted.
export var SERVICE_MANPOWER_FIELDS = [
  { key: 'snacks_pickup',   label: 'Snacks Pick-up' },
  { key: 'soft_drink',      label: 'Soft Drink' },
  { key: 'tea_coffee_soup', label: 'Tea/Coffee/Soup' },
  { key: 'snacks_trolly',   label: 'Snacks Trolly' },
  { key: 'shadow',          label: 'Shadow' },
  { key: 'floor',           label: 'Floor' },
  { key: 'bride_groom',     label: 'Bride & Groom' },
  { key: 'assembly_point',  label: 'Assembly Point' },
  { key: 'food_pickup',     label: 'Food Pick-Up' },
  { key: 'food_testing',    label: 'Food Testing' },
  { key: 'live',            label: 'Live' },
  { key: 'fruit',           label: 'Fruit' },
  { key: 'chaat',           label: 'Chaat' },
];

// Every particular is staffed by two roles -- the user's own explicit ask
// ("give me 2 fields besides each field Waiter and Captain"), independent of
// a particular ALSO happening to be named "Manager"/"Captain" (those are
// still just rows needing their own Waiter/Captain headcount, same as every
// other row).
export var SERVICE_MANPOWER_ROLES = [
  { key: 'waiter',  label: 'Waiter' },
  { key: 'captain', label: 'Captain' },
];

// Two baseline profiles. 'multicuisine' doubles as the fallback baseline for
// every package that is NOT a Luxury one (Double Magnum, Magnum, Sapphire,
// ...) -- only resolveServiceManpowerProfile() below decides which profile a
// given menu package actually uses; Veg vs Non-Veg never changes the
// profile, per the user's own grouping ("Multicuisine Veg and Non Veg" share
// one baseline, "Luxury Veg and Non Veg" share the other).
export var SERVICE_MANPOWER_PROFILES = [
  { key: 'multicuisine', label: 'Multi-Cuisine (+ every other package)' },
  { key: 'luxury',       label: 'Luxury' },
];

// Which baseline profile a menu package's staffing should follow. Only a
// package whose name actually contains "luxury" uses the 'luxury' row;
// everything else -- including packages that don't exist yet -- follows
// 'multicuisine'. Case-insensitive so "Luxury Veg"/"LUXURY NON-VEG"/etc. all
// match the same way MENU_PACKAGES names already vary in casing elsewhere in
// this app.
export function resolveServiceManpowerProfile(pkgName) {
  var n = String(pkgName || '').toLowerCase();
  return n.indexOf('luxury') !== -1 ? 'luxury' : 'multicuisine';
}

// Phase 2 — per-function compute, reading a baseline row the admin editor
// (ServiceManpowerBaselineConfig.jsx) saved.
//
// Breakpoints are tier CEILINGS (the column headed "200 pax" covers
// "functions up to 200 pax"), not lower bounds like staffAllocation.js's
// calcTierStaff ref points -- confirmed by the editor's own seed data
// ([200,400,600], no 0 tier) and its column label ("{pax} pax", never
// "{pax}+ pax"). So this picks the first breakpoint >= pax; a pax count
// bigger than every configured tier falls back to the highest tier
// (flagged via `exceedsConfiguredTiers`) since this feature has no per-100
// extrapolation, only "the admin adds another pax tier" to cover it.
export function resolvePaxTierIndex(breakpoints, pax) {
  if (!Array.isArray(breakpoints) || breakpoints.length === 0) return -1;
  var sorted = breakpoints.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return a.p - b.p; });
  for (var k = 0; k < sorted.length; k++) {
    if (pax <= sorted[k].p) return sorted[k].i;
  }
  return sorted[sorted.length - 1].i;
}

// Resolves the Waiter/Captain headcount for every particular, plus
// per-role totals, for one function's pax against one baseline row (the
// same { pax_breakpoints, values } shape service_manpower_baselines
// stores). Returns null when the row has no pax tiers configured yet (no
// migration-seeded row, or an admin cleared every tier).
export function computeServiceManpowerPlan(baselineRow, pax) {
  var breakpoints = (baselineRow && baselineRow.pax_breakpoints) || [];
  var idx = resolvePaxTierIndex(breakpoints, pax);
  if (idx === -1) return null;
  var values = (baselineRow && baselineRow.values) || {};
  var rows = SERVICE_MANPOWER_FIELDS.map(function (f) {
    var v = values[f.key] || {};
    var waiter = Math.max(0, Math.round(+((Array.isArray(v.waiter) ? v.waiter[idx] : 0)) || 0));
    var captain = Math.max(0, Math.round(+((Array.isArray(v.captain) ? v.captain[idx] : 0)) || 0));
    return { key: f.key, label: f.label, waiter: waiter, captain: captain };
  });
  var totals = rows.reduce(function (acc, r) { acc.waiter += r.waiter; acc.captain += r.captain; return acc; }, { waiter: 0, captain: 0 });
  return {
    tierIndex: idx,
    tierPax: breakpoints[idx],
    exceedsConfiguredTiers: pax > Math.max.apply(null, breakpoints),
    rows: rows,
    totals: totals,
  };
}
