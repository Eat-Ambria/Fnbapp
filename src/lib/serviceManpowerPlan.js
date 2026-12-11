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
  { key: 'bar_counter',     label: 'Bar Counter' },
  { key: 'floor',           label: 'Floor' },
  { key: 'bride_groom',     label: 'Bride & Groom' },
  { key: 'vedi',            label: 'Vedi' },
  { key: 'assembly_point',  label: 'Assembly Point' },
  { key: 'food_pickup',     label: 'Food Pick-Up' },
  { key: 'hard_drink',      label: 'Hard Drink' },
  { key: 'food_testing',    label: 'Food Testing' },
  { key: 'manager',         label: 'Manager' },
  { key: 'captain',         label: 'Captain' },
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
