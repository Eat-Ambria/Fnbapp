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
// (flagged via `exceedsConfiguredTiers` on computeServiceManpowerPlan's
// result below, which also extrapolates past it when it can). A pax count
// below every configured tier (there's no 0 tier) falls back the same way
// to the lowest tier (`belowConfiguredTiers`), which also extrapolates
// below it when it can -- see computeServiceManpowerPlan.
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
//
// A pax count ABOVE every configured tier doesn't just flatly reuse the
// highest tier's numbers (a 700-pax function needs more staff than a
// 450-pax one, even if the admin never typed in a 700 column) -- it
// extrapolates each field/role independently from the trend between the
// two highest configured tiers (plain two-point slope, same idea as
// staffAllocation.js's calcTierStaff per100/per50 extrapolation, just
// auto-derived from the admin's own data instead of a separately-entered
// rate, since asking an admin to fill in a per-100-pax rate for every one
// of 13 particulars x 2 roles would be its own editor). Needs at least 2
// configured tiers to have a trend to extend from; with only one tier
// there's nothing to extrapolate, so it still just flatly reuses that one
// tier (`extrapolated: false` tells the caller which case it got, so the UI
// can suggest "add a bigger tier" vs. "add a second tier to enable scaling").
//
// Symmetrically, a pax count BELOW every configured tier (there's no 0
// tier -- the editor's lowest column is typically "200 pax") extrapolates
// DOWN from the trend between the two LOWEST configured tiers, the same
// two-point-slope idea mirrored the other direction -- a 30-pax function
// should need noticeably less staff than the 200-pax tier it would
// otherwise flatly inherit (`extrapolatedLow`/`belowConfiguredTiers`, the
// low-side mirror of `extrapolated`/`exceedsConfiguredTiers`). Each
// extrapolated value is clamped against its own nearest tier's entered
// number (can't go lower than what a decreasing trend implies going up;
// can't go higher than what an increasing trend implies going down) and
// floored at 0 -- a field can't need negative staff.
export function computeServiceManpowerPlan(baselineRow, pax) {
  var breakpoints = (baselineRow && baselineRow.pax_breakpoints) || [];
  var idx = resolvePaxTierIndex(breakpoints, pax);
  if (idx === -1) return null;
  var values = (baselineRow && baselineRow.values) || {};
  var sorted = breakpoints.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return a.p - b.p; });
  var maxPax = sorted[sorted.length - 1].p;
  var minPax = sorted[0].p;
  var exceeds = pax > maxPax;
  var below = pax < minPax;
  var hiTier = sorted[sorted.length - 1];
  var loTier = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
  var canExtrapolateHigh = exceeds && !!loTier && (hiTier.p - loTier.p) > 0;
  var loBottomTier = sorted[0];
  var hiBottomTier = sorted.length >= 2 ? sorted[1] : null;
  var canExtrapolateLow = below && !!hiBottomTier && (hiBottomTier.p - loBottomTier.p) > 0;

  var rows = SERVICE_MANPOWER_FIELDS.map(function (f) {
    var v = values[f.key] || {};
    function at(i) { return Math.max(0, Math.round(+((Array.isArray(v.waiter) ? v.waiter[i] : 0)) || 0)); }
    function atCaptain(i) { return Math.max(0, Math.round(+((Array.isArray(v.captain) ? v.captain[i] : 0)) || 0)); }
    var waiter = at(idx);
    var captain = atCaptain(idx);
    if (canExtrapolateHigh) {
      var span = hiTier.p - loTier.p;
      var wSlope = (at(hiTier.i) - at(loTier.i)) / span;
      var cSlope = (atCaptain(hiTier.i) - atCaptain(loTier.i)) / span;
      waiter = Math.max(at(hiTier.i), Math.round(at(hiTier.i) + wSlope * (pax - hiTier.p)));
      captain = Math.max(atCaptain(hiTier.i), Math.round(atCaptain(hiTier.i) + cSlope * (pax - hiTier.p)));
    } else if (canExtrapolateLow) {
      var spanLo = hiBottomTier.p - loBottomTier.p;
      var wSlopeLo = (at(hiBottomTier.i) - at(loBottomTier.i)) / spanLo;
      var cSlopeLo = (atCaptain(hiBottomTier.i) - atCaptain(loBottomTier.i)) / spanLo;
      waiter = Math.min(at(loBottomTier.i), Math.max(0, Math.round(at(loBottomTier.i) + wSlopeLo * (pax - loBottomTier.p))));
      captain = Math.min(atCaptain(loBottomTier.i), Math.max(0, Math.round(atCaptain(loBottomTier.i) + cSlopeLo * (pax - loBottomTier.p))));
    }
    return { key: f.key, label: f.label, waiter: waiter, captain: captain };
  });
  var totals = rows.reduce(function (acc, r) { acc.waiter += r.waiter; acc.captain += r.captain; return acc; }, { waiter: 0, captain: 0 });
  return {
    tierIndex: idx,
    tierPax: breakpoints[idx],
    exceedsConfiguredTiers: exceeds,
    belowConfiguredTiers: below,
    extrapolated: canExtrapolateHigh,
    extrapolatedLow: canExtrapolateLow,
    trendFromPax: canExtrapolateHigh ? loTier.p : null,
    trendToPax: canExtrapolateLow ? hiBottomTier.p : null,
    rows: rows,
    totals: totals,
  };
}

// Phase 3 — layers a function's manual Waiter/Captain corrections
// (service_manpower_overrides, one row per event/particular/role) on top of
// a computed plan. Kept as its own pure function, separate from
// computeServiceManpowerPlan, so the baseline computation stays testable
// with no knowledge of overrides at all, and this merge step stays testable
// with no knowledge of baselines/extrapolation at all.
//
// `overridesForEvent` is { [particularKey]: { waiter?: number, captain?: number } }
// -- only the overridden role(s) of a particular are present, matching how
// the overrides table itself is read back (one row per overridden cell, no
// row at all for a cell left at its computed default). Returns a new plan
// object (never mutates `plan`); rows gain `waiterOverridden`/
// `captainOverridden` flags so the UI can badge an edited cell, and totals
// are recomputed from the final (possibly overridden) per-row values.
export function applyManpowerOverrides(plan, overridesForEvent) {
  if (!plan) return plan;
  var overrides = overridesForEvent || {};
  var rows = plan.rows.map(function (row) {
    var ov = overrides[row.key] || {};
    var waiterOverridden = ov.waiter !== undefined && ov.waiter !== null;
    var captainOverridden = ov.captain !== undefined && ov.captain !== null;
    return {
      key: row.key,
      label: row.label,
      waiter: waiterOverridden ? +ov.waiter : row.waiter,
      captain: captainOverridden ? +ov.captain : row.captain,
      computedWaiter: row.waiter,
      computedCaptain: row.captain,
      waiterOverridden: waiterOverridden,
      captainOverridden: captainOverridden,
    };
  });
  var totals = rows.reduce(function (acc, r) { acc.waiter += r.waiter; acc.captain += r.captain; return acc; }, { waiter: 0, captain: 0 });
  return Object.assign({}, plan, { rows: rows, totals: totals });
}
