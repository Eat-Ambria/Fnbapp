// Pax-tier → headcount lookup, shared by every "how many staff does this
// pax count need" feature in this app (Service's own Waiters Ratio
// fallback table in DeptView.jsx, and the Kitchen Manpower Plan's base-crew
// tiers in manpowerPlan.js). Originally lived only inline inside DeptView.jsx's
// calcStaff — extracted here so a second consumer doesn't have to duplicate
// (and risk drifting from) the exact same nearest-ref-point-plus-extrapolation
// math.
//
// A `rule` is `{ ref: [{pax, staff}, ...], per100, per50 }`. `ref` need not be
// sorted by the caller — this sorts its own copy. Picks the highest ref point
// whose `pax` is <= the target pax (the lowest ref point if the target is
// below all of them), then extrapolates the remainder in 100-pax steps
// (`per100` staff each) plus a half-step for a remainder >= 50 (`per50`
// staff) or a proportional fraction below that. A flat/step-only rule (no
// scaling beyond its own ref points, e.g. every current Kitchen Manpower Plan
// base tier) simply sets `per100`/`per50` to 0, which makes the extrapolation
// terms collapse to 0 — no special-casing needed for "this one doesn't scale."
export function calcTierStaff(rule, pax) {
  if (!rule || !Array.isArray(rule.ref) || rule.ref.length === 0) return { staff: null };
  var refs = rule.ref.slice().sort(function (a, b) { return a.pax - b.pax; });
  var base = refs[0];
  for (var i = 0; i < refs.length; i++) {
    if (pax >= refs[i].pax) base = refs[i]; else break;
  }
  var per100 = rule.per100 || 0;
  var per50 = rule.per50 || 0;
  var diff = pax - base.pax;
  var extra100 = Math.floor(diff / 100) * per100;
  var remainder = diff % 100;
  var extra50 = remainder >= 50 ? per50 : Math.round((remainder / 100) * per100);
  var total = base.staff + extra100 + extra50;
  return { staff: total, base: base.staff, basePax: base.pax, extraPax: diff, extraStaff: extra100 + extra50, per100: per100, per50: per50 };
}
