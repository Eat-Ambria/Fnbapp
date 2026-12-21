// Ambria FnB — Service Manpower Plan's "Menu by Section" grouping.
//
// Groups a function's actual built menu (its event_items dish names) into 6
// fixed operational buckets — Chaat, Pre-Dining Live, Beverages, Pass Around
// Snacks, Main Course, Assembly Menu — via an admin-editable mapping from
// real dish_catalogue_sections rows to one of these 6 keys
// (service_menu_category_map, see MenuSectionCategoryConfig.jsx). Pure, no
// Supabase here, so it's unit-testable the same way dishSections.js's own
// helpers are.
export var MENU_CATEGORIES = [
  { key: 'chaat', label: 'Chaat' },
  { key: 'pre_dining_live', label: 'Pre-Dining Live' },
  { key: 'beverages', label: 'Beverages (Hot & Cold)' },
  { key: 'pass_around_snacks', label: 'Pass Around Snacks' },
  { key: 'main_course', label: 'Main Course' },
  { key: 'assembly_menu', label: 'Assembly Menu' },
];

// Walks parent_section_id up to the top-level ancestor (one level of
// subsections in practice — see DishSectionsEditor.jsx — but this walks all
// the way regardless), so a subsection (e.g. "Hyderabadi Cuisine" under
// "Main Course") inherits its parent's category without needing its own
// mapping row. `sectionsById` is { [id]: {id, parent_section_id} }.
// Cycle-guarded (a malformed parent chain stops rather than looping).
export function topSectionIdFor(sectionId, sectionsById) {
  var cur = sectionId;
  var seen = {};
  while (cur && sectionsById[cur] && sectionsById[cur].parent_section_id && !seen[cur]) {
    seen[cur] = true;
    cur = sectionsById[cur].parent_section_id;
  }
  return cur;
}

// { [categoryKey]: [{sectionId, label, sortOrder, dishes:[dishName,...]}, ...] }
// — each category's menu sub-grouped by the dish's own (real, possibly-sub)
// catalogue section, the same "group the function's dishes by their menu
// section" presentation Day Sheet uses (src/components/DayDishSheetPrint.jsx),
// rather than one flat alphabetical list. A dish shows up under every
// section (and, transitively, every category) any of its sections maps to
// (matching this codebase's established ANY-membership philosophy — see
// dishSections.js's sectionIdsFor — rather than picking just one). Groups
// are sorted by the section's own sort_order (ties broken by label); each
// group's own dish list stays deduped and alphabetical.
// `sectionsById` is { [id]: {id, name, sort_order, parent_section_id} }.
// `categoryMapBySection` is { [sectionId]: categoryKey }, keyed by
// TOP-level section id (subsections are resolved via topSectionIdFor before
// the category lookup, so the map itself never needs a subsection's id —
// but the GROUP a dish lands in is still its own, real section, not the
// rolled-up top one, so e.g. "Hyderabadi Cuisine" and "Oriental" stay
// distinct groups under a shared "Main Course" category).
export function computeMenuByCategory(dishNames, dishSectionsMap, sectionsById, categoryMapBySection) {
  var byCat = {};
  MENU_CATEGORIES.forEach(function (c) { byCat[c.key] = {}; }); // byCat[catKey][sectionId] = {dishName: true, ...}
  (dishNames || []).forEach(function (name) {
    var rows = (dishSectionsMap && dishSectionsMap[name]) || [];
    rows.forEach(function (r) {
      var topId = topSectionIdFor(r.section_id, sectionsById || {});
      var cat = categoryMapBySection && categoryMapBySection[topId];
      if (!cat || !byCat[cat]) return;
      var bucket = byCat[cat];
      bucket[r.section_id] = bucket[r.section_id] || {};
      bucket[r.section_id][name] = true;
    });
  });
  var out = {};
  Object.keys(byCat).forEach(function (cat) {
    var groups = Object.keys(byCat[cat]).map(function (sectionId) {
      var sec = (sectionsById && sectionsById[sectionId]) || {};
      return {
        sectionId: sectionId,
        label: sec.name || 'Other',
        sortOrder: sec.sort_order == null ? 9999 : sec.sort_order,
        dishes: Object.keys(byCat[cat][sectionId]).sort(function (a, b) { return a.localeCompare(b); }),
      };
    });
    groups.sort(function (a, b) { return a.sortOrder - b.sortOrder || a.label.localeCompare(b.label); });
    out[cat] = groups;
  });
  return out;
}

// "7:00 PM" -> 420, minutes since midnight; null for anything unparsable —
// never a guessed sort position, same "never guess a time" rule
// sectionTimingMap.js's own formatSectionTiming follows. A start–end range
// (the en dash "–" formatSectionTiming joins with) sorts by its START time.
function timeStringToMinutes(t) {
  var first = String(t || '').split('\u2013')[0];
  var m = /^\s*(\d{1,2}):(\d{2})\s*([AP]M)\s*$/i.exec(first);
  if (!m) return null;
  var h = parseInt(m[1], 10) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return h * 60 + parseInt(m[2], 10);
}

// Attaches a `time`/`hasTime` label to each of one category's groups — via
// `resolveTime(label) -> "7:00 PM"|"7:00 PM\u201312:00 AM"|''`, which the
// caller builds from sectionTimingMap.js's resolveTimingField +
// formatSectionTiming against this one function's own event_function_plans
// row — and re-sorts the groups so the printed/on-screen page reads in the
// order counters actually go live: earliest-timed group first; any group
// with no admin-mapped timing sorts after every timed one, keeping its
// existing sort_order-based position relative to the other untimed groups
// (Array#sort is stable, so a `0`-vs-`0`/Infinity-vs-Infinity comparison
// never reorders two groups that were already in the right relative order).
// `functionStartTime` (optional, e.g. event_function_plans.function_start_time
// verbatim, same "7:00 PM" shape) anchors post-midnight wraparound: wedding
// functions routinely run their windup/jaimala/phera/valet-end counters past
// midnight (e.g. "01:00 AM"), which — read as a bare clock time — is the
// SMALLEST minutes-since-midnight value of the night, sorting it first
// instead of last. Any resolved time earlier in the clock than the
// function's own start is assumed to be that same post-midnight stretch and
// bumped a day forward for sorting purposes only (`time`/the displayed label
// stay exactly as resolved). Omit `functionStartTime` when it isn't known
// yet (e.g. the Function Plan hasn't been filled in) — no anchor just means
// no wraparound correction, same as before this existed.
// Pure — the Supabase/admin-mapping machinery lives in the caller
// (useMenuSectionCategoryData.js) — so this stays independently testable
// like every other function in this file.
export function attachGroupTimings(groups, resolveTime, functionStartTime) {
  var anchor = functionStartTime ? timeStringToMinutes(functionStartTime) : null;
  var withTimes = (groups || []).map(function (g) {
    var time = resolveTime ? (resolveTime(g.label) || '') : '';
    var mins = time ? timeStringToMinutes(time) : null;
    if (mins != null && anchor != null && mins < anchor) mins += 24 * 60;
    return Object.assign({}, g, {
      time: time,
      hasTime: !!time,
      timeSortMinutes: mins,
    });
  });
  withTimes.sort(function (a, b) {
    var am = a.timeSortMinutes == null ? Infinity : a.timeSortMinutes;
    var bm = b.timeSortMinutes == null ? Infinity : b.timeSortMinutes;
    return am - bm;
  });
  return withTimes;
}
