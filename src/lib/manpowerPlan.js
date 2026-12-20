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

// "5 Indian & 5 Imported Fruits" -> "5+5" -- the catalogue's real dish name
// carries the full phrase (needed for matching/editing elsewhere), but the
// sheet only ever needs the two counts, per explicit instruction to save
// space. Falls back to the original name untouched for any fruit dish that
// doesn't follow the "<N> Indian ... <N> Imported" pattern (e.g. a one-off
// fruit dish that isn't named this way) -- never silently drops content.
export function fruitVarietyShort(name) {
  var m = /(\d+)[^\d]*Indian[^\d]*(\d+)[^\d]*Imported/i.exec(name || '');
  return m ? (m[1] + '+' + m[2]) : name;
}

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

// 'conti' is deliberately base-less — it shares 'chinese's own base crew (see
// chinese_conti_base below): it's really ONE team covering both counters'
// snacks, with each counter's own trigger rules (Dimsum/Sushi/... for
// chinese, Pizza for conti) adding counter-specific extra hands on top of
// that one shared base. Reading row.conti.total alone therefore under-counts
// the real headcount responsible for continental snacks by the size of that
// shared base — harmless on the Manpower Plan table (chinese/conti sit side
// by side there, so the shared-base convention is already visible), but a
// real bug for a Day Sheet badge (a kitchen-floor reader only ever sees ONE
// Day Sheet page at a time — see effectiveCellFor below, DayDishSheetPrint.jsx's
// own badge is the first caller that actually needed this).
export var COUNTER_BORROWS_BASE_FROM = { conti: 'chinese' };

// The REAL headcount + breakdown responsible for `counterKey`, folding in any
// base crew it borrows from another counter per COUNTER_BORROWS_BASE_FROM.
// Each folded-in entry is marked `borrowed:true, borrowedFrom:<counterKey>`
// so a caller can flag it as a crew SHARED with that other counter, not
// headcount exclusive to this one. A counter with nothing to borrow (or
// whose lender has no base entries this function) returns its own cell
// unchanged — never fabricates a borrowed entry that isn't really there.
export function effectiveCellFor(row, counterKey) {
  var cell = (row && row[counterKey]) || { total: 0, breakdown: [] };
  var lendKey = COUNTER_BORROWS_BASE_FROM[counterKey];
  var lendCell = lendKey && row && row[lendKey];
  if (!lendCell) return cell;
  var baseEntries = (lendCell.breakdown || []).filter(function (b) { return b.kind === 'base'; });
  if (!baseEntries.length) return cell;
  var baseTotal = baseEntries.reduce(function (s, b) { return s + (+b.headcount || 0); }, 0);
  var borrowed = baseEntries.map(function (b) { return Object.assign({}, b, { borrowed: true, borrowedFrom: lendKey }); });
  return { total: cell.total + baseTotal, breakdown: borrowed.concat(cell.breakdown) };
}

// Which OTHER counters borrow their base from `counterKey` (the reverse of
// COUNTER_BORROWS_BASE_FROM) — e.g. ['conti'] for 'chinese'. Lets a caller
// note, on the LENDING counter's own badge, that this same crew is also
// responsible for another counter's base work shown elsewhere.
export function countersBorrowingFrom(counterKey) {
  return Object.keys(COUNTER_BORROWS_BASE_FROM).filter(function (k) { return COUNTER_BORROWS_BASE_FROM[k] === counterKey; });
}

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
  tandoor_base: 'Tandoor Boys',
  tandoor_fulka: 'Fulka',
  snacks_base: 'Snacks',
  chinese_conti_base: 'Chinese snacks',
  fruit_base: 'Fruit',
};
// Every base rule shows/edits as a plain flat headcount -- "N <label>" (e.g.
// "6 Tandoor Boys", "2 Fulka", "2 Snacks") -- no "crew"/"set" unit wording in the
// UI (dropped per explicit ask — it read as noise once the counter's own
// column header already says "Tandoor"/"Snacks"/etc). Tandoor's own pax-tier rule is still internally
// defined in twos (1 set = 2 people, via kitchen_manpower_base_rules'
// ref_data) and an admin can still reason about it in sets when editing that
// rule in ManpowerRulesConfig.jsx -- but a per-function manual override is
// always a straight headcount, same as every other counter, so typing "3"
// against Tandoor means 3 people, not 3 sets.

// Recomputes a base-rule breakdown entry's "N <label>" display text for a
// manually-overridden headcount (see ManpowerPlanPrint.jsx's per-line
// override) -- without this, overriding e.g. "2 Snacks" would keep
// showing the stale label underneath it.
export function setLabelFor(ruleKey, headcount) {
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

  // Fruit dishes actually on THIS function's menu — computed up front so
  // step 1 can gate fruit_base on it. Unlike tandoor_base/snacks_base/
  // chinese_conti_base (near-universal stations every function needs
  // regardless of its exact menu), a Fruit Counter is genuinely optional
  // per package — confirmed via a real mismatch: a Sapphire Non-Veg
  // function with ZERO dishes tagged to the Fruit Counter section still
  // got "Fruit 2" added purely from its pax tier, while the Day Sheet (which
  // only ever shows dishes actually on the menu) correctly listed no fruit
  // section for it at all. Chaat avoids this same trap already (step 3
  // below is dish-count-driven, not pax-tier) — fruit_base gets the same
  // treatment here instead of inventing a new mechanism.
  var fruitDishes = dishNames.filter(function (d) {
    return (sectionsForDish(d) || []).some(function (s) { return norm(s) === norm(fruitSection); });
  });

  // 1. Pax-tier bases.
  Object.keys(BASE_RULE_TO_COUNTER).forEach(function (ruleKey) {
    var rule = baseRules[ruleKey];
    if (!rule) return;
    if (ruleKey === 'fruit_base' && fruitDishes.length === 0) return;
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
  result.other.variety = fruitDishes;

  return result;
}
