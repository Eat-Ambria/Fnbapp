// Ambria FnB — Day Sheet "section → timing" mapping
//
// Lets a Day Sheet subsection heading (a menu-package section, or its
// catalogue-section fallback — see DayDishSheetPrint.jsx's groupDishesFor)
// show the Function Plan Timings-panel time the kitchen should have those
// dishes ready by (e.g. "Pan Asian Snacks" → the Snacks slot). Which field a
// section maps to is NOT guessable from the section's own name — confirmed
// live: "Soup Station" dishes go out during the "Live" counter's slot, not
// some section-specific "soup" time — so the mapping lives in the
// admin-editable section_timing_map table (see SectionTimingConfig.jsx), not
// in code. An unmapped section shows no time, never a guessed one.
//
// TIMING_FIELD_GROUPS mirrors FunctionPlanTab.jsx's own timing-field groups
// (start/end pairing, across both its Food Service Timings and Event Timings
// panels) — kept as a separate, narrower copy here rather than importing
// that file's version, since this lib must stay import-safe for plain Node
// test runs (FunctionPlanTab.jsx pulls in React/KitchenUI). assembly_time
// stays a plain field here regardless of Assembly being its own on/off card
// on the admin form now — this lookup only needs the field id/label/end
// pairing for Day Sheet display, not which column the form groups it under.
export var TIMING_FIELD_GROUPS = [
  { id: 'function_start_time', label: 'Function start', end: null },
  { id: 'chaat_time',          label: 'Chaat',           end: 'chaat_end_time' },
  { id: 'assembly_time',       label: 'Assembly',        end: null },
  { id: 'snacks_time',         label: 'Snacks',          end: 'snacks_end_time' },
  { id: 'main_course_time',    label: 'Main course',     end: null },
  { id: 'live_start_time',     label: 'Live',            end: 'live_end_time' },
  { id: 'jaimala_time',        label: 'Jaimala',         end: null },
  { id: 'valet_start_time',    label: 'Valet',           end: 'valet_end_time' },
  { id: 'phera_time',          label: 'Phera',           end: null },
  { id: 'windup_time',         label: 'Wind-up',         end: null },
];

// Case/whitespace-insensitive, same normalization this codebase already uses
// elsewhere for a name-keyed lookup (e.g. ManpowerRulesConfig.jsx's own norm).
export function normSectionLabel(s) {
  return String(s || '').trim().toLowerCase();
}

// rows: section_timing_map rows ({section_label, timing_field}). Returns a
// Map normalized section label -> timing_field id.
export function buildSectionTimingLookup(rows) {
  var map = new Map();
  (rows || []).forEach(function (r) {
    if (r && r.section_label) map.set(normSectionLabel(r.section_label), r.timing_field);
  });
  return map;
}

export function timingFieldGroup(fieldId) {
  var hit = TIMING_FIELD_GROUPS.filter(function (g) { return g.id === fieldId; });
  return hit[0] || null;
}

// fpRow: one event_function_plans row (or null/undefined — an event with no
// FP row yet, e.g. a brand-new booking). fieldId: a TIMING_FIELD_GROUPS id.
// Returns "07:00 PM", "07:00 PM – 12:00 AM", or '' when neither bound (or
// the field/row itself) is set — callers render nothing for ''.
export function formatSectionTiming(fpRow, fieldId) {
  var grp = timingFieldGroup(fieldId);
  if (!grp || !fpRow) return '';
  // Assembly is now its own on/off card on the admin form (assembly_enabled)
  // rather than always-shown — a Day Sheet section mapped to it should stop
  // printing a stale time once staff flip that toggle off, same as the FP
  // print view's own Assembly bullet group already gates on this flag.
  if (grp.id === 'assembly_time' && !fpRow.assembly_enabled) return '';
  var start = fpRow[grp.id] || '';
  var end = grp.end ? (fpRow[grp.end] || '') : '';
  if (start && end) return start + '–' + end;
  return start || end || '';
}

// sectionsById: {id: {id, name, parent_section_id}} (dish_catalogue_sections
// rows, keyed by id — the exact shape KitchenHub.jsx already builds for its
// own bread-dishes lookup). Returns a Map, normalized child section name ->
// parent section's own (unnormalized) name — every CHILD section's name
// resolved to its parent's, built once and reused for every Day Sheet group
// lookup. A Map, not a plain object (matching buildSectionTimingLookup's own
// return shape just above) — a plain object keyed by an admin-typed section
// name risks a "constructor"/"__proto__"-named section silently reading an
// Object.prototype member instead of undefined.
export function buildSectionParentByChildName(sectionsById) {
  var map = new Map();
  var byId = sectionsById || {};
  Object.keys(byId).forEach(function (id) {
    var s = byId[id];
    if (s && s.parent_section_id && byId[s.parent_section_id]) {
      map.set(normSectionLabel(s.name), byId[s.parent_section_id].name);
    }
  });
  return map;
}

// Resolves which timing_field a Day Sheet group's heading should show. A
// direct mapping on the group's own label wins; failing that, the group
// inherits its PARENT catalogue section's own mapping (so mapping a parent
// section once covers every one of its subsections automatically — the
// user's explicit ask, over re-mapping each subsection individually).
// Returns undefined when neither the label nor its parent (if it has one)
// has a mapping.
export function resolveTimingField(label, sectionTimingMap, parentByChildName) {
  if (!label || !sectionTimingMap) return undefined;
  var direct = sectionTimingMap.get(normSectionLabel(label));
  if (direct) return direct;
  var parentName = parentByChildName ? parentByChildName.get(normSectionLabel(label)) : undefined;
  if (!parentName) return undefined;
  return sectionTimingMap.get(normSectionLabel(parentName));
}
