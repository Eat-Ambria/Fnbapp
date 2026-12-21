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
