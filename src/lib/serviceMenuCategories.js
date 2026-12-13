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

// { [categoryKey]: [dishName, ...] }, every entry's dish list deduped and
// alphabetical. A dish shows up under every category any of its sections
// maps to (matching this codebase's established ANY-membership philosophy
// — see dishSections.js's sectionIdsFor — rather than picking just one).
// `categoryMapBySection` is { [sectionId]: categoryKey }, keyed by
// TOP-level section id (subsections are resolved via topSectionIdFor
// before the lookup, so the map itself never needs a subsection's id).
export function computeMenuByCategory(dishNames, dishSectionsMap, sectionsById, categoryMapBySection) {
  var byCat = {};
  MENU_CATEGORIES.forEach(function (c) { byCat[c.key] = {}; });
  (dishNames || []).forEach(function (name) {
    var rows = (dishSectionsMap && dishSectionsMap[name]) || [];
    var catsForDish = {};
    rows.forEach(function (r) {
      var topId = topSectionIdFor(r.section_id, sectionsById || {});
      var cat = categoryMapBySection && categoryMapBySection[topId];
      if (cat && byCat[cat]) catsForDish[cat] = true;
    });
    Object.keys(catsForDish).forEach(function (cat) { byCat[cat][name] = true; });
  });
  var out = {};
  Object.keys(byCat).forEach(function (cat) {
    out[cat] = Object.keys(byCat[cat]).sort(function (a, b) { return a.localeCompare(b); });
  });
  return out;
}
