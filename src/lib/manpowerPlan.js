// Kitchen Manpower Plan — pure rule-evaluation engine.
//
// Computes, for ONE function (a flat list of its selected dish names), how
// many staff each live kitchen counter needs. Deliberately decoupled from
// Supabase/React: callers resolve dish->section membership themselves (via
// `sectionsForDish`) and pass in the two admin-editable rule tables, so this
// file can be unit-tested with plain objects and arrays — no mocking of
// dishSections.js/supabase required.
//
// See C:\Users\prati\.claude\plans\wobbly-mixing-pretzel.md ("Manpower Plan")
// for the full worked-out rule set and why each counter behaves the way it
// does (several counters have NO pax base at all — purely dish-triggered —
// which is intentional, not a gap).
import { calcTierStaff } from './staffAllocation.js';

export var MANPOWER_COUNTERS = [
  { key: 'tandoor', label: 'Tandoor' },
  { key: 'snacks', label: 'Snacks' },
  { key: 'indian_curry', label: 'Indian Curry' },
  { key: 'chinese', label: 'Chinese' },
  { key: 'conti', label: 'Conti' },
  { key: 'indian_sweet', label: 'Indian Sweet' },
  { key: 'chaat', label: 'Chaat' },
  { key: 'other', label: 'Other' },
];

// Counters that take a pax-tier BASE crew (via kitchen_manpower_base_rules).
// Conti deliberately has no base of its own — it shares Chinese's base crew.
// Indian Curry/Indian Sweet/Chaat have no base at all — purely dish/count
// driven. "tandoor_fulka" base feeds into the Tandoor counter alongside
// "tandoor_base", shown as its own breakdown line.
var BASE_RULE_TO_COUNTER = {
  tandoor_base: 'tandoor',
  tandoor_fulka: 'tandoor',
  snacks_base: 'snacks',
  chinese_conti_base: 'chinese',
  fruit_base: 'other',
};
var BASE_RULE_LABEL = {
  tandoor_base: 'Tandoor sets',
  tandoor_fulka: 'Fulka crew',
  snacks_base: 'Snacks crew',
  chinese_conti_base: 'Chinese & Conti snacks crew',
  fruit_base: 'Fruit crew',
};
// Tandoor is the one counter whose base crew is actually counted/written in
// "sets" on the paper sheet (1 set = 2 people) rather than a flat headcount
// — e.g. "2 set" / "1 set fulka". Every other counter's base is a flat
// headcount on the sheet, so they just show "N <label>" (e.g. "2 Snacks
// crew") — still a count, just not in set units.
var SET_LABEL = {
  tandoor_base: function (staff) { return Number.isInteger(staff / 2) ? ((staff / 2) + ' set') : (staff + ' tandoor crew'); },
  tandoor_fulka: function (staff) { return Number.isInteger(staff / 2) ? ((staff / 2) + ' set fulka') : (staff + ' fulka crew'); },
};
// The unit a breakdown entry is edited/displayed in, as a multiple of actual
// headcount (people) -- only Tandoor's two base rules are written in "sets"
// (1 set = 2 people) on the paper sheet; every other rule is edited directly
// in people. Used by ManpowerPlanPrint.jsx's per-line override so typing "3"
// against "3 set" means 3 sets (6 people), not 3 people.
export function unitSizeFor(ruleKey) {
  return SET_LABEL[ruleKey] ? 2 : 1;
}

// Recomputes a base-rule breakdown entry's display text ("N set" for Tandoor,
// "N <label>" for every other base rule) for a manually-overridden headcount
// (see ManpowerPlanPrint.jsx's per-line override) -- without this, overriding
// e.g. "1 set fulka" or "2 Snacks crew" would keep showing the stale label
// underneath it.
export function setLabelFor(ruleKey, headcount) {
  if (SET_LABEL[ruleKey]) return SET_LABEL[ruleKey](headcount);
  var label = BASE_RULE_LABEL[ruleKey];
  return label ? (headcount + ' ' + label) : null;
}

function norm(s) { return String(s || '').trim().toLowerCase(); }

function dishMatchesRule(dishNames, sectionsForDish, rule) {
  var mv = norm(rule.match_value);
  if (!mv) return false;
  if (rule.match_type === 'dish') {
    return dishNames.some(function (d) { return norm(d) === mv; });
  }
  if (rule.match_type === 'dish_pattern') {
    return dishNames.some(function (d) { return norm(d).indexOf(mv) !== -1; });
  }
  if (rule.match_type === 'section') {
    return dishNames.some(function (d) {
      var secs = sectionsForDish(d) || [];
      return secs.some(function (s) { return norm(s) === mv; });
    });
  }
  return false;
}

// `baseRules`: { [counter_key]: { ref:[{pax,staff}], per100, per50 } } — any
// of the 5 keys in BASE_RULE_TO_COUNTER may be absent (treated as 0).
// `triggerRules`: array of { counter_key, label, match_type, match_value,
//   headcount, share_group, sort_order, is_active }, unsorted ok.
// `sectionsForDish(dishName)`: returns an array of section-name strings the
// dish belongs to (ANY membership — ok to return several).
export function computeManpowerRow(opts) {
  var dishNames = (opts.dishNames || []).filter(Boolean);
  var sectionsForDish = opts.sectionsForDish || function () { return []; };
  var baseRules = opts.baseRules || {};
  var triggerRules = (opts.triggerRules || []).filter(function (r) { return r.is_active !== false; });
  var pax = +opts.pax || 0;
  var chaatSection = opts.chaatSectionName || 'Chaat Station';
  var fruitSection = opts.fruitSectionName || 'Fruit Counter';

  var result = {};
  MANPOWER_COUNTERS.forEach(function (c) { result[c.key] = { total: 0, breakdown: [] }; });

  // 1. Pax-tier bases.
  Object.keys(BASE_RULE_TO_COUNTER).forEach(function (ruleKey) {
    var rule = baseRules[ruleKey];
    if (!rule) return;
    var staff = calcTierStaff(rule, pax).staff;
    if (!staff) return;
    var counterKey = BASE_RULE_TO_COUNTER[ruleKey];
    result[counterKey].total += staff;
    var display = setLabelFor(ruleKey, staff);
    // `key` is what a per-line manual override targets (see
    // ManpowerPlanPrint.jsx's saveLineOverride) -- stable across renders
    // since it's the rule's own identity, not its position in the array.
    result[counterKey].breakdown.push({ key: ruleKey, label: BASE_RULE_LABEL[ruleKey], display: display, headcount: staff, kind: 'base' });
  });

  // 2. Dish/section-triggered add-ons, share_group rules fire at most once.
  var firedGroups = {};
  triggerRules
    .slice()
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
    .forEach(function (rule) {
      if (rule.share_group && firedGroups[rule.share_group]) return;
      if (!dishMatchesRule(dishNames, sectionsForDish, rule)) return;
      var counterKey = rule.counter_key;
      if (!result[counterKey]) return; // unknown counter_key — ignore rather than throw
      var hc = +rule.headcount || 0;
      result[counterKey].total += hc;
      // rule.id is the DB row's uuid; fall back to the label for callers
      // (e.g. unit tests) that construct rule objects without one.
      result[counterKey].breakdown.push({ key: rule.id != null ? rule.id : rule.label, label: rule.label, headcount: hc, kind: 'trigger' });
      if (rule.share_group) firedGroups[rule.share_group] = true;
    });

  // 3. Chaat — 1 person per selected dish in the Chaat section, not a trigger.
  var chaatDishes = dishNames.filter(function (d) {
    return (sectionsForDish(d) || []).some(function (s) { return norm(s) === norm(chaatSection); });
  });
  result.chaat.total += chaatDishes.length;
  result.chaat.breakdown.push({ key: 'chaat_count', label: chaatDishes.length + ' chaat dish(es)', headcount: chaatDishes.length, kind: 'count' });

  // 4. Fruit variety — informational only, never added to "other"'s total.
  var fruitDishes = dishNames.filter(function (d) {
    return (sectionsForDish(d) || []).some(function (s) { return norm(s) === norm(fruitSection); });
  });
  result.other.variety = fruitDishes;

  return result;
}
