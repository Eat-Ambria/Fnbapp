// Ambria FnB — Dish Library → Sections tab (V73, unified V96)
// Master print-menu catalogue: define sections, assign dishes, order both.
// Menu Builder loads this as the base grid for every proposal.
//
// V96: used to split into 4 dept tabs (Kitchen/Beverage/Bakery/Fruits), each
// with its own independently-numbered sort_order (so dragging within one
// tab had no effect on, and no visibility into, the others). `dept` on a
// section only ever drove THIS tab split — the field that actually routes a
// section to a Menu Builder sidebar tab is the separate `sales_dept` (the
// dropdown on each section row below) — so splitting the editor by `dept`
// bought nothing except making it impossible to control the relative order
// of, say, a welcome-drinks section against the snacks section right after
// it. Now one combined, globally-orderable list; `dept` is still written on
// insert (legacy NOT NULL column) but no longer drives anything in this UI.
//
// Features
// - Add / rename / delete sections
// - Reorder sections, and each one's own subsections, by drag
// - Expand section → dish list, each dish a real MEMBERSHIP row (a dish can
//   be in zero, one, or many sections at once — see dish_section_links
//   below), with per-section reorder, a "+ Also add to…" picker (additive —
//   never replaces a dish's other memberships), and a per-row "×" that
//   removes just THIS one membership
// - Merge dialog: every dish with a membership in the source section gets
//   one ensured in the target (no duplicate if already in both), then the
//   source section is deleted
// - Unassigned bucket pinned at bottom (any dish with ZERO memberships)
// - Realtime subscription — multi-admin edits stay in sync
//
// Schema: dish_catalogue_sections (id, dept, name, sort_order,
// sop_category_hint) + dish_section_links (dish_name, section_id,
// sort_order — the TRUE many-to-many join table, one row per membership,
// no "primary" column). dishes_master.section_id/sort_in_section are
// legacy, left in place as a migration safety net but no longer read or
// written by this screen — see src/lib/dishSections.js for the shared
// helpers every other consumer uses to derive a dish's section(s) from
// dish_section_links instead.

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { upsertDishMaster } from '../data/recipeData.js';
import { buildDishSectionsMap, sectionIdsFor, primarySectionFor } from '../lib/dishSections.js';
import { formatMergeWarnings } from '../lib/dishRenameOps.js';
import { SALES_DEPTS, ITEM_HAVING_DEPTS } from '../data/salesConfig.js';
import { KToast, KModal, Icon } from './KitchenUI.jsx';
import { K, type as KT } from '../utils/theme.js';
import { uploadMenuPhoto, slugRecipeKey } from '../utils/helpers.js';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const DEPTS = [
  { id: 'kitchen',  label: 'Kitchen',  icon: '🍲' },
  { id: 'beverage', label: 'Beverage', icon: '🥤' },
  { id: 'bakery',   label: 'Bakery',   icon: '🥧' },
  { id: 'fruits',   label: 'Fruits',   icon: '🍎' },
];

// V73: stable module-level wrapper so useSortable's state survives parent re-renders.
// Uses render-prop pattern — child function receives { ref, style, dragAttrs, dragListeners }
// and applies them to the drag handle + outer container.
function SortableItem(props) {
  const s = useSortable({ id: props.id });
  const style = {
    transform: CSS.Transform.toString(s.transform),
    transition: s.transition,
    opacity: s.isDragging ? 0.5 : 1,
    zIndex: s.isDragging ? 10 : 0,
  };
  return props.children({ ref: s.setNodeRef, style: style, dragAttrs: s.attributes, dragListeners: s.listeners });
}

// A section/dish row's "⋯" menu and "+ Add section" picker used to be plain
// position:absolute popovers inside the row — every section card clips its
// own content to its rounded corners (overflow:hidden), and the expanded
// dish list is itself a scroll container (overflow-y:auto), so a popover
// opened near the bottom of either got silently cut off instead of showing
// on top. Portalling straight to document.body (position:fixed, placed from
// the trigger button's own getBoundingClientRect() at open time) has no
// clipping ancestor at all, so it always renders exactly where it should —
// same fix already used for the date picker in StoreModule.jsx.
function FloatingMenu({ anchorRect, onClose, width, minWidth, children }) {
  // Position is captured once, at the triggering click — cheap, and good
  // enough for a transient popover. But the section/dish list it's anchored
  // to is its own scroll container, so scrolling it while the menu is open
  // would otherwise leave the menu visually "stuck" at its old screen
  // position while the button it belongs to scrolls away underneath.
  // Closing on scroll (any nested scrollable ancestor, hence capture) is
  // simpler and reads better than live-repositioning for a menu this small.
  useEffect(function(){
    function onScroll(){ onClose(); }
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return function(){
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  // eslint-disable-next-line
  }, []);
  // Keep the menu on screen. It opens below its trigger by default; once its real
  // height is measured (before paint, so no flicker), it flips above the trigger
  // when there isn't room below, and caps its height + scrolls inside itself when
  // neither side is tall enough.
  const menuRef = useRef(null);
  const [place, setPlace] = useState(null); // { top, maxHeight }
  useLayoutEffect(function(){
    if (!anchorRect || !menuRef.current) return;
    const GAP = 4, MARGIN = 8;
    const h = menuRef.current.scrollHeight + 2;
    const below = window.innerHeight - anchorRect.bottom - GAP - MARGIN;
    const above = anchorRect.top - GAP - MARGIN;
    if (h <= below) { setPlace({ top: anchorRect.bottom + GAP, maxHeight: null }); return; }
    if (h <= above) { setPlace({ top: anchorRect.top - GAP - h, maxHeight: null }); return; }
    // neither side fits: use the roomier side and scroll inside the menu
    if (below >= above) setPlace({ top: anchorRect.bottom + GAP, maxHeight: Math.max(160, below) });
    else setPlace({ top: MARGIN, maxHeight: Math.max(160, above) });
  }, [anchorRect, children]);
  if (!anchorRect) return null;
  const style = {
    position: 'fixed',
    top: place ? place.top : anchorRect.bottom + 4,
    visibility: place ? 'visible' : 'hidden',
    // Right-aligned to the trigger, but never past the LEFT edge either: on a
    // phone the dish row's "Add section" button sits at the left, so a 260px
    // menu right-aligned to it ran off screen. (No change on a laptop, where
    // the triggers sit at the right and the clamp never kicks in.)
    right: Math.max(8, Math.min(window.innerWidth - anchorRect.right, window.innerWidth - (width || minWidth || 0) - 8)),
    maxWidth: 'calc(100vw - 16px)',
    zIndex: 999,
    background: K.surface,
    border: '1px solid ' + K.line,
    borderRadius: K.rMd,
    boxShadow: K.shadowLift,
    overflow: 'hidden',
    fontFamily: K.fontBody,
  };
  if (place && place.maxHeight) { style.maxHeight = place.maxHeight; style.overflowY = 'auto'; }
  if (width) style.width = width;
  if (minWidth) style.minWidth = minWidth;
  return createPortal(
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 998 }} />
      <div ref={menuRef} onClick={function(e){ e.stopPropagation(); }} style={style}>{children}</div>
    </>,
    document.body
  );
}

function DishSectionsEditor(props) {
  const lang = props.lang || 'en';
  const T2 = function(s) { return T(s, lang); };
  // See DishLibrary.jsx's own editOverride comment — undefined (the
  // default) means "no override, use the plain role check".
  const isAdmin = props.editOverride!==undefined ? props.editOverride : (props.currentUser && (props.currentUser.role === 'admin' || props.currentUser.role === 'head_chef'));

  const [sections, setSections] = useState([]);
  const [dishAssignments, setDishAssignments] = useState({});
  const [expanded, setExpanded] = useState(new Set());
  const [loading, setLoading] = useState(true);
  // Every edit (rename, veg toggle, add section, merge...) calls loadData() to
  // pull the fresh rows back — but the render below used to gate the ENTIRE
  // list on `loading`, so each of those refetches unmounted the whole list for
  // a moment and remounted it once done. React can't preserve scroll position
  // across that (it's new DOM, not a patch), so every edit dropped you back at
  // the top. Only the very first load should hide the list; every refetch
  // after that updates the data in place while the list stays mounted.
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [addingSection, setAddingSection] = useState(false);
  // Why an add was refused, shown next to the field. Without it the only
  // feedback for a rejected click was that nothing happened.
  const [addError, setAddError] = useState('');

  // Every outcome on this screen used to be a browser alert, and the only
  // confirmation was window.confirm — both of which sit outside the app, look
  // nothing like it, and on a save gave no sign at all that anything worked.
  const [toast, setToast] = useState(null);
  const [dlg, setDlg] = useState(null);
  // The section whose photo is mid-upload, so only that one row goes busy.
  const [photoBusy, setPhotoBusy] = useState(null);
  function say(title, body) { setToast({ tone: 'ok', title: title, body: body || '' }); }
  function fail(title, err) {
    setToast({ tone: 'danger', title: title, body: String((err && err.message) || err || '') });
  }
  function ask(opts) { setDlg(opts); }
  const [newSectionName, setNewSectionName] = useState('');
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [mergeModal, setMergeModal] = useState(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  // V85 — one level of subsections (e.g. Main Course > Hyderabadi Cuisine).
  // A subsection is just another dish_catalogue_sections row with parent_section_id
  // set; dishes assign to it the same way as any section (dish_section_links).
  const [addingSubFor, setAddingSubFor] = useState(null); // parent section id, or null
  const [newSubName, setNewSubName] = useState('');
  // Quick-search within the Unassigned bucket — it routinely runs into the
  // hundreds (every dish never filed into a section), too many to scan by eye.
  const [unassignedSearch, setUnassignedSearch] = useState('');
  // V97 — section-row "⋯" kebab (replaces 5 separate icon buttons) and the
  // dish-row "+" add-to-section popover (replaces the native "+Also add
  // to…" <select>). One shared key scheme: 'sec:<id>' for a section's own
  // kebab, '<sectionId>::<dishName>' for a dish row's add picker.
  const [menuFor, setMenuFor] = useState(null);
  const [menuPos, setMenuPos] = useState(null); // trigger button's getBoundingClientRect(), for FloatingMenu
  const [addPickerFor, setAddPickerFor] = useState(null);
  const [addPickerPos, setAddPickerPos] = useState(null);
  const [addPickerSearch, setAddPickerSearch] = useState('');
  // V98 — a section's own "+ Add dish" (brings in a dish that's ALREADY in
  // some other section, or genuinely new/unassigned, without requiring you
  // to go find its row wherever it currently lives). Additive, like every
  // other dish_section_links write in this file — never touches a dish's
  // other memberships. Auto-opened right after creating a section/subsection
  // (see addSection) so a brand-new section never sits empty and easy to
  // mistake for "didn't save".
  const [dishPickerFor, setDishPickerFor] = useState(null);
  const [dishPickerSearch, setDishPickerSearch] = useState('');
  // Smart search + status filter (display-only; never touches data)
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | filled | empty
  const searchRef = useRef(null);
  // Which section's 'Menu Builder tab' dropdown is open, and where its trigger sits (for FloatingMenu)
  const [deptMenuFor, setDeptMenuFor] = useState(null);
  const [deptMenuPos, setDeptMenuPos] = useState(null);
  // Press "/" anywhere (outside a text field) to jump to the search box.
  useEffect(function(){
    function onKey(e) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      var tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (searchRef.current) { e.preventDefault(); searchRef.current.focus(); }
    }
    window.addEventListener('keydown', onKey);
    return function(){ window.removeEventListener('keydown', onKey); };
  }, []);

  // ── Data ────────────────────────────────────────────────────────
  // V96: one combined fetch across every dept, no `.eq('dept', ...)` filter.
  // sort_order used to only ever be compared within one dept's own rows
  // (each tab independently renumbered 10/20/30…), so the FIRST time this
  // runs, top-level sections from different depts can share a sort_order
  // value and sort arbitrarily against each other. Detect that (any
  // duplicate top-level sort_order) and do a one-time renumber into a clean
  // global sequence — using DEPTS' declared order as a sane starting
  // grouping — persisted immediately so it never needs to run again. This
  // must NOT re-run on every load once sort_order is genuinely global, or
  // it would silently undo any deliberate cross-dept interleaving someone
  // drags into place later (exactly the flexibility this change is for).
  async function loadData() {
    setLoading(true);
    try {
      const results = await Promise.all([
        fetchAllRows(function(){ return supabase.from('dish_catalogue_sections').select('*').order('sort_order', { ascending: true }); }),
        fetchAllRows(function(){ return supabase.from('dishes_master').select('dish_name, is_active, diet, image_url').eq('is_active', true); }),
        fetchAllRows(function(){ return supabase.from('dish_section_links').select('dish_name, section_id, sort_order').order('sort_order', { ascending: true }); })
      ]);
      var fetched = results[0] || [];
      var topFetched = fetched.filter(function(s){ return !s.parent_section_id; });
      var seenOrders = {};
      var hasCollision = topFetched.some(function(s){
        var k = s.sort_order || 0;
        if (seenOrders[k]) return true;
        seenOrders[k] = true;
        return false;
      });
      var loadedSections = fetched;
      if (hasCollision && isAdmin) {
        var deptRank = DEPTS.reduce(function(m, d, i){ m[d.id] = i; return m; }, {});
        var sortedTop = topFetched.slice().sort(function(a, b){
          var da = deptRank[a.dept], db = deptRank[b.dept];
          if (da !== db) return (da === undefined ? 999 : da) - (db === undefined ? 999 : db);
          return (a.sort_order || 0) - (b.sort_order || 0);
        });
        var renumberedById = {};
        sortedTop.forEach(function(s, i){ renumberedById[s.id] = (i + 1) * 10; });
        loadedSections = fetched.map(function(s){
          return renumberedById[s.id] !== undefined ? { ...s, sort_order: renumberedById[s.id] } : s;
        });
        // Best-effort, fire-and-forget — the UI already has the correct order
        // from the map above; this just makes it stick for next time (and
        // for anyone else's load) instead of recomputing it on every mount.
        Promise.all(sortedTop.map(function(s, i){
          return supabase.from('dish_catalogue_sections').update({ sort_order: (i + 1) * 10 }).eq('id', s.id);
        })).catch(function(e){ console.error('[Sections] one-time global renumber failed:', e); });
      } else {
        loadedSections = fetched.slice().sort(function(a, b){ return (a.sort_order || 0) - (b.sort_order || 0); });
      }
      setSections(loadedSections);
      // Each dish starts with zero memberships; every dish_section_links row
      // for it (results[2]) pushes one more onto `sections` — a dish can
      // legitimately end up in more than one section's bucket below.
      const assignments = {};
      (results[1] || []).forEach(function(d){ assignments[d.dish_name] = { sections: [], diet: d.diet || null, image_url: d.image_url || null }; });
      (results[2] || []).forEach(function(l){
        if (!assignments[l.dish_name]) return; // an inactive/deleted dish's leftover link row — ignore
        assignments[l.dish_name].sections.push({ section_id: l.section_id, sort_order: l.sort_order || 0 });
      });
      setDishAssignments(assignments);
      setLoadError(null);
    } catch (e) {
      console.error('[Sections] load failed:', e);
      setLoadError('Could not load sections: ' + (e.message || e));
    } finally {
      setLoading(false);
      setHasLoadedOnce(true);
    }
  }

  useEffect(function(){ loadData(); /* eslint-disable-next-line */ }, []);

  // Realtime — reload on any change to sections or dish assignments
  useEffect(function(){
    if (!supabase) return function(){};
    const ch = supabase.channel('sections_editor_' + Date.now())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_catalogue_sections' }, function(){ loadData(); })
      // '*', not just 'UPDATE' -- a dish added elsewhere (e.g. a custom dish
      // created from the Build Menu/Items tab) INSERTs a new dishes_master
      // row, which an UPDATE-only subscription never saw: this screen, left
      // open, needed a manual reload before a dish created while it was open
      // would ever appear. Matches the sibling dish_catalogue_sections
      // subscription just above, which already correctly used '*'.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dishes_master' }, function(){ loadData(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_section_links' }, function(){ loadData(); })
      .subscribe();
    return function(){ supabase.removeChannel(ch); };
    /* eslint-disable-next-line */
  }, []);

  // Group dishes by section — each dish contributes one row to EVERY
  // section it's a member of, so a multi-section dish legitimately shows up
  // in more than one bucket here.
  const dishesBySection = useMemo(function(){
    const map = {};
    Object.keys(dishAssignments).forEach(function(dishName){
      const a = dishAssignments[dishName];
      if (!a.sections || a.sections.length === 0) {
        (map['__unassigned__'] = map['__unassigned__'] || []).push({ name: dishName, sort: 0, diet: a.diet || null, image_url: a.image_url || null });
        return;
      }
      a.sections.forEach(function(m){
        (map[m.section_id] = map[m.section_id] || []).push({ name: dishName, sort: m.sort_order || 0, diet: a.diet || null, image_url: a.image_url || null });
      });
    });
    Object.keys(map).forEach(function(k){
      map[k].sort(function(a, b){ return (a.sort - b.sort) || a.name.localeCompare(b.name); });
    });
    return map;
  }, [dishAssignments]);

  const unassignedList = dishesBySection['__unassigned__'] || [];

  // Other sections a dish belongs to, shown as small removable pills on its
  // row — needs each section's display name, not just its id.
  const sectionNameById = useMemo(function(){
    const m = {};
    sections.forEach(function(s){ m[s.id] = s.name; });
    return m;
  }, [sections]);

  // Every active dish, for the per-section "+ Add dish" picker below — it
  // needs the whole catalogue, not just a section's own current members.
  const allDishNames = useMemo(function(){
    return Object.keys(dishAssignments).sort();
  }, [dishAssignments]);

  // V85 — top-level sections vs. their subsections (one level deep only —
  // a subsection never has its own parent_section_id set to another subsection).
  const topSections = useMemo(function(){ return sections.filter(function(s){ return !s.parent_section_id; }); }, [sections]);
  // V89 — dnd-kit's SortableContext takes `items` by reference; an inline
  // `.map()` produces a brand-new array every render even when topSections
  // itself is unchanged, which reads to dnd-kit as "the sortable set
  // changed" and can reset this list's own scroll position. Keying the memo
  // off the joined id string keeps the same array identity across renders
  // unless a section is actually added, removed, or reordered.
  const topSectionIdsKey = topSections.map(function(s){ return s.id; }).join('|');
  const topSectionIds = useMemo(function(){ return topSectionIdsKey ? topSectionIdsKey.split('|') : []; }, [topSectionIdsKey]);
  const subsByParent = useMemo(function(){
    const map = {};
    sections.forEach(function(s){
      if (s.parent_section_id) { (map[s.parent_section_id] = map[s.parent_section_id] || []).push(s); }
    });
    Object.keys(map).forEach(function(k){ map[k].sort(function(a,b){ return (a.sort_order||0) - (b.sort_order||0); }); });
    return map;
  }, [sections]);
  // Flat, indented option list for "add/move to" and merge-target pickers —
  // a subsection is addressed exactly like a section (same table, same id
  // space). excludeIds: a single id, an array of ids (a multi-section
  // dish's own current memberships, so the dropdown never re-offers one
  // it's already in), or omitted.
  function flatSectionOptions(excludeIds) {
    const excludeSet = Array.isArray(excludeIds) ? excludeIds : (excludeIds ? [excludeIds] : []);
    const out = [];
    topSections.forEach(function(s){
      if (excludeSet.indexOf(s.id) === -1) out.push({ id: s.id, label: s.name });
      (subsByParent[s.id] || []).forEach(function(sub){
        if (excludeSet.indexOf(sub.id) === -1) out.push({ id: sub.id, label: '— ' + sub.name });
      });
    });
    return out;
  }

  // ── Actions ────────────────────────────────────────────────────────
  async function addSection(arg) {
    // Every exit from here used to be a bare return, so a refused click looked
    // exactly like a working one: no row, no message, nothing in the console.
    setAddError('');
    if (!isAdmin) { setAddError('Only an admin or head chef can add sections.'); return; }
    // A section id is a string. Anything else reaching this argument means the
    // function was handed to onClick directly and is holding a click event —
    // which used to make a top-level section read the empty subsection input
    // and return without saving or complaining.
    const parentId = typeof arg === 'string' ? arg : null;
    const nameVal = parentId ? newSubName.trim() : newSectionName.trim();
    if (!nameVal) { setAddError('Type a name first.'); return; }
    setSaving(true);
    try {
      const siblings = parentId ? (subsByParent[parentId] || []) : topSections;
      const maxSort = siblings.reduce(function(m, s){ return Math.max(m, s.sort_order || 0); }, 0);
      // `dept` no longer drives anything in this UI (see V96 note at top of
      // file) — the column is legacy NOT NULL, so still populate it, but any
      // value works equally well now; 'kitchen' is simplest.
      const payload = { dept: 'kitchen', name: nameVal, sort_order: maxSort + 10 };
      if (parentId) payload.parent_section_id = parentId;
      const { data, error } = await supabase.from('dish_catalogue_sections').insert(payload).select('*').single();
      if (error) throw error;
      if (!data) { fail('Could not add the section', 'The database returned no row — this is usually a permissions rule.'); return; }
      // V73: optimistic append — realtime may not be enabled on dish_catalogue_sections
      setSections(function(prev){ return [...(prev || []), data]; });
      if (parentId) { setNewSubName(''); setAddingSubFor(null); }
      else { setNewSectionName(''); setAddingSection(false); }
      // Expand it and open its dish picker immediately — a freshly created
      // section with zero dishes is easy to mistake for one that failed to
      // save, especially sorted to the bottom of a long list (see below).
      setExpanded(function(prev){ return new Set(prev).add(data.id); });
      setDishPickerFor(data.id);
      setDishPickerSearch('');
      // A new section sorts to the very end of a list twenty-five long, so it
      // lands off-screen. Without this the save looked like it did nothing.
      say(parentId ? 'Subsection added' : 'Section added',
          '"' + nameVal + '" is at the bottom of the list — add its first dish below.');
    } catch (e) { setAddError('Could not save: ' + e.message); fail('Could not add the section', e); }
    finally { setSaving(false); }
  }

  async function renameSection(id) {
    if (!isAdmin || !renameValue.trim()) return;
    const newName = renameValue.trim();
    setSaving(true);
    try {
      const { data, error } = await supabase.from('dish_catalogue_sections')
        .update({ name: newName, updated_at: new Date().toISOString() }).eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) { fail('Could not rename', 'No row was updated — this is usually a permissions rule.'); return; }
      // V73: optimistic local update
      setSections(function(prev){ return (prev || []).map(function(s){ return s.id === id ? { ...s, name: newName } : s; }); });
      setRenamingId(null); setRenameValue('');
      say('Renamed', 'Now called "' + newName + '".');
    } catch (e) { fail('Could not rename', e); }
    finally { setSaving(false); }
  }

  // ── Section photographs ───────────────────────────────────────────────
  // What the client menu prints beside a section's dish list. Before this the
  // preview guessed a picture by matching words in the section's name against
  // filenames shipped in public/menu/, which gave nothing at all to any section
  // added later. That matching stays, but only as the fallback.
  async function uploadSectionPhoto(sec, file) {
    if (!file) return;
    if (!isAdmin) { fail('Only an admin or head chef can change photos'); return; }
    setPhotoBusy(sec.id);
    try {
      const url = await uploadMenuPhoto(supabase, 'sections', sec.id, file);
      if (!url) throw new Error('The upload returned no URL.');
      const { data, error } = await supabase.from('dish_catalogue_sections')
        .update({ image_url: url }).eq('id', sec.id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('No row was updated — this is usually a permissions rule.');
      setSections(function(prev){ return (prev || []).map(function(s){ return s.id === sec.id ? { ...s, image_url: url } : s; }); });
      say('Photo updated', '"' + sec.name + '" will use it in the menu preview and PDF.');
    } catch (e) {
      // The bucket is the one thing that cannot be created from here, so say so
      // plainly rather than surfacing "Bucket not found" on its own.
      const missing = /bucket not found|nosuchbucket/i.test(String(e && e.message));
      fail('Could not upload the photo', missing
        ? 'The menu-photos storage bucket does not exist yet — run MIGRATION_menu_photos.sql.'
        : e);
    } finally { setPhotoBusy(null); }
  }

  // The dish card's picture in Menu Builder. The printed menu has no per-dish
  // photograph, so this one deliberately does not reach the preview or the PDF.
  async function uploadDishPhoto(dishName, file) {
    if (!file) return;
    if (!isAdmin) { fail('Only an admin or head chef can change photos'); return; }
    setPhotoBusy(dishName);
    try {
      const url = await uploadMenuPhoto(supabase, 'dishes', slugRecipeKey(dishName), file);
      if (!url) throw new Error('The upload returned no URL.');
      const { data, error } = await supabase.from('dishes_master')
        .update({ image_url: url }).eq('dish_name', dishName).select('dish_name');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('No row was updated — this is usually a permissions rule.');
      setDishAssignments(function(prev){
        const next = { ...(prev || {}) };
        if (next[dishName]) next[dishName] = { ...next[dishName], image_url: url };
        return next;
      });
      upsertDishMaster(dishName, { image_url: url });
      say('Photo updated', dishName + ' now has a picture on its card in Menu Builder.');
    } catch (e) {
      const missing = /bucket not found|nosuchbucket/i.test(String(e && e.message));
      fail('Could not upload the photo', missing
        ? 'The menu-photos storage bucket does not exist yet — run MIGRATION_menu_photos.sql.'
        : e);
    } finally { setPhotoBusy(null); }
  }

  async function clearSectionPhoto(sec) {
    if (!isAdmin) { fail('Only an admin or head chef can change photos'); return; }
    setPhotoBusy(sec.id);
    try {
      const { error } = await supabase.from('dish_catalogue_sections')
        .update({ image_url: null }).eq('id', sec.id);
      if (error) throw error;
      setSections(function(prev){ return (prev || []).map(function(s){ return s.id === sec.id ? { ...s, image_url: null } : s; }); });
      say('Photo removed', '"' + sec.name + '" falls back to the default artwork.');
    } catch (e) { fail('Could not remove the photo', e); }
    finally { setPhotoBusy(null); }
  }

  // Asks first, then does the work in the confirm handler. window.confirm blocks
  // the thread and renders outside the app; the consequences of this particular
  // delete are worth showing properly, so they go in the dialog's subhead.
  function deleteSection(sec) {
    if (!isAdmin) { fail('Only an admin or head chef can delete sections'); return; }
    const dishNames = (dishesBySection[sec.id] || []).map(function(d){ return d.name; });
    const subCount = (subsByParent[sec.id] || []).length;
    // A dish with OTHER memberships keeps showing up elsewhere — only one
    // with NO other section left behind actually falls to Unassigned.
    const fallingToUnassigned = dishNames.filter(function(n){
      return (dishAssignments[n].sections || []).length <= 1;
    }).length;
    const lines = [];
    if (dishNames.length > 0) {
      lines.push('Its ' + dishNames.length + ' dish' + (dishNames.length === 1 ? '' : 'es') + ' will lose this section'
        + (fallingToUnassigned > 0 ? ' (' + fallingToUnassigned + ' with no other section will move to Unassigned).' : ' — any with another section keep it.'));
    }
    if (subCount > 0) lines.push('Its ' + subCount + ' subsection' + (subCount === 1 ? '' : 's') + ' will become top-level section' + (subCount === 1 ? '' : 's') + '.');
    ask({
      tone: 'danger', icon: 'trash',
      title: 'Delete "' + sec.name + '"?',
      subhead: lines.length ? lines.join(' ') : 'This cannot be undone.',
      confirmLabel: 'Delete',
      onConfirm: function(){ setDlg(null); reallyDeleteSection(sec); },
    });
  }

  async function reallyDeleteSection(sec) {
    setSaving(true);
    try {
      // Remove just THIS section's membership rows in DB FIRST, then delete
      // the section — a dish's OTHER memberships are never touched. No FK
      // on dish_section_links (same no-explicit-FK convention as the rest
      // of this project's schema), so a row referencing a deleted section
      // would otherwise sit there forever as a harmless-but-confusing orphan.
      const affectedNames = (dishesBySection[sec.id] || []).map(function(d){ return d.name; });
      if (affectedNames.length > 0) {
        const { error: lErr } = await supabase.from('dish_section_links').delete().eq('section_id', sec.id);
        if (lErr) throw lErr;
      }
      const { data, error } = await supabase.from('dish_catalogue_sections').delete().eq('id', sec.id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) { fail('Could not delete', 'No row was deleted — this is usually a permissions rule.'); return; }
      // Optimistic local removal + drop just this one membership per
      // affected dish (keeping any others it has) + un-nest any subsections,
      // mirroring the DB's ON DELETE SET NULL for parent_section_id.
      setSections(function(prev){
        return (prev || [])
          .filter(function(s){ return s.id !== sec.id; })
          .map(function(s){ return s.parent_section_id === sec.id ? { ...s, parent_section_id: null } : s; });
      });
      // Captured from INSIDE the updater (not re-derived from the outer
      // `dishAssignments` closure afterward) so the DISH_MASTER patch below
      // always reflects this exact write, never a stale snapshot from
      // before some other still-in-flight action's own update landed.
      var remainingByName = {};
      setDishAssignments(function(prev){
        const next = { ...(prev || {}) };
        affectedNames.forEach(function(name){
          if (!next[name]) return;
          const kept = (next[name].sections || []).filter(function(m){ return m.section_id !== sec.id; });
          next[name] = { ...next[name], sections: kept };
          remainingByName[name] = kept.map(function(m){ return m.section_id; });
        });
        return next;
      });
      // Patch the shared app-wide cache too (recipeData.js's DISH_MASTER) —
      // same reasoning as every other write in this file: Build Menu/FP
      // Print read from that cache, not this screen's own React state.
      affectedNames.forEach(function(name){
        const remaining = remainingByName[name] || [];
        upsertDishMaster(name, { section_ids: remaining, section_id: remaining[0] || null });
      });
      say('Section deleted', '"' + sec.name + '" is gone.');
    } catch (e) { fail('Could not delete', e); }
    finally { setSaving(false); }
  }

  // V73: drag-and-drop replaces click-based section reorder.
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // V73: route a section's dishes to a specific Menu Builder sidebar tab.
  // null = default to 'kit' (kitchen). Only ITEM_HAVING_DEPTS make sense (kit/bev/bak/frt).
  async function setSalesDept(sectionId, salesDept) {
    if (!isAdmin) return;
    const val = salesDept || null;
    setSaving(true);
    try {
      const { data, error } = await supabase.from('dish_catalogue_sections')
        .update({ sales_dept: val })
        .eq('id', sectionId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) { fail('Could not change the tab', 'No row was updated — this is usually a permissions rule.'); return; }
      // Optimistic local update
      setSections(function(prev){ return (prev || []).map(function(s){ return s.id === sectionId ? { ...s, sales_dept: val } : s; }); });
    } catch (e) { fail('Could not change the tab', e); }
    finally { setSaving(false); }
  }

  // Reorders one parent's subsections only (e.g. Beverages' own Refreshing
  // Station / Fresh Juice / ...) — a separate DndContext per expanded parent,
  // scoped to just that parent's subs, mirroring onSectionDragEnd below but
  // against subsByParent[parentId] instead of the top-level list.
  async function onSubDragEnd(parentId, event) {
    if (!isAdmin) return;
    const active = event.active;
    const over = event.over;
    if (!over || active.id === over.id) return;
    const subs = subsByParent[parentId] || [];
    const oldIdx = subs.findIndex(function(s){ return s.id === active.id; });
    const newIdx = subs.findIndex(function(s){ return s.id === over.id; });
    if (oldIdx < 0 || newIdx < 0) return;

    const prevSections = sections;
    const reordered = arrayMove(subs, oldIdx, newIdx);
    const renumbered = reordered.map(function(s, i){ return { ...s, sort_order: (i + 1) * 10 }; });
    const renumberedById = {};
    renumbered.forEach(function(s){ renumberedById[s.id] = s; });
    const nextSections = sections.map(function(s){ return renumberedById[s.id] || s; });

    setSections(nextSections);
    setSaving(true);
    try {
      const changed = renumbered.filter(function(s){
        const orig = prevSections.find(function(p){ return p.id === s.id; });
        return !orig || orig.sort_order !== s.sort_order;
      });
      const results = await Promise.all(changed.map(function(s){
        return supabase.from('dish_catalogue_sections').update({ sort_order: s.sort_order }).eq('id', s.id).select('id');
      }));
      const firstError = results.find(function(r){ return r.error; });
      if (firstError) throw firstError.error;
    } catch (e) {
      fail('Could not reorder', e);
      // Same reasoning as onSectionDragEnd below — a partial batch failure
      // can leave the DB only half-renumbered; pull the real state back
      // rather than guessing from the pre-drag snapshot.
      loadData();
    } finally { setSaving(false); }
  }

  // V97 — per-section dish drag-reorder, replacing the old ▲▼ buttons.
  // Scoped to ONE section's own dish_section_links rows, same as moveDish
  // above — a dish's position in any OTHER section it also belongs to is
  // never touched. Mirrors onSubDragEnd's shape exactly, just against
  // dishesBySection[sectionId] instead of subsByParent[parentId].
  async function onDishDragEnd(sectionId, event) {
    if (!isAdmin) return;
    const active = event.active;
    const over = event.over;
    if (!over || active.id === over.id) return;
    const list = dishesBySection[sectionId] || [];
    const oldIdx = list.findIndex(function(d){ return d.name === active.id; });
    const newIdx = list.findIndex(function(d){ return d.name === over.id; });
    if (oldIdx < 0 || newIdx < 0) return;

    const reordered = arrayMove(list, oldIdx, newIdx);
    const renumbered = reordered.map(function(d, i){ return { name: d.name, sort: (i + 1) * 10 }; });
    const origSortByName = {};
    list.forEach(function(d){ origSortByName[d.name] = d.sort; });
    const changed = renumbered.filter(function(r){ return origSortByName[r.name] !== r.sort; });

    // Optimistic local update.
    setDishAssignments(function(prev){
      const next = { ...(prev || {}) };
      renumbered.forEach(function(r){
        const a = next[r.name]; if (!a) return;
        next[r.name] = { ...a, sections: (a.sections || []).map(function(m){ return m.section_id === sectionId ? { ...m, sort_order: r.sort } : m; }) };
      });
      return next;
    });
    setSaving(true);
    try {
      const results = await Promise.all(changed.map(function(r){
        return supabase.from('dish_section_links').update({ sort_order: r.sort }).eq('dish_name', r.name).eq('section_id', sectionId).select('dish_name');
      }));
      const firstError = results.find(function(r){ return r.error; });
      if (firstError) throw firstError.error;
    } catch (e) {
      fail('Could not reorder', e);
      // Same reasoning as onSectionDragEnd/onSubDragEnd — pull real state
      // back rather than guessing at a partial-failure outcome.
      loadData();
    } finally { setSaving(false); }
  }

  async function onSectionDragEnd(event) {
    if (!isAdmin) return;
    const active = event.active;
    const over = event.over;
    if (!over || active.id === over.id) return;
    // V85 — the sortable list is top-level sections only (subsections aren't
    // draggable, one level deep), so reorder within topSections and splice the
    // renumbered result back into the full flat `sections` state, leaving every
    // subsection's own entry untouched.
    const oldIdx = topSections.findIndex(function(s){ return s.id === active.id; });
    const newIdx = topSections.findIndex(function(s){ return s.id === over.id; });
    if (oldIdx < 0 || newIdx < 0) return;

    const prevSections = sections;
    const reorderedTop = arrayMove(topSections, oldIdx, newIdx);
    // Renumber to keep 10-step spacing so future single-row inserts fit between neighbours.
    const renumberedTop = reorderedTop.map(function(s, i){ return { ...s, sort_order: (i + 1) * 10 }; });
    const renumberedById = {};
    renumberedTop.forEach(function(s){ renumberedById[s.id] = s; });
    const renumbered = sections.map(function(s){ return renumberedById[s.id] || s; });

    // Optimistic local update — realtime on dish_catalogue_sections may not be enabled.
    setSections(renumbered);
    setSaving(true);
    try {
      // Only write the rows whose sort_order actually changed (minimises churn).
      // Direct UPDATE per row — upsert would validate all NOT NULL columns
      // (INSERT path) even when the conflict resolves to UPDATE.
      const changed = renumberedTop.filter(function(s){
        const orig = prevSections.find(function(p){ return p.id === s.id; });
        return !orig || orig.sort_order !== s.sort_order;
      });
      // V96 — this used to be a sequential round trip per changed row, fine
      // when a drag only ever reordered within one dept's short list. The
      // unified list means dragging a section up past dozens of others (e.g.
      // a Beverage section above all of Kitchen) can change 20-40+ rows in
      // one move, so a long sequential await chain is both slow and, if a
      // single request in the middle drops (a transient network blip —
      // "TypeError: Failed to fetch" is the browser failing to even reach
      // the server, not Supabase rejecting anything), leaves the DB
      // partially renumbered while this function has already thrown and
      // bailed. Fire every changed row together instead.
      const results = await Promise.all(changed.map(function(s){
        return supabase.from('dish_catalogue_sections').update({ sort_order: s.sort_order }).eq('id', s.id).select('id');
      }));
      const firstError = results.find(function(r){ return r.error; });
      if (firstError) throw firstError.error;
      const touched = results.filter(function(r){ return r.data && r.data.length > 0; }).length;
      if (touched === 0 && changed.length > 0) {
        console.warn('[Sections] 0 rows updated — check RLS on dish_catalogue_sections');
      }
    } catch (e) {
      fail('Could not reorder', e);
      // A partial batch failure can leave SOME rows renumbered in the DB and
      // others not — reverting to the pre-drag snapshot from memory would
      // show an order that no longer matches what's actually persisted.
      // Pull the real state back from the server instead of guessing.
      loadData();
    } finally { setSaving(false); }
  }

  // Scoped to THIS section's own membership row for each dish — reordering
  // within one section no longer perturbs its position in any OTHER
  // section it also belongs to (sort_order lives per-membership now, on
  // dish_section_links, not as one dish-wide dishes_master column).
  async function moveDish(dishName, direction, currentSectionId) {
    if (!isAdmin) return;
    const list = dishesBySection[currentSectionId] || [];
    const idx = list.findIndex(function(d){ return d.name === dishName; });
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const target = list[targetIdx];
    const dishSort = target.sort;
    const targetSort = list[idx].sort;
    setSaving(true);
    try {
      const [r1, r2] = await Promise.all([
        supabase.from('dish_section_links').update({ sort_order: dishSort }).eq('dish_name', dishName).eq('section_id', currentSectionId).select('dish_name'),
        supabase.from('dish_section_links').update({ sort_order: targetSort }).eq('dish_name', target.name).eq('section_id', currentSectionId).select('dish_name')
      ]);
      if (r1.error) throw r1.error;
      if (r2.error) throw r2.error;
      if (!r1.data?.length || !r2.data?.length) { fail('Could not reorder', 'No row was updated — a permissions rule, or the dish is missing.'); return; }
      // V73: optimistic local update — don't wait for realtime
      setDishAssignments(function(prev){
        const cur = prev || {};
        function patch(name, sort){
          const a = cur[name]; if (!a) return a;
          return { ...a, sections: (a.sections || []).map(function(m){ return m.section_id === currentSectionId ? { ...m, sort_order: sort } : m; }) };
        }
        return { ...cur, [dishName]: patch(dishName, dishSort), [target.name]: patch(target.name, targetSort) };
      });
    } catch (e) { fail('Could not reorder', e); }
    finally { setSaving(false); }
  }

  // Additive — inserts a NEW membership, never touches the dish's other
  // sections. ignoreDuplicates makes a re-pick of an already-held section a
  // harmless no-op instead of a duplicate-key error.
  async function addDishToSection(dishName, newSectionId) {
    if (!isAdmin) return;
    setSaving(true);
    try {
      const targetList = dishesBySection[newSectionId] || [];
      const maxSort = targetList.reduce(function(m, d){ return Math.max(m, d.sort || 0); }, 0);
      const newSort = maxSort + 10;
      const { error } = await supabase.from('dish_section_links')
        .upsert({ dish_name: dishName, section_id: newSectionId, sort_order: newSort }, { onConflict: 'dish_name,section_id', ignoreDuplicates: true });
      if (error) throw error;
      // nextIds is captured from INSIDE the updater (not re-derived from the
      // outer `dishAssignments` closure afterward) so the DISH_MASTER patch
      // below always reflects this exact write, never a stale snapshot from
      // before some other still-in-flight action's own update landed.
      var nextIds = null;
      setDishAssignments(function(prev){
        const p = prev || {};
        const a = p[dishName] || { sections: [], diet: null, image_url: null };
        const already = (a.sections || []).some(function(m){ return m.section_id === newSectionId; });
        const sections = already ? a.sections : [...(a.sections || []), { section_id: newSectionId, sort_order: newSort }];
        nextIds = sections.map(function(m){ return m.section_id; });
        if (already) return p;
        return { ...p, [dishName]: { ...a, sections: sections } };
      });
      // See moveDish's comment above — patch the shared cache too, or Build
      // Menu/FP Print keep showing this dish under its OLD section(s) only
      // until a full reload.
      upsertDishMaster(dishName, { section_ids: nextIds, section_id: nextIds[0] || null });
    } catch (e) { fail('Could not add the dish to that section', e); }
    finally { setSaving(false); }
  }

  // Removes just THIS one membership — any other section the dish belongs
  // to is untouched. Replaces the old scalar "Unassign" (there was only
  // ever one section to clear); the per-row "×" button below is what calls
  // this now, not a dropdown option.
  async function removeDishFromSection(dishName, sectionId) {
    if (!isAdmin) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.from('dish_section_links').delete().eq('dish_name', dishName).eq('section_id', sectionId).select('dish_name');
      if (error) throw error;
      if (!data || data.length === 0) { fail('Could not remove the dish', 'No row was removed — this is usually a permissions rule.'); return; }
      // remainingIds captured from INSIDE the updater — see addDishToSection's comment above.
      var remainingIds = null;
      setDishAssignments(function(prev){
        const p = prev || {};
        const a = p[dishName]; if (!a) return p;
        const kept = (a.sections || []).filter(function(m){ return m.section_id !== sectionId; });
        remainingIds = kept.map(function(m){ return m.section_id; });
        return { ...p, [dishName]: { ...a, sections: kept } };
      });
      upsertDishMaster(dishName, { section_ids: remainingIds || [], section_id: (remainingIds && remainingIds[0]) || null });
    } catch (e) { fail('Could not remove the dish from that section', e); }
    finally { setSaving(false); }
  }

  // V74/V97: veg/non-veg/egg classification — null (unclassified) → veg →
  // non-veg → egg → back to null.
  async function cycleDishDiet(dishName, current) {
    if (!isAdmin) return;
    const next = current == null ? 'veg' : current === 'veg' ? 'nonveg' : current === 'nonveg' ? 'egg' : null;
    setSaving(true);
    try {
      const { data, error } = await supabase.from('dishes_master')
        .update({ diet: next })
        .eq('dish_name', dishName)
        .select('dish_name');
      if (error) throw error;
      if (!data || data.length === 0) { fail('Could not update', 'No row was updated — a permissions rule, or the dish is inactive.'); return; }
      setDishAssignments(function(prev){
        const p = prev || {};
        return { ...p, [dishName]: { ...(p[dishName] || {}), diet: next } };
      });
      upsertDishMaster(dishName, { diet: next });
    } catch (e) { fail('Could not update', e); }
    finally { setSaving(false); }
  }

  // V73: bulk selection + move ─────────────────────────────────────
  const [bulkSel, setBulkSel] = useState(new Set());
  function toggleBulk(dishName) {
    setBulkSel(function(prev){
      const next = new Set(prev);
      if (next.has(dishName)) next.delete(dishName); else next.add(dishName);
      return next;
    });
  }
  function clearBulk() { setBulkSel(new Set()); }

  // V90 — merge duplicate dish NAMES (e.g. "Chutney" + "Chutney (Tomato / Mint / Homemade)")
  // into one canonical dish. Reuses the parent Dish Library's merge logic (rewrites every
  // menu package + drops the merged names' Hindi/SOP/Inventory mappings) via onMergeDishes —
  // this component only owns the target-picker UI and its own bulkSel selection.
  const [dishMergeOpen, setDishMergeOpen] = useState(false);
  const [dishMergeTarget, setDishMergeTarget] = useState('');
  const [dishMergeSaving, setDishMergeSaving] = useState(false);
  function openDishMerge() {
    if (bulkSel.size === 0) return;
    const sorted = Array.from(bulkSel).sort();
    setDishMergeTarget(sorted[0]);
    setDishMergeOpen(true);
  }
  function closeDishMerge() {
    if (dishMergeSaving) return;
    setDishMergeOpen(false);
    setDishMergeTarget('');
  }
  async function confirmDishMerge() {
    if (!props.onMergeDishes) return;
    const target = (dishMergeTarget || '').trim();
    if (!target) { fail('Type a target dish name first'); return; }
    const selectedNames = Array.from(bulkSel);
    const sources = selectedNames.filter(function(n){ return n !== target; });
    if (sources.length === 0) { fail('Nothing to merge', 'The target is the same as the dish you picked.'); return; }
    const isRename = selectedNames.length === 1;
    const verb = isRename ? 'Rename "' + sources[0] + '" to "' + target + '"?' : 'Merge ' + sources.length + ' dish(es) into "' + target + '"?';
    // This one destroys mappings, so the consequences are spelled out rather
    // than crammed into a window.confirm the browser renders in its own chrome.
    ask({
      tone: 'danger', icon: 'alert',
      title: verb,
      subhead: 'This replaces the merged name in every menu package that references it, '
             + 'deletes the merged dish(es) from the library along with their Hindi, SOP and '
             + 'Inventory mappings, and leaves the target\'s own mappings untouched.',
      confirmLabel: isRename ? 'Rename' : 'Merge',
      onConfirm: function(){ setDlg(null); reallyMergeDishes(sources, target, isRename); },
    });
  }

  async function reallyMergeDishes(sources, target, isRename) {
    setDishMergeSaving(true);
    // A merge that hung here previously left "Working…" up forever with nothing
    // in the console. Log + cap each half so a stuck step is now visible and
    // recoverable instead of an indefinite spinner.
    function withTimeout(p, label, ms) {
      const t = ms || 15000;
      console.log('[dish-merge] ' + label + ' — starting');
      const t0 = Date.now();
      let timer;
      const timeoutP = new Promise(function(_, reject){ timer = setTimeout(function(){ reject(new Error('Timed out after ' + t + 'ms: ' + label)); }, t); });
      return Promise.race([p, timeoutP]).then(
        function(v){ clearTimeout(timer); console.log('[dish-merge] ' + label + ' — done in ' + (Date.now() - t0) + 'ms'); return v; },
        function(e){ clearTimeout(timer); console.error('[dish-merge] ' + label + ' — FAILED after ' + (Date.now() - t0) + 'ms:', e); throw e; }
      );
    }
    try {
      // 120s, not the default 15s — the merge now also scans events/proposals
      // for section tags and outsourced flags, and moves kitchen_tracking rows
      // one at a time, so it legitimately takes longer than before. The OLD
      // default here would report "Timed out" while the real merge (which
      // this timeout can't actually cancel) kept running in the background,
      // inviting a second, concurrent merge attempt from a second click.
      const result = await withTimeout(props.onMergeDishes(sources, target), 'merge core (' + sources.length + ' source(s) -> "' + target + '")', 120000);
      setDishMergeOpen(false);
      setDishMergeTarget('');
      clearBulk();
      await withTimeout(loadData(), 'reload sections after merge');
      var warnNote = (result && result.bookingsWarnings && result.bookingsWarnings.length > 0)
        ? ' Needs manual review: ' + formatMergeWarnings(result.bookingsWarnings)
        : '';
      say(isRename ? 'Renamed' : 'Merged',
          (isRename ? 'Now called "' + target + '". ' : sources.length + ' dish(es) merged into "' + target + '". ')
          + (result && result.affected != null ? result.affected + ' package(s) updated.' : '') + warnNote);
    } catch (e) {
      fail('Could not merge', e);
    } finally {
      setDishMergeSaving(false);
    }
  }

  // targetSectionId: a real section id ("+ Add to"), or '__unassign__'
  // ("remove from every section"). bulkSel is keyed by bare dish name
  // (shared with the dish-rename/merge feature below, which needs plain
  // dish identity, not a per-section pairing — see toggleBulk above), so a
  // bulk action here is necessarily dish-wide: "Add to" is additive (never
  // touches a dish's existing sections, same as the per-row "+ Also add
  // to…" action, just batched); "remove from every section" clears ALL of
  // a selected dish's memberships, matching this toolbar's original
  // "— Unassign" wording as literally as a now-possibly-multi-section dish
  // allows (the per-row "×" button is what removes just ONE membership).
  async function bulkMoveTo(targetSectionId) {
    if (!isAdmin || bulkSel.size === 0) return;
    const isUnassign = targetSectionId === '__unassign__';
    const names = Array.from(bulkSel);
    setSaving(true);
    try {
      if (isUnassign) {
        const results = await Promise.all(names.map(function(name){
          return supabase.from('dish_section_links').delete().eq('dish_name', name).select('dish_name').then(function(res){ return { name: name, res: res }; });
        }));
        results.forEach(function(r){ if (r.res.error) throw r.res.error; });
        setDishAssignments(function(prev){
          const next = { ...(prev || {}) };
          names.forEach(function(name){ if (next[name]) next[name] = { ...next[name], sections: [] }; });
          return next;
        });
        names.forEach(function(name){ upsertDishMaster(name, { section_ids: [], section_id: null }); });
        clearBulk();
        say('Removed ' + names.length + ' dish' + (names.length === 1 ? '' : 'es') + ' from every section');
        return;
      }
      const targetList = dishesBySection[targetSectionId] || [];
      const baseSort = targetList.reduce(function(m, d){ return Math.max(m, d.sort || 0); }, 0);
      // Fire all row writes in parallel instead of one round trip per dish —
      // sequential awaits here made a 10-dish bulk add take 10x one
      // request's latency. ignoreDuplicates makes a dish already in the
      // target section a harmless no-op instead of a duplicate-key error.
      const results = await Promise.all(names.map(function(name, i){
        return supabase.from('dish_section_links')
          .upsert({ dish_name: name, section_id: targetSectionId, sort_order: baseSort + (i + 1) * 10 }, { onConflict: 'dish_name,section_id', ignoreDuplicates: true })
          .then(function(res){ return { name: name, res: res }; });
      }));
      results.forEach(function(r){ if (r.res.error) throw r.res.error; });
      // nextIdsByName captured from INSIDE the updater — see
      // addDishToSection's comment for why (avoids a stale-closure race
      // against any other still-in-flight action on the same dish).
      var nextIdsByName = {};
      setDishAssignments(function(prev){
        const next = { ...(prev || {}) };
        names.forEach(function(name, i){
          const a = next[name] || { sections: [], diet: null, image_url: null };
          const already = (a.sections || []).some(function(m){ return m.section_id === targetSectionId; });
          const sections = already ? a.sections : [...(a.sections || []), { section_id: targetSectionId, sort_order: baseSort + (i + 1) * 10 }];
          nextIdsByName[name] = sections.map(function(m){ return m.section_id; });
          next[name] = { ...a, sections: sections };
        });
        return next;
      });
      names.forEach(function(name){
        const nextIds = nextIdsByName[name] || [];
        upsertDishMaster(name, { section_ids: nextIds, section_id: nextIds[0] || null });
      });
      clearBulk();
      say('Added ' + names.length + ' dish' + (names.length === 1 ? '' : 'es') + ' to that section');
    } catch (e) { fail('Could not update those dishes', e); }
    finally { setSaving(false); }
  }

  async function doMerge() {
    if (!isAdmin || !mergeModal || !mergeTargetId) return;
    const targetList = dishesBySection[mergeTargetId] || [];
    const baseSort = targetList.reduce(function(m, d){ return Math.max(m, d.sort || 0); }, 0);
    const sourceDishes = dishesBySection[mergeModal.sourceId] || [];
    setSaving(true);
    try {
      // Ensure every source dish has a target membership FIRST (upsert +
      // ignoreDuplicates — a harmless no-op for a dish already in both
      // source AND target), THEN bulk-delete every membership in the
      // source section — in that order, so a dish is never briefly in
      // neither. Same parallel-writes fix as bulkMoveTo above.
      const results = await Promise.all(sourceDishes.map(function(d, i){
        return supabase.from('dish_section_links')
          .upsert({ dish_name: d.name, section_id: mergeTargetId, sort_order: baseSort + (i + 1) * 10 }, { onConflict: 'dish_name,section_id', ignoreDuplicates: true })
          .then(function(res){ return { name: d.name, res: res }; });
      }));
      results.forEach(function(r){ if (r.res.error) throw r.res.error; });
      const { error: delLinksErr } = await supabase.from('dish_section_links').delete().eq('section_id', mergeModal.sourceId);
      if (delLinksErr) throw delLinksErr;
      const { error: delErr } = await supabase.from('dish_catalogue_sections').delete().eq('id', mergeModal.sourceId);
      if (delErr) throw delErr;
      // V73: optimistic local update. nextIdsByName captured from INSIDE
      // the updater — see addDishToSection's comment for why.
      var nextIdsByName = {};
      setDishAssignments(function(prev){
        const next = { ...(prev || {}) };
        sourceDishes.forEach(function(d, i){
          const a = next[d.name]; if (!a) return;
          const withoutSource = (a.sections || []).filter(function(m){ return m.section_id !== mergeModal.sourceId; });
          const alreadyInTarget = withoutSource.some(function(m){ return m.section_id === mergeTargetId; });
          const sections = alreadyInTarget ? withoutSource : [...withoutSource, { section_id: mergeTargetId, sort_order: baseSort + (i + 1) * 10 }];
          nextIdsByName[d.name] = sections.map(function(m){ return m.section_id; });
          next[d.name] = { ...a, sections: sections };
        });
        return next;
      });
      sourceDishes.forEach(function(d){
        const nextIds = nextIdsByName[d.name] || [];
        upsertDishMaster(d.name, { section_ids: nextIds, section_id: nextIds[0] || null });
      });
      setSections(function(prev){ return (prev || []).filter(function(s){ return s.id !== mergeModal.sourceId; }); });
      setMergeModal(null); setMergeTargetId('');
    } catch (e) { fail('Could not merge', e); }
    finally { setSaving(false); }
  }

  function toggleExpand(id) {
    setExpanded(function(p){ const s = new Set(p); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  }

  // ── Smart search (additive, display-only) ─────────────────────────
  // Words can be typed in any order and match across section names, subsection
  // names, the SOP hint and dish names. Drag-reorder is switched off while a
  // search or a status filter is active, because the list on screen is then a
  // subset of the real order.
  const searching = searchQ.trim().length > 0;
  const searchTokens = searching ? searchQ.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  function matchText(t) {
    if (!searching) return true;
    const l = String(t || '').toLowerCase();
    return searchTokens.every(function(x){ return l.indexOf(x) !== -1; });
  }
  function hl(text) {
    const str = String(text == null ? '' : text);
    if (!searching) return str;
    const esc = searchTokens.map(function(x){ return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|');
    if (!esc) return str;
    const parts = str.split(new RegExp('(' + esc + ')', 'ig'));
    return parts.map(function(part, i){
      return i % 2 === 1
        ? <mark key={i} style={{ background: '#FBE9A8', color: 'inherit', borderRadius: 4, padding: '0 2px' }}>{part}</mark>
        : <React.Fragment key={i}>{part}</React.Fragment>;
    });
  }
  function secView(sec, isSub) {
    const dishes = dishesBySection[sec.id] || [];
    const subsAll = isSub ? [] : (subsByParent[sec.id] || []);
    if (!searching) return { show: true, dishes: dishes, subs: subsAll, forceOpen: false, matchedCount: dishes.length };
    const nameMatch = matchText(sec.name) || matchText(sec.sop_category_hint || '');
    const matchedDishes = dishes.filter(function(d){ return matchText(d.name); });
    const subViews = subsAll.filter(function(s){ return secView(s, true).show; });
    const show = nameMatch || matchedDishes.length > 0 || subViews.length > 0;
    return {
      show: show,
      dishes: nameMatch ? dishes : matchedDishes,
      subs: nameMatch ? subsAll : subViews,
      forceOpen: matchedDishes.length > 0 || subViews.length > 0,
      matchedCount: matchedDishes.length,
    };
  }
  function sectionDishTotal(sec) {
    return (dishesBySection[sec.id] || []).length + (subsByParent[sec.id] || []).reduce(function(n, s){ return n + (dishesBySection[s.id] || []).length; }, 0);
  }
  const filledCount = topSections.filter(function(s){ return sectionDishTotal(s) > 0; }).length;
  const emptyCount = topSections.length - filledCount;
  const visibleTop = topSections.filter(function(s){
    if (!secView(s, false).show) return false;
    if (statusFilter === 'filled') return sectionDishTotal(s) > 0;
    if (statusFilter === 'empty') return sectionDishTotal(s) === 0;
    return true;
  });
  const dragOff = searching || statusFilter !== 'all';
  const dishMatchTotal = searching ? allDishNames.filter(matchText).length : 0;
  const unassignedShown = searching ? unassignedList.filter(function(d){ return matchText(d.name); }) : unassignedList;

  // ── Look & feel (K design tokens, same as the rest of the app) ─────
  const iconBtn = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 34, height: 34, borderRadius: K.rSm, background: 'transparent', border: 0, color: K.textMuted, cursor: 'pointer', padding: 0, flexShrink: 0 };
  const menuItemBase = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', textAlign: 'left', background: 'transparent', border: 0, borderTop: '1px solid ' + K.lineSoft, cursor: 'pointer', padding: '12px 16px', fontFamily: K.fontBody, fontSize: 13.5, fontWeight: 500, color: K.textBody };
  const ghostPill = { display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', background: K.surface, border: '1px solid ' + K.lineStrong, borderRadius: K.rPill, cursor: 'pointer', padding: '7px 14px', fontFamily: K.fontBody, fontSize: 13, fontWeight: 600, color: K.textBody, lineHeight: 1 };
  const brandBtn = function(disabled) {
    return { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '11px 20px', borderRadius: K.rPill, background: K.brand, border: '1px solid transparent', color: '#fff', fontFamily: K.fontBody, fontSize: 13.5, fontWeight: 700, lineHeight: 1, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, boxShadow: disabled ? 'none' : '0 4px 12px rgba(28,61,43,.22)' };
  };
  const textInput = { padding: '11px 14px', border: '1px solid ' + K.lineStrong, borderRadius: K.rMd, fontFamily: K.fontBody, fontSize: 14, color: K.text, background: K.surface, boxSizing: 'border-box' };

  // ── Render ────────────────────────────────────────────────────────
  function dishRow(dish, sectionId, idx, total, drag) {
    const isUnassigned = sectionId === '__unassigned__';
    const isPicked = bulkSel.has(dish.name);
    // Every OTHER section this dish is already in, besides the one this
    // row is rendered under — used to both hide already-held sections from
    // the "+" add picker and to show them as removable pills, and to show
    // the "×" remove button only when it's safe (removing a dish's ONLY
    // remaining section still works, it just falls to Unassigned).
    const allMemberships = (dishAssignments[dish.name] && dishAssignments[dish.name].sections) || [];
    const currentIds = allMemberships.map(function(m){ return m.section_id; });
    const otherIds = currentIds.filter(function(id){ return id !== sectionId; });
    const rowKey = sectionId + '::' + dish.name;
    const diet = dish.diet || null;
    // Only ever null/'veg'/'nonveg'/'egg' from this screen's own cycle below
    // — but dishes_master.diet's check constraint also allows 'jain' (set
    // only from the separate Sales Catalogue screen, never from here), so
    // an unrecognized value must still get a real color/label/next-state
    // rather than silently rendering as an invisible dot and, on click,
    // discarding it by jumping straight to 'veg'.
    const dietColor = diet === 'veg' ? C.green : diet === 'nonveg' ? C.red : diet === 'egg' ? C.egg : (diet ? C.muted : null);
    const dietLabel = diet === 'veg' ? 'Veg' : diet === 'nonveg' ? 'Non-veg' : diet === 'egg' ? 'Egg' : (diet || 'Unclassified');
    // Matches cycleDishDiet's own real next-state logic below exactly (which
    // clears ANY value outside veg/nonveg to null) — so the title text never
    // promises something other than what the click actually does.
    const dietNext = diet === 'veg' ? 'non-veg' : diet === 'nonveg' ? 'egg' : diet ? 'clear' : 'veg';
    const dishMenuKey = 'dish:' + rowKey;
    return (
      <div ref={drag ? drag.ref : undefined} className={'se-row' + (isPicked ? ' is-picked' : '')}
        style={{ ...(drag ? drag.style : null), display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px 12px ' + (isUnassigned ? '44px' : '16px'), borderTop: idx > 0 ? '1px solid ' + K.lineSoft : 0, fontSize: 14, ...(isPicked ? { background: K.brandSoft } : null) }}>
        {isAdmin && (
          <input type="checkbox" checked={isPicked}
            onChange={function(){ toggleBulk(dish.name); }}
            title="Select for bulk action" className="se-r-chk"
            style={{ margin: 0, cursor: 'pointer', flexShrink: 0, width: 16, height: 16, accentColor: K.brand }} />
        )}
        {isAdmin && !isUnassigned && drag && (
          <span {...drag.dragAttrs} {...drag.dragListeners}
            title="Drag to reorder" className="se-r-grip"
            style={{ cursor: 'grab', userSelect: 'none', display: 'inline-flex', color: K.textFaint, touchAction: 'none', flexShrink: 0 }}><Icon name="grip" size={16} strokeWidth={2} /></span>
        )}
        {isAdmin ? (
          <button onClick={function(){ cycleDishDiet(dish.name, diet); }} disabled={saving}
            title={dietLabel + ' — click to mark ' + dietNext} className="se-r-diet"
            style={{ width: 14, height: 14, borderRadius: '50%', flexShrink: 0, padding: 0, cursor: saving ? 'wait' : 'pointer',
              background: dietColor || 'transparent',
              border: diet == null ? '1.5px solid ' + K.lineStrong : 'none',
              boxShadow: dietColor ? '0 0 0 3px #FFFFFF, 0 0 0 4px ' + dietColor + '55' : 'none' }} />
        ) : (
          diet != null && (
            <span title={dietLabel} className="se-r-diet"
              style={{ width: 14, height: 14, borderRadius: '50%', flexShrink: 0, background: dietColor }} />
          )
        )}
        <span title={dish.name} className="se-r-name" style={{ flex: 1, minWidth: 60, color: K.text, fontSize: 14.5, fontWeight: 600, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{hl(dish.name)}</span>
        {otherIds.length > 0 && (
          <div className="se-r-others" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', maxWidth: 320, justifyContent: 'flex-end' }}>
            {otherIds.map(function(id){
              return (
                <span key={id} title={'Also in "' + (sectionNameById[id] || '') + '"'}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, padding: '4px 6px 4px 11px', borderRadius: K.rPill, background: K.brandBg, color: K.brandText, border: '1px solid ' + K.brandBorder, whiteSpace: 'nowrap' }}>
                  {sectionNameById[id] || '…'}
                  {isAdmin && (
                    <button onClick={function(){ removeDishFromSection(dish.name, id); }} disabled={saving}
                      title={'Remove from "' + (sectionNameById[id] || '') + '"'}
                      style={{ background: 'rgba(28,61,43,.10)', border: 0, cursor: saving ? 'wait' : 'pointer', width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, color: K.brandText }}><Icon name="close" size={11} strokeWidth={2.6} /></button>
                  )}
                </span>
              );
            })}
          </div>
        )}
        {isAdmin && (
          <div className="se-r-add" style={{ position: 'relative', flexShrink: 0 }}>
            <button onClick={function(e){ setAddPickerFor(addPickerFor === rowKey ? null : rowKey); setAddPickerSearch(''); setAddPickerPos(e.currentTarget.getBoundingClientRect()); }}
              title={isUnassigned ? 'Assign to a section' : 'Also add to another section'} className="se-btn"
              style={ghostPill}><Icon name="plus" size={13} strokeWidth={2.4} /> Add section</button>
            {addPickerFor === rowKey && (function(){
              const opts = flatSectionOptions(currentIds).filter(function(o){
                const q = addPickerSearch.trim().toLowerCase();
                return !q || o.label.toLowerCase().indexOf(q) !== -1;
              });
              return (
                <FloatingMenu anchorRect={addPickerPos} onClose={function(){ setAddPickerFor(null); }} width={260}>
                    <input autoFocus value={addPickerSearch} onChange={function(e){ setAddPickerSearch(e.target.value); }}
                      placeholder="Search sections…" className="se-search"
                      style={{ width: '100%', boxSizing: 'border-box', padding: '12px 16px', border: 0, borderBottom: '1px solid ' + K.line, fontFamily: K.fontBody, fontSize: 14, outline: 'none', borderRadius: 0, background: K.surface }} />
                    <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                      {opts.map(function(o){
                        return (
                          <button key={o.id} className="se-menu-item" onClick={function(){ addDishToSection(dish.name, o.id); setAddPickerFor(null); }}
                            style={menuItemBase}>
                            {o.label}
                          </button>
                        );
                      })}
                      {opts.length === 0 && (
                        <div style={{ padding: '14px 16px', fontSize: 13, color: K.textMuted, fontStyle: 'italic' }}>
                          {addPickerSearch.trim() ? 'No match' : 'Already in every section'}
                        </div>
                      )}
                    </div>
                </FloatingMenu>
              );
            })()}
          </div>
        )}
        {isAdmin && (function(){
          return (
            <div className="se-r-more" style={{ position: 'relative', flexShrink: 0 }}>
              <button onClick={function(e){ setMenuFor(menuFor === dishMenuKey ? null : dishMenuKey); setMenuPos(e.currentTarget.getBoundingClientRect()); }} title="More actions" className="se-btn"
                style={iconBtn}><Icon name="more" size={18} strokeWidth={2} /></button>
              {menuFor === dishMenuKey && (
                <FloatingMenu anchorRect={menuPos} onClose={function(){ setMenuFor(null); }} minWidth={230}>
                    {/* Same control as a section's, against dishes_master.image_url.
                        Does NOT appear in the printed menu — that has no per-dish
                        photograph — it's the picture on the dish card in Menu Builder. */}
                    <label className="se-menu-item" style={{ ...menuItemBase, borderTop: 0, cursor: photoBusy === dish.name ? 'wait' : 'pointer' }}>
                      <input type="file" accept="image/*" style={{ display: 'none' }} disabled={photoBusy === dish.name}
                        onChange={function(e){ uploadDishPhoto(dish.name, e.target.files && e.target.files[0]); e.target.value = ''; setMenuFor(null); }} />
                      <Icon name="camera" size={16} strokeWidth={1.9} /> {dish.image_url ? 'Replace dish photo' : 'Add dish photo'}
                    </label>
                    {!isUnassigned && (
                      <button className="se-menu-item se-menu-danger" onClick={function(){ setMenuFor(null); removeDishFromSection(dish.name, sectionId); }}
                        title={otherIds.length > 0 ? 'It stays in its other sections' : 'Falls to Unassigned'}
                        style={{ ...menuItemBase, color: K.danger }}><Icon name="trash" size={16} strokeWidth={1.9} /> Remove from this section</button>
                    )}
                </FloatingMenu>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  function sectionRow(sec, drag, isSub) {
    const view = secView(sec, isSub);
    if (!view.show) return null;
    const dishesAll = dishesBySection[sec.id] || [];
    const dishes = view.dishes;
    const isExpanded = expanded.has(sec.id) || view.forceOpen;
    const isRenaming = renamingId === sec.id;
    const otherCount = sections.length - 1;
    const printPos = Math.floor((sec.sort_order || 0) / 10);
    const subs = view.subs;
    const addingSub = addingSubFor === sec.id;
    const filteredDishes = searching && dishes.length !== dishesAll.length;
    // V73: drag ref/style applied to outer container; listeners applied to grip handle only.
    return (
      <div ref={drag ? drag.ref : undefined} className={'se-card' + (isSub ? ' is-sub' : '') + (isExpanded ? ' is-open' : '')}
        style={{ ...(drag ? drag.style : null), backgroundColor: K.surface, border: '1px solid ' + K.line, borderRadius: K.rLg, overflow: 'hidden', marginBottom: isSub ? 10 : 14, marginLeft: isSub ? 36 : 0, boxShadow: isSub ? 'none' : '0 1px 3px rgba(17,28,51,.10)' }}>
        <div className="se-head" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', rowGap: 8, gap: 12, padding: isSub ? '13px 4px 13px 18px' : '16px 20px', minHeight: isSub ? 64 : 70, boxSizing: 'border-box' }}>
          {isAdmin && drag && (
            <span {...drag.dragAttrs} {...drag.dragListeners}
              title="Drag to reorder" className="se-h-grip"
              style={{ cursor: 'grab', userSelect: 'none', display: 'inline-flex', color: K.textFaint, touchAction: 'none' }}>
              <Icon name="grip" size={18} strokeWidth={2} />
            </span>
          )}
          <span className="se-h-chev" style={{ cursor: 'pointer', color: K.textMuted, display: 'inline-flex', padding: 2 }} onClick={function(){ toggleExpand(sec.id); }}>
            <Icon name={isExpanded ? 'chevronD' : 'chevronR'} size={17} strokeWidth={2.2} />
          </span>
          <span className="se-h-num" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 30, height: 30, padding: '0 8px', borderRadius: K.rPill, background: K.brandBg, color: K.brand, fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box' }}>
            {printPos}
          </span>
          {isRenaming ? (
            <>
              <input value={renameValue} onChange={function(e){ setRenameValue(e.target.value); }} autoFocus className="se-search"
                onKeyDown={function(e){ if (e.key === 'Enter') renameSection(sec.id); if (e.key === 'Escape') { setRenamingId(null); setRenameValue(''); } }}
                style={{ ...textInput, flex: 1, padding: '8px 12px' }} />
              <button onClick={function(){ renameSection(sec.id); }} disabled={saving} className="se-btn" style={{ ...brandBtn(saving), padding: '9px 18px' }}>Save</button>
              <button onClick={function(){ setRenamingId(null); setRenameValue(''); }} className="se-btn" style={{ ...ghostPill, padding: '9px 16px' }}>Cancel</button>
            </>
          ) : (
            <>
              <span className="se-h-name" style={{ fontSize: isSub ? 15 : 16.5, fontWeight: isSub ? 600 : 700, color: K.text, flex: 1, minWidth: 140, cursor: 'pointer', lineHeight: 1.3 }} onClick={function(){ toggleExpand(sec.id); }}>{hl(sec.name)}</span>
              <div className="se-slot-sop" style={{ width: 230, flexShrink: 0, minWidth: 0, display: 'flex', justifyContent: 'flex-end' }}>
                {sec.sop_category_hint && <span title={'SOP · ' + sec.sop_category_hint} style={{ fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: K.rPill, background: K.okBg, color: K.ok, border: '1px solid ' + K.okBorder, maxWidth: '100%', boxSizing: 'border-box', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>SOP · {sec.sop_category_hint}</span>}
              </div>
              {isAdmin && (
                (function(){
                  const deptOptions = [{ id: '', label: '→ Kitchen tab (default)' }].concat(
                    SALES_DEPTS.filter(function(d){ return ITEM_HAVING_DEPTS.indexOf(d.id) >= 0; }).map(function(d){ return { id: d.id, label: '→ ' + d.name + ' tab' }; })
                  );
                  const cur = deptOptions.filter(function(o){ return o.id === (sec.sales_dept || ''); })[0] || deptOptions[0];
                  const deptKey = 'dept:' + sec.id;
                  const open = deptMenuFor === deptKey;
                  return (
                    <div className="se-h-dept" style={{ position: 'relative', flexShrink: 0 }}>
                      <button onClick={function(e){ setDeptMenuFor(open ? null : deptKey); setDeptMenuPos(e.currentTarget.getBoundingClientRect()); }}
                        title="Which Menu Builder sidebar tab shows this section" className="se-select"
                        style={{ width: 210, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontFamily: K.fontBody, fontSize: 12.5, height: 34, padding: '0 12px 0 14px', boxSizing: 'border-box',
                          border: '1px solid ' + (open ? K.brand : (sec.sales_dept ? K.warnBorder : K.lineStrong)), borderRadius: K.rPill,
                          background: sec.sales_dept ? K.warnBg : K.surface, color: sec.sales_dept ? K.warn : K.textMuted, cursor: 'pointer', fontWeight: sec.sales_dept ? 700 : 500,
                          boxShadow: open ? '0 0 0 4px rgba(28,61,43,.14)' : 'none' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cur.label}</span>
                        <Icon name="chevronD" size={15} strokeWidth={2.2} />
                      </button>
                      {open && (
                        <FloatingMenu anchorRect={deptMenuPos} onClose={function(){ setDeptMenuFor(null); }} width={250}>
                          <div style={{ padding: '12px 16px 10px', ...KT.label, color: K.textMuted, borderBottom: '1px solid ' + K.lineSoft }}>Show in Menu Builder tab</div>
                          {deptOptions.map(function(o){
                            const on = o.id === (sec.sales_dept || '');
                            return (
                              <button key={o.id || 'default'} className="se-menu-item"
                                onClick={function(){ setDeptMenuFor(null); if (!on) setSalesDept(sec.id, o.id); }}
                                style={{ ...menuItemBase, justifyContent: 'space-between', borderTop: 0, borderBottom: '1px solid ' + K.lineSoft, ...(on ? { background: K.brandBg, color: K.brand, fontWeight: 700 } : null) }}>
                                <span>{o.label}</span>
                                {on && <Icon name="check" size={16} strokeWidth={2.4} />}
                              </button>
                            );
                          })}
                        </FloatingMenu>
                      )}
                    </div>
                  );
                })()
              )}
              <div className="se-h-count" style={{ width: 108, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, padding: '6px 12px', borderRadius: K.rPill, background: dishesAll.length === 0 ? K.idleBg : K.surfaceAlt, color: dishesAll.length === 0 ? K.textFaint : K.textBody, border: '1px solid ' + (dishesAll.length === 0 ? K.idleBorder : K.line), whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {filteredDishes ? dishes.length + ' of ' + dishesAll.length : dishesAll.length} dish{dishesAll.length === 1 ? '' : 'es'}
              </span>
              </div>
              <div className="se-h-subs" style={{ width: 140, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
                {!isSub && (subsByParent[sec.id] || []).length > 0 && (
                  <span title="Dishes can also live inside this section's subsections" style={{ fontSize: 12.5, fontWeight: 700, padding: '6px 12px', borderRadius: K.rPill, background: K.brandBg, color: K.brandText, border: '1px solid ' + K.brandBorder, whiteSpace: 'nowrap' }}>
                    {(subsByParent[sec.id] || []).length} subsection{(subsByParent[sec.id] || []).length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              {isAdmin && (function(){
                const menuKey = 'sec:' + sec.id;
                return (
                  <div className="se-h-more" style={{ position: 'relative', flexShrink: 0 }}>
                    <button onClick={function(e){ setMenuFor(menuFor === menuKey ? null : menuKey); setMenuPos(e.currentTarget.getBoundingClientRect()); }} title="More actions" className="se-btn"
                      style={iconBtn}><Icon name="more" size={19} strokeWidth={2} /></button>
                    {menuFor === menuKey && (
                      <FloatingMenu anchorRect={menuPos} onClose={function(){ setMenuFor(null); }} minWidth={250}>
                          <label className="se-menu-item" style={{ ...menuItemBase, borderTop: 0, cursor: photoBusy === sec.id ? 'wait' : 'pointer' }}>
                            <input type="file" accept="image/*" style={{ display: 'none' }} disabled={photoBusy === sec.id}
                              onChange={function(e){ uploadSectionPhoto(sec, e.target.files && e.target.files[0]); e.target.value = ''; setMenuFor(null); }} />
                            <Icon name="camera" size={16} strokeWidth={1.9} /> {sec.image_url ? 'Replace section photo' : 'Add section photo'}
                          </label>
                          {sec.image_url && (
                            <button className="se-menu-item se-menu-danger" onClick={function(){ clearSectionPhoto(sec); setMenuFor(null); }} style={{ ...menuItemBase, color: K.danger }}><Icon name="trash" size={16} strokeWidth={1.9} /> Remove section photo</button>
                          )}
                          <button className="se-menu-item" onClick={function(){ setExpanded(function(prev){ return new Set(prev).add(sec.id); }); setDishPickerFor(sec.id); setDishPickerSearch(''); setMenuFor(null); }}
                            style={menuItemBase}><Icon name="plus" size={16} strokeWidth={2.2} /> Add dish</button>
                          {!isSub && (
                            <button className="se-menu-item" onClick={function(){ setAddingSubFor(sec.id); setNewSubName(''); setMenuFor(null); }} style={menuItemBase}><Icon name="layers" size={16} strokeWidth={1.9} /> Add subsection</button>
                          )}
                          <button className="se-menu-item" onClick={function(){ setRenamingId(sec.id); setRenameValue(sec.name); setMenuFor(null); }} style={menuItemBase}><Icon name="pencil" size={16} strokeWidth={1.9} /> Rename</button>
                          <button className="se-menu-item" onClick={function(){ if (otherCount > 0) { setMergeModal({ sourceId: sec.id, sourceName: sec.name, dishCount: dishesAll.length }); setMergeTargetId(''); } setMenuFor(null); }}
                            disabled={otherCount === 0}
                            style={{ ...menuItemBase, cursor: otherCount === 0 ? 'not-allowed' : 'pointer', opacity: otherCount === 0 ? 0.4 : 1 }}><Icon name="shuffle" size={16} strokeWidth={1.9} /> Merge into another section</button>
                          <button className="se-menu-item se-menu-danger" onClick={function(){ setMenuFor(null); deleteSection(sec); }} style={{ ...menuItemBase, color: K.danger }}><Icon name="trash" size={16} strokeWidth={1.9} /> Delete section</button>
                      </FloatingMenu>
                    )}
                  </div>
                );
              })()}
            </>
          )}
        </div>
        {isExpanded && dishes.length > 0 && (
          <div className="se-scroll" style={{ borderTop: '1px solid ' + K.lineSoft, background: K.surfaceAlt, maxHeight: 440, overflowY: 'auto' }}>
            {dragOff ? (
              dishes.map(function(d, di){ return <React.Fragment key={d.name}>{dishRow(d, sec.id, di, dishes.length, null)}</React.Fragment>; })
            ) : (
              <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={function(event){ onDishDragEnd(sec.id, event); }}>
                <SortableContext items={dishes.map(function(d){ return d.name; })} strategy={verticalListSortingStrategy}>
                  {dishes.map(function(d, di){
                    return (
                      <SortableItem key={d.name} id={d.name}>
                        {function(drag){ return dishRow(d, sec.id, di, dishes.length, drag); }}
                      </SortableItem>
                    );
                  })}
                </SortableContext>
              </DndContext>
            )}
          </div>
        )}
        {isExpanded && dishes.length === 0 && subs.length === 0 && (
          <div style={{ borderTop: '1px solid ' + K.lineSoft, background: K.surfaceAlt, padding: '16px 20px', fontSize: 13, color: K.textMuted, fontStyle: 'italic' }}>
            No dishes assigned yet — use "Add dish" from the ⋯ menu (it also finds a dish that's already in another section).
          </div>
        )}
        {isExpanded && dishPickerFor === sec.id && (function(){
          const currentIds = (dishesBySection[sec.id] || []).map(function(d){ return d.name; });
          const q = dishPickerSearch.trim().toLowerCase();
          const matches = allDishNames.filter(function(name){
            if (currentIds.indexOf(name) !== -1) return false;
            return !q || name.toLowerCase().indexOf(q) !== -1;
          });
          const shown = q ? matches : matches.slice(0, 50);
          return (
            <div style={{ borderTop: '1px solid ' + K.lineSoft, padding: '16px 20px 18px', background: K.surface }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
                <input autoFocus value={dishPickerSearch} onChange={function(e){ setDishPickerSearch(e.target.value); }} className="se-search"
                  placeholder={'Search all ' + allDishNames.length + ' dishes…'}
                  style={{ ...textInput, flex: 1 }} />
                <button onClick={function(){ setDishPickerFor(null); }} className="se-btn"
                  style={{ ...ghostPill, padding: '11px 18px', fontSize: 13.5 }}>Done</button>
              </div>
              <div className="se-scroll" style={{ maxHeight: 240, overflowY: 'auto', border: '1px solid ' + K.line, borderRadius: K.rMd }}>
                {shown.map(function(name, i){
                  const elsewhere = ((dishAssignments[name] && dishAssignments[name].sections) || []).length > 0;
                  return (
                    <button key={name} className="se-menu-item" onClick={function(){ addDishToSection(name, sec.id); }}
                      style={{ ...menuItemBase, justifyContent: 'space-between', borderTop: i === 0 ? 0 : '1px solid ' + K.lineSoft }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                      {elsewhere && <span style={{ fontSize: 11.5, color: K.textMuted, flexShrink: 0, fontWeight: 600 }}>already elsewhere</span>}
                    </button>
                  );
                })}
                {shown.length === 0 && (
                  <div style={{ padding: 14, fontSize: 13, color: K.textMuted, fontStyle: 'italic' }}>
                    {q ? 'No match' : 'Every dish is already in this section'}
                  </div>
                )}
              </div>
              {!q && matches.length > shown.length && (
                <div style={{ fontSize: 12, color: K.textFaint, marginTop: 8 }}>+{matches.length - shown.length} more — type to narrow</div>
              )}
            </div>
          );
        })()}
        {!isSub && isExpanded && subs.length > 0 && (
          <div className="se-scroll se-subs" style={{ borderTop: '1px solid ' + K.lineSoft, background: K.surfaceAlt, padding: '14px 16px 4px 0', maxHeight: 520, overflowY: 'auto' }}>
            {dragOff ? (
              subs.map(function(sub){ return <React.Fragment key={sub.id}>{sectionRow(sub, null, true)}</React.Fragment>; })
            ) : (
              <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={function(event){ onSubDragEnd(sec.id, event); }}>
                <SortableContext items={subs.map(function(s){ return s.id; })} strategy={verticalListSortingStrategy}>
                  {subs.map(function(sub){
                    return (
                      <SortableItem key={sub.id} id={sub.id}>
                        {function(drag){ return sectionRow(sub, drag, true); }}
                      </SortableItem>
                    );
                  })}
                </SortableContext>
              </DndContext>
            )}
          </div>
        )}
        {!isSub && addingSub && (
          <div className="se-addsub" style={{ borderTop: '1px solid ' + K.lineSoft, padding: '14px 20px 16px 52px', display: 'flex', gap: 10, flexWrap: 'wrap', background: K.surface }}>
            <input value={newSubName} onChange={function(e){ setNewSubName(e.target.value); }} placeholder="Subsection name…" autoFocus className="se-search"
              onKeyDown={function(e){ if (e.key === 'Enter') addSection(sec.id); if (e.key === 'Escape') { setAddingSubFor(null); setNewSubName(''); } }}
              style={{ ...textInput, flex: 1, minWidth: 200 }} />
            <button onClick={function(){ addSection(sec.id); }} disabled={saving || !newSubName.trim()} className="se-btn"
              style={brandBtn(saving || !newSubName.trim())}>Save</button>
            <button onClick={function(){ setAddingSubFor(null); setNewSubName(''); }} className="se-btn"
              style={{ ...ghostPill, padding: '11px 18px', fontSize: 13.5 }}>Cancel</button>
          </div>
        )}
      </div>
    );
  }

  const modalShell = { position: 'fixed', inset: 0, background: K.modalScrim, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 };
  const modalCard = { background: K.modalBg, border: '1px solid ' + K.modalLine, borderRadius: K.modalRadius, fontFamily: K.fontBody, boxShadow: K.shadowLift };

  return (
    <div style={{ padding: '4px 0', fontFamily: K.fontBody }}>
      <style>{
        '.se-card{transition:box-shadow .15s ease}' +
        // Hover lifts only where a real pointer hovers - on a phone a tap left
        //    the card shadow / lifted button stuck on. Laptop is unchanged.
        '@media (hover:hover){' +
        '.se-card:hover{box-shadow:' + K.shadowLift + ' !important}' +
        '.se-row{transition:background .12s ease}' +
        '.se-row:not(.is-picked):hover{background:' + K.brandBg + ' !important}' +
        '}' +
        '.se-btn{transition:transform .12s ease,box-shadow .12s ease,filter .12s ease,background .12s ease}' +
        '@media (hover:hover){' +
        '.se-btn:hover:not(:disabled){filter:brightness(.93);transform:translateY(-1px);box-shadow:0 6px 16px rgba(17,28,51,.18)}' +
        '.se-select:hover{border-color:' + K.brand + ' !important}' +
        '}' +
        '.se-search{transition:border-color .12s ease,box-shadow .12s ease}' +
        '.se-search.se-search:focus{outline:none !important;border-color:' + K.brand + ' !important;box-shadow:0 0 0 4px rgba(28,61,43,.14) !important}' +
        '.se-search::placeholder{color:' + K.textFaint + '}' +
        '.se-menu-item{transition:background .12s ease}' +
        '.se-menu-item:hover:not(:disabled),.se-menu-item:focus-visible{background:' + K.brandBg + ' !important;color:' + K.brand + ' !important;outline:none}' +
        '.se-menu-item.se-menu-danger:hover:not(:disabled),.se-menu-item.se-menu-danger:focus-visible{background:' + K.dangerBorder + ' !important;color:' + K.dangerHover + ' !important}' +
        '.se-chip{transition:transform .12s ease,box-shadow .12s ease,filter .12s ease}' +
        '@media (hover:hover){.se-chip:hover{filter:brightness(.94);transform:translateY(-1px)}}' +
        '.se-scroll{scrollbar-width:thin;scrollbar-color:' + K.lineStrong + ' transparent}' +
        // LAPTOP / TABLET (>=641px) - layout only. Compact header + search; the
        //    sections become rows of ONE panel (.se-list) instead of floating
        //    cards, subsections are indented rows inside it whose right-hand
        //    columns line up with the parent row (same right padding, same cell
        //    widths), and no list scrolls inside the page any more - the
        //    dish / subsection lists grow with the page. Column headings show
        //    from 1300px, where every row fits on one line.
        '@media (min-width:641px){' +
        '.se-hdr{padding:14px 20px !important;gap:14px !important;margin-bottom:12px !important}' +
        '.se-hdr-ico{width:38px !important;height:38px !important}' +
        '.se-hdr-ico svg{width:18px;height:18px}' +
        '.se-hdr-title{font-size:22px !important;line-height:1.15}' +
        '.se-hdr-chips{margin-top:5px !important;gap:6px !important}' +
        '.se-hdr-chips > span{font-size:12px !important;padding:3px 10px !important}' +
        '.se-hdr-add{padding:10px 18px !important;font-size:13px !important}' +
        // Search + filter chips on ONE row: a shorter search box on the left,
        //    the chips (and the live hint) right after it. Wraps only if the
        //    window is too narrow for both.
        '.se-sbar{margin-bottom:14px !important;display:flex;align-items:flex-start;flex-wrap:wrap;gap:10px 14px}' +
        '.se-sbox{flex:0 1 400px;min-width:260px}' +
        '.se-sico{left:15px !important}' +
        '.se-sico svg{width:17px;height:17px}' +
        '.se-sinput{height:40px !important;font-size:14px !important;padding-left:42px !important;padding-right:96px !important}' +
        '.se-kbd{padding:3px 9px !important}' +
        '.se-chips{gap:6px 8px !important;margin-top:0 !important;padding-top:3px;flex:1 1 300px;min-width:0}' +
        '.se-chip{height:34px !important;padding:0 14px !important;font-size:13px !important}' +
        '.se-hint{font-size:12.5px !important}' +
        '.se-list{background:' + K.surface + ';border:1px solid ' + K.line + ';border-radius:16px;box-shadow:0 1px 3px rgba(17,28,51,.08);overflow:hidden}' +
        '.se-list .se-card{margin:0 !important;border:0 !important;border-radius:0 !important;box-shadow:none !important;background-color:transparent !important}' +
        '.se-list .se-card:hover{box-shadow:none !important}' +
        '.se-list .se-card + .se-card{border-top:1px solid ' + K.line + ' !important}' +
        '.se-list .se-head{min-height:56px !important;padding:10px 20px !important;gap:12px !important}' +
        '.se-list .se-card.is-sub > .se-head{min-height:50px !important;padding:8px 20px 8px 52px !important}' +
        '@media (hover:hover){.se-list .se-head:hover{background:' + K.brandSoft + '}}' +
        '.se-list .se-h-name{font-size:15px !important}' +
        '.se-list .se-card.is-sub .se-h-name{font-size:14px !important}' +
        '.se-list .se-h-num{min-width:26px !important;height:26px !important;font-size:12px !important}' +
        '.se-list .se-slot-sop,.se-colhead .se-hc-sop{width:180px !important}' +
        '.se-list .se-h-dept > .se-select{width:190px !important;height:32px !important}' +
        '.se-colhead .se-hc-dept{width:190px}' +
        '.se-list .se-h-count,.se-colhead .se-hc-count{width:96px !important}' +
        '.se-list .se-h-subs,.se-colhead .se-hc-subs{width:116px !important}' +
        '.se-colhead .se-hc-more{width:34px}' +
        '.se-list .se-card > .se-scroll{max-height:none !important;overflow:visible !important}' +
        '.se-list .se-subs{padding:0 !important;background:' + K.surfaceAlt + ' !important}' +
        '.se-list .se-card > .se-scroll:not(.se-subs) > .se-row{padding-left:56px !important}' +
        '.se-list .se-card.is-sub > .se-scroll > .se-row{padding-left:88px !important}' +
        '.se-list .se-card.is-sub{border-top:1px solid ' + K.lineSoft + ' !important}' +
        '.se-list .se-subs > .se-card.is-sub:first-child,.se-list .se-subs > div > .se-card.is-sub:first-child{border-top:0 !important}' +
        // Open section: tinted head + a brand bar down the left of the whole
        //    open block (head and its dishes), brand-coloured name/chevron, and
        //    a firmer line where the next section starts. Display only.
        '.se-list .se-card{position:relative}' +
        '.se-list .se-card.is-open:not(.is-sub)::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:' + K.brand + ';z-index:2;pointer-events:none}' +
        '.se-list .se-card.is-open > .se-head{background:' + K.brandBg + ' !important;border-bottom:1px solid ' + K.brandBorder + '}' +
        '.se-list .se-card.is-sub.is-open > .se-head{background:' + K.brandSoft + ' !important}' +
        '.se-list .se-card.is-open > .se-head .se-h-name{color:' + K.brand + ' !important;font-weight:800 !important}' +
        '.se-list .se-card.is-open > .se-head > .se-h-chev{color:' + K.brand + ' !important}' +
        '.se-list .se-card.is-open > .se-head > .se-h-num{background:' + K.surface + ' !important;box-shadow:inset 0 0 0 1px ' + K.brandBorder + '}' +
        '.se-list .se-card.is-open:not(.is-sub) + .se-card{border-top:2px solid ' + K.brandBorder + ' !important}' +
        '}' +
        // 641-1299px (e.g. a 1366 laptop is fine, but 1100 with the sidebar is
        //    not): the row cells do not fit on one line, so instead of wrapping
        //    at random they go on a second line under the name - dish count,
        //    subsections, SOP, then the tab picker - with More at the end of
        //    the first line (same idea as the phone layout).
        '@media (min-width:641px) and (max-width:1299px){' +
        '.se-list .se-head > *{order:1}' +
        '.se-list .se-head::after{content:"";order:3;flex-basis:100%;height:0}' +
        '.se-list .se-head > .se-h-more{order:2;margin-left:auto}' +
        '.se-list .se-head > .se-h-count{order:4;margin-left:101px}' +
        '.se-list .se-head > .se-h-subs{order:5}' +
        '.se-list .se-head > .se-slot-sop{order:6}' +
        '.se-list .se-head > .se-h-dept{order:7}' +
        '.se-list .se-head > .se-slot-sop,.se-list .se-head > .se-h-count,.se-list .se-head > .se-h-subs{width:auto !important;justify-content:flex-start !important;min-width:0}' +
        '.se-list .se-head > .se-slot-sop:empty,.se-list .se-head > .se-h-subs:empty{display:none !important}' +
        '.se-list .se-head > .se-slot-sop{max-width:180px}' +
        '.se-list .se-head{row-gap:6px !important;padding-top:10px !important;padding-bottom:12px !important}' +
        '.se-list .se-head > .se-h-dept > .se-select{width:auto !important;min-width:170px;height:30px !important}' +
        '.se-list .se-head > .se-slot-sop > span,.se-list .se-h-count > span,.se-list .se-h-subs > span{padding-top:4px !important;padding-bottom:4px !important}' +
        '}' +
        '@media (min-width:1300px){' +
        '.se-colhead{display:flex !important;align-items:center;gap:12px;padding:10px 20px;background:' + K.brandSoft + ';border-bottom:1px solid ' + K.brandBorder + ';font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;color:' + K.textMuted + '}' +
        '.se-colhead > span{flex-shrink:0}' +
        '.se-colhead .se-hc-name{flex:1 1 0;min-width:0}' +
        '.se-colhead .se-hc-sop{text-align:right}' +
        '.se-colhead .se-hc-count,.se-colhead .se-hc-subs{text-align:center}' +
        '}' +
        // PHONE (<=640px) - layout only, every control is the same element as on
        //    laptop.
        //    Dish rows: the name gets the full width, "Add section" and the other-
        //    section pills drop under it. Inline styles need !important.
        '@media (max-width:640px){' +
        // Header: one compact card - title + Add section on a line, the counts
        //    as one quiet text line ("29 sections · 59 subsections · 822 dishes")
        //    instead of pills; the decorative icon tile is hidden on phone.
        '.se-hdr{display:grid !important;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"t b" "c c";column-gap:12px !important;row-gap:6px !important;align-items:center !important;padding:12px 12px 12px 14px !important;margin-bottom:10px !important;border-radius:16px !important}' +
        '.se-hdr-ico{display:none !important}' +
        '.se-hdr-txt{display:contents}' +
        '.se-hdr-title{grid-area:t;font-size:20px !important;line-height:1.15;min-width:0}' +
        '.se-hdr-chips{grid-area:c;margin-top:0 !important;gap:2px 12px !important;flex-wrap:wrap}' +
        '.se-hdr-chips > span{font-size:12px !important;font-weight:600 !important;padding:0 !important;background:transparent !important;border:0 !important;color:' + K.textMuted + ' !important;white-space:nowrap}' +
        '.se-hdr-chips > span{display:inline-flex;align-items:center;gap:6px}' +
        '.se-hdr-chips > span::before{content:"";width:5px;height:5px;border-radius:50%;background:' + K.lineStrong + '}' +
        '.se-hdr-chips > .se-hdr-warn::before{background:' + K.danger + '}' +
        '.se-hdr-chips > .se-hdr-warn{color:' + K.danger + ' !important;font-weight:700 !important}' +
        '.se-hdr-sp{display:none}' +
        '.se-hdr-add{grid-area:b;height:38px;padding:0 14px !important;font-size:13px !important;gap:6px !important}' +
        // Search 44px; the 3 filters as one row of equal-width pills.
        '.se-sbar{margin-bottom:12px !important}' +
        '.se-sico{left:15px !important}' +
        '.se-sico svg{width:17px;height:17px}' +
        '.se-sinput{height:44px !important;font-size:14px !important;padding-left:42px !important}' +
        '.se-sbox:not(.is-on) .se-sinput{padding-right:14px !important}' +
        '.se-kbd{display:none}' +
        '.se-chips{display:grid !important;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px !important;margin-top:8px !important}' +
        '.se-chip{height:34px !important;padding:0 6px !important;justify-content:center;font-size:12.5px !important;gap:5px !important;box-shadow:none !important;min-width:0;white-space:nowrap}' +
        // The hint is empty when idle (the old "words in any order" tip was
        //    removed); the live line (match counts while searching, "drag-reorder
        //    is off" while filtering) stays.
        '.se-hint{grid-column:1/-1;margin:4px 0 0 2px !important;font-size:12px !important;line-height:1.45}' +
        '.se-hint:not(.is-live){display:none !important}' +
        // Section cards: two lines - grip / chevron / number / name / more, then
        //    dish count, subsections, SOP and the Menu Builder tab picker as small
        //    pills lined up under the name (the picker was a full-width box).
        '.se-card{margin-bottom:8px !important;border-radius:14px !important}' +
        '.se-card.is-sub{margin-left:12px !important;margin-bottom:6px !important}' +
        '.se-subs{padding:8px 8px 2px 0 !important}' +
        // A section dish list and subsection list were their own 440/520px
        //    scroll boxes (and a subsection card inside had another one) - on a
        //    phone that is scroll inside scroll, rows looked like they slid over
        //    the next card. On phone they grow with the page instead.
        '.se-card > .se-scroll,.se-un .se-scroll.se-scroll{max-height:none !important;overflow:visible !important}' +
        '.se-head{gap:8px !important;row-gap:6px !important;padding:10px 6px 11px 10px !important;min-height:0 !important}' +
        '.se-head > *{order:1}' +
        '.se-head::after{content:"";order:3;flex-basis:100%;height:0}' +
        '.se-head > .se-h-more{order:2;margin-left:auto}' +
        '.se-head > .se-h-count{order:4}' +
        '.se-head > .se-h-subs{order:5}' +
        '.se-head > .se-slot-sop{order:6}' +
        '.se-head > .se-h-dept{order:7;min-width:0;max-width:100%}' +
        '.se-head > .se-slot-sop,.se-head > .se-h-count,.se-head > .se-h-subs{width:auto !important;flex:0 1 auto !important;justify-content:flex-start !important;min-width:0}' +
        '.se-head > .se-slot-sop:empty,.se-head > .se-h-subs:empty{display:none !important}' +
        '.se-head > .se-h-dept > .se-select{width:auto !important;max-width:100%;height:26px !important;padding:0 8px 0 10px !important;font-size:11.5px !important;gap:4px !important}' +
        '.se-head > .se-h-dept > .se-select svg{width:13px;height:13px}' +
        '.se-h-name{flex:1 1 0 !important;min-width:0 !important;font-size:15px !important}' +
        '.se-card.is-sub .se-h-name{font-size:14px !important}' +
        '.se-h-num{min-width:24px !important;height:24px !important;font-size:11.5px !important;padding:0 6px !important}' +
        '.se-head > .se-slot-sop > span,.se-h-count > span,.se-h-subs > span{display:inline-flex;align-items:center;height:26px;box-sizing:border-box;font-size:11.5px !important;padding:0 9px !important}' +
        '.se-head > input{flex:1 1 100% !important}' +
        '.se-row{display:grid !important;grid-template-columns:auto auto auto minmax(0,1fr) auto;column-gap:0 !important;row-gap:0 !important;align-items:center !important;padding:8px 4px 10px 12px !important}' +
        '.se-r-chk{grid-column:1;grid-row:1;margin-right:10px !important}' +
        '.se-r-grip{grid-column:2;grid-row:1;margin-right:8px}' +
        '.se-r-diet{grid-column:3;grid-row:1;margin-right:10px !important}' +
        '.se-r-name{grid-column:4;grid-row:1;font-size:14px !important;font-weight:600 !important;-webkit-line-clamp:3 !important;padding:4px 0}' +
        '.se-r-more{grid-column:5;grid-row:1}' +
        '.se-r-others{grid-column:4 / 6;grid-row:2;justify-content:flex-start !important;max-width:none !important;margin-top:4px;padding-right:6px;gap:5px !important}' +
        '.se-r-others > span{font-size:11.5px !important;padding:2px 4px 2px 9px !important}' +
        '.se-r-add{grid-column:4 / 6;grid-row:3;justify-self:start;margin-top:6px}' +
        '.se-r-add > .se-btn{height:28px;padding:0 11px 0 9px !important;font-size:12px !important;gap:4px !important;color:' + K.textMuted + ' !important;border-style:dashed !important;background:transparent !important}' +
        '.se-addsub{padding:12px !important}' +
        '.se-addsub > input{min-width:0 !important;flex-basis:100% !important}' +
        '.se-un{margin-top:14px !important;border-radius:14px !important}' +
        '.se-un-head{padding:12px 12px !important;gap:10px !important}' +
        '.se-un-intro{padding:12px 14px 4px !important}' +
        '.se-un-search{padding:8px 14px 12px !important}' +
        '.se-un-empty{padding:8px 14px 14px !important}' +
        '.se-bulk{padding:10px 12px !important;gap:8px !important}' +
        '.se-bulk select{max-width:100%;min-width:0;flex:1 1 140px}' +
        '.se-modal{padding:22px 18px 18px !important}' +
        '}'
      }</style>

      {loadError && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: K.dangerBg, border: '1px solid ' + K.dangerBorder, borderRadius: K.rMd, padding: '14px 18px', marginBottom: 16, fontSize: 14, color: K.danger }}>
          <Icon name="alert" size={18} strokeWidth={1.9} />
          <span style={{ flex: 1 }}>{loadError}</span>
          <button onClick={loadData} className="se-btn"
            style={{ ...brandBtn(false), background: K.danger, boxShadow: 'none', padding: '9px 18px', fontSize: 13 }}>
            Retry
          </button>
        </div>
      )}

      {/* Header card: title, live counts, and the Add-section control */}
      <div className="se-hdr" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '18px 22px', backgroundColor: K.surface, border: '1px solid ' + K.line, borderRadius: K.rLg, boxShadow: '0 1px 3px rgba(17,28,51,.10)', marginBottom: 14, flexWrap: 'wrap' }}>
        <span className="se-hdr-ico" style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name="layers" size={21} strokeWidth={1.9} />
        </span>
        <div className="se-hdr-txt" style={{ minWidth: 0 }}>
          <div className="se-hdr-title" style={{ ...KT.sectionHead, fontSize: 26, color: K.text }}>Dish catalogue</div>
          <div className="se-hdr-chips" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, padding: '4px 12px', borderRadius: K.rPill, background: K.idleBg, color: K.textBody, border: '1px solid ' + K.idleBorder }}>{topSections.length} sections</span>
            {sections.length > topSections.length && <span style={{ fontSize: 12.5, fontWeight: 700, padding: '4px 12px', borderRadius: K.rPill, background: K.idleBg, color: K.textBody, border: '1px solid ' + K.idleBorder }}>{sections.length - topSections.length} subsections</span>}
            <span style={{ fontSize: 12.5, fontWeight: 700, padding: '4px 12px', borderRadius: K.rPill, background: K.brandBg, color: K.brandText, border: '1px solid ' + K.brandBorder }}>{allDishNames.length} dishes</span>
            {unassignedList.length > 0 && <span className="se-hdr-warn" style={{ fontSize: 12.5, fontWeight: 700, padding: '4px 12px', borderRadius: K.rPill, background: K.dangerBg, color: K.danger, border: '1px solid ' + K.dangerBorder }}>{unassignedList.length} unassigned</span>}
          </div>
        </div>
        <div className="se-hdr-sp" style={{ flex: 1 }} />
        {isAdmin && (
          <button onClick={function(){ setAddError(''); setNewSectionName(''); setAddingSection(true); }} className="se-btn se-hdr-add" style={brandBtn(false)}>
            <Icon name="plus" size={15} strokeWidth={2.4} /> Add section
          </button>
        )}
      </div>

      {/* Smart search — sections, subsections and dishes in one box */}
      <div className="se-sbar" style={{ marginBottom: 18 }}>
        <div className={'se-sbox' + (searching ? ' is-on' : '')} style={{ position: 'relative' }}>
          <span className="se-sico" style={{ position: 'absolute', left: 20, top: '50%', transform: 'translateY(-50%)', color: K.textMuted, display: 'inline-flex', pointerEvents: 'none' }}><Icon name="search" size={20} strokeWidth={2} /></span>
          <input ref={searchRef} value={searchQ} onChange={function(e){ setSearchQ(e.target.value); }} className="se-search se-sinput"
            onKeyDown={function(e){ if (e.key === 'Escape') { setSearchQ(''); e.currentTarget.blur(); } }}
            placeholder="Search sections, subsections or dishes…"
            style={{ width: '100%', height: 54, padding: '0 108px 0 54px', borderRadius: K.rPill, border: '1px solid ' + K.lineStrong, background: K.surface, fontFamily: K.fontBody, fontSize: 16, color: K.text, boxSizing: 'border-box', boxShadow: '0 1px 3px rgba(17,28,51,.10)' }} />
          <div style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', gap: 8 }}>
            {searching ? (
              <button onClick={function(){ setSearchQ(''); if (searchRef.current) searchRef.current.focus(); }} className="se-btn" title="Clear search (Esc)"
                style={{ ...ghostPill, padding: '8px 14px', fontSize: 12.5 }}><Icon name="close" size={13} strokeWidth={2.4} /> Clear</button>
            ) : (
              <span title="Press / to jump here" className="se-kbd" style={{ fontSize: 12, fontWeight: 700, color: K.textMuted, padding: '5px 10px', borderRadius: K.rSm, background: K.idleBg, border: '1px solid ' + K.idleBorder, fontFamily: 'monospace' }}>/</span>
            )}
          </div>
        </div>
        <div className="se-chips" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          {[['all', 'All', topSections.length], ['filled', 'With dishes', filledCount], ['empty', 'Empty', emptyCount]].map(function(c){
            const on = statusFilter === c[0];
            return (
              <button key={c[0]} onClick={function(){ setStatusFilter(c[0]); }} className={'se-chip' + (on ? ' is-on' : '')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 38, padding: '0 16px', borderRadius: K.rPill, fontFamily: K.fontBody, fontSize: 13.5, fontWeight: on ? 700 : 600, lineHeight: 1, cursor: 'pointer',
                  background: on ? K.brand : K.surface, color: on ? '#fff' : K.textBody, border: '1px solid ' + (on ? K.brand : K.lineStrong), boxShadow: on ? '0 4px 12px rgba(28,61,43,.18)' : '0 1px 2px rgba(17,28,51,.06)' }}>
                {c[1]} <span style={{ fontVariantNumeric: 'tabular-nums', opacity: on ? 1 : 0.7 }}>{c[2]}</span>
              </button>
            );
          })}
          <span className={'se-hint' + (searching || statusFilter !== 'all' ? ' is-live' : '')} style={{ fontSize: 13.5, color: K.textMuted, marginLeft: 4 }}>
            {searching
              ? <><b style={{ color: K.text }}>{visibleTop.length}</b> section{visibleTop.length === 1 ? '' : 's'} · <b style={{ color: K.text }}>{dishMatchTotal}</b> dish{dishMatchTotal === 1 ? '' : 'es'} match “{searchQ.trim()}”{dragOff ? ' · drag-reorder is off while searching' : ''}</>
              : (statusFilter !== 'all' ? 'Drag-reorder is off while filtering' : null)}
          </span>
        </div>
      </div>

      {loading && !hasLoadedOnce && <div style={{ padding: 40, textAlign: 'center', color: K.textMuted, fontSize: 14 }}>Loading…</div>}

      {hasLoadedOnce && !loading && sections.length === 0 && (
        <div style={{ padding: 40, textAlign: 'center', color: K.textMuted, fontSize: 14, background: K.surface, border: '1px dashed ' + K.lineStrong, borderRadius: K.rLg }}>
          No sections defined yet. Click <b>Add section</b> to create the first one.
        </div>
      )}

      {/* V73: bulk-move toolbar */}
      {isAdmin && bulkSel.size > 0 && (
        <div className="se-bulk" style={{ position: 'sticky', top: 0, zIndex: 20, marginBottom: 14, padding: '12px 18px', background: K.brandSoft, border: '1px solid ' + K.brandBorder, borderRadius: K.rMd, boxShadow: '0 6px 18px rgba(17,28,51,.14)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, fontWeight: 800, color: K.brand }}>{bulkSel.size} selected</span>
          <span style={{ fontSize: 13.5, color: K.textMuted }}>· Add to:</span>
          <select value=""
            onChange={function(e){ const v = e.target.value; if (v) bulkMoveTo(v); e.target.value = ''; }}
            title="Additive — adds every selected dish to the picked section without touching any section it's already in"
            style={{ height: 38, padding: '0 14px', borderRadius: K.rPill, border: '1px solid ' + K.brandBorder, background: K.surface, fontFamily: K.fontBody, fontSize: 13.5, color: K.text, cursor: 'pointer', fontWeight: 600 }}>
            <option value="">— pick section —</option>
            {flatSectionOptions().map(function(o){
              return <option key={o.id} value={o.id}>{o.label}</option>;
            })}
            <option value="__unassign__">— Remove from every section —</option>
          </select>
          {props.onMergeDishes && (
            <button onClick={openDishMerge} className="se-btn"
              title={bulkSel.size === 1 ? 'Rename this dish (updates every package that uses it)' : 'Merge selected dishes into one canonical name (updates every package)'}
              style={{ ...ghostPill, border: '1px solid ' + K.brandBorder, color: K.brand, height: 38, padding: '0 16px' }}>
              <Icon name="layers" size={14} strokeWidth={1.9} /> {bulkSel.size === 1 ? 'Rename' : 'Merge'}
            </button>
          )}
          <button onClick={clearBulk} className="se-btn"
            style={{ ...ghostPill, marginLeft: 'auto', height: 38, padding: '0 16px', color: K.textMuted }}>
            Clear
          </button>
        </div>
      )}

      {searching && hasLoadedOnce && visibleTop.length === 0 && unassignedShown.length === 0 && (
        <div style={{ padding: '44px 20px', textAlign: 'center', background: K.surface, border: '1px dashed ' + K.lineStrong, borderRadius: K.rLg }}>
          <div style={{ width: 56, height: 56, borderRadius: '50%', background: K.idleBg, color: K.textMuted, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}><Icon name="search" size={24} strokeWidth={1.8} /></div>
          <div style={{ ...KT.sectionHead, fontSize: 22, color: K.text }}>Nothing matches “{searchQ.trim()}”</div>
          <div style={{ fontSize: 14, color: K.textMuted, margin: '6px 0 16px' }}>Try fewer words, or check the spelling.</div>
          <button onClick={function(){ setSearchQ(''); }} className="se-btn" style={brandBtn(false)}>Clear search</button>
        </div>
      )}

      {hasLoadedOnce && visibleTop.length > 0 && (
        <div className="se-list">
        {/* Column headings - laptop only (hidden on phone / narrow by CSS).
            Same widths as the row cells below, so each heading sits over its
            column. Display only. */}
        <div className="se-colhead" aria-hidden="true" style={{ display: 'none' }}>
          <span className="se-hc-name">Section</span>
          <span className="se-hc-sop">SOP</span>
          {isAdmin && <span className="se-hc-dept">Menu Builder tab</span>}
          <span className="se-hc-count">Dishes</span>
          <span className="se-hc-subs">Subsections</span>
          {isAdmin && <span className="se-hc-more" />}
        </div>
        {dragOff ? (
          <div>
            {visibleTop.map(function(sec){
              return <React.Fragment key={sec.id}>{sectionRow(sec, null, false)}</React.Fragment>;
            })}
          </div>
        ) : (
          <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={onSectionDragEnd}>
            <SortableContext items={topSectionIds} strategy={verticalListSortingStrategy}>
              {topSections.map(function(sec){
                return (
                  <SortableItem key={sec.id} id={sec.id}>
                    {function(drag){ return sectionRow(sec, drag, false); }}
                  </SortableItem>
                );
              })}
            </SortableContext>
          </DndContext>
        )}
        </div>
      )}

      {/* Unassigned bucket */}
      {hasLoadedOnce && unassignedShown.length > 0 && (
        <div className="se-un" style={{ backgroundColor: K.surface, border: '1px solid ' + K.dangerBorder, borderRadius: K.rLg, marginTop: 24, overflow: 'hidden', boxShadow: '0 1px 3px rgba(17,28,51,.10)' }}>
          <div className="se-un-head" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', background: K.dangerBg }}>
            <span style={{ cursor: 'pointer', color: K.danger, display: 'inline-flex', padding: 2 }} onClick={function(){ toggleExpand('__unassigned__'); }}>
              <Icon name={(expanded.has('__unassigned__') || searching) ? 'chevronD' : 'chevronR'} size={17} strokeWidth={2.2} />
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: '50%', background: '#FFFFFF', color: K.danger, border: '1px solid ' + K.dangerBorder }}><Icon name="alert" size={16} strokeWidth={2} /></span>
            <span style={{ fontSize: 16.5, fontWeight: 700, color: K.danger, flex: 1, cursor: 'pointer' }} onClick={function(){ toggleExpand('__unassigned__'); }}>Unassigned</span>
            <span style={{ fontSize: 12.5, fontWeight: 700, padding: '5px 12px', borderRadius: K.rPill, background: '#FFFFFF', color: K.danger, border: '1px solid ' + K.dangerBorder }}>{unassignedShown.length}{searching ? ' of ' + unassignedList.length : ''} dish{unassignedList.length === 1 ? '' : 'es'}</span>
          </div>
          {(expanded.has('__unassigned__') || searching) && (function(){
            var q = unassignedSearch.trim().toLowerCase();
            var filtered = q ? unassignedShown.filter(function(d){ return d.name.toLowerCase().indexOf(q) !== -1; }) : unassignedShown;
            return (
            <div style={{ borderTop: '1px solid ' + K.dangerBorder }}>
              <div className="se-un-intro" style={{ padding: '14px 20px 6px 44px', fontSize: 13, color: K.textMuted, lineHeight: 1.5 }}>
                These dishes exist in the master library but aren't in any section — they'll show under "Extras" in Menu Builder until assigned.
              </div>
              <div className="se-un-search" style={{ padding: '8px 20px 12px 44px', display: 'flex', alignItems: 'center', gap: 10 }}>
                <input type="text" value={unassignedSearch} onChange={function(e){ setUnassignedSearch(e.target.value); }} className="se-search"
                  placeholder={'Search ' + unassignedList.length + ' unassigned dishes…'}
                  style={{ ...textInput, width: '100%', maxWidth: 360, padding: '10px 14px', fontSize: 13.5 }} />
                {q && <span style={{ fontSize: 13, color: K.danger, fontWeight: 600 }}>{filtered.length} / {unassignedShown.length}</span>}
              </div>
              {filtered.length === 0 ? (
                <div className="se-un-empty" style={{ padding: '8px 20px 16px 44px', fontSize: 13.5, color: K.textMuted, fontStyle: 'italic' }}>No dishes match "{unassignedSearch.trim()}"</div>
              ) : (
                <div className="se-scroll" style={{ maxHeight: 440, overflowY: 'auto', borderTop: '1px solid ' + K.lineSoft, background: K.surfaceAlt }}>
                  {filtered.map(function(d, di){ return <React.Fragment key={d.name}>{dishRow(d, '__unassigned__', di, filtered.length)}</React.Fragment>; })}
                </div>
              )}
            </div>
            );
          })()}
        </div>
      )}

      {/* Add section — dialog, same pattern as the other dialogs in the app.
          addSection() still owns validation, saving and closing (it calls
          setAddingSection(false) on success and setAddError on failure). */}
      {isAdmin && addingSection && (
        <div onClick={function(){ if (!saving) { setAddingSection(false); setNewSectionName(''); setAddError(''); } }}
          style={{ ...modalShell, zIndex: 1000 }}>
          <div onClick={function(e){ e.stopPropagation(); }} className="se-modal" style={{ ...modalCard, padding: '28px 30px 24px', width: '100%', maxWidth: 520 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name="plus" size={21} strokeWidth={2.1} />
                </span>
                <div>
                  <div style={{ ...KT.sectionHead, fontSize: 26, color: K.text }}>Add section</div>
                  <div style={{ fontSize: 13.5, color: K.textMuted, marginTop: 2 }}>Create a new section in the dish catalogue.</div>
                </div>
              </div>
              <button onClick={function(){ setAddingSection(false); setNewSectionName(''); setAddError(''); }} disabled={saving} className="se-btn" aria-label="Close"
                style={{ width: 38, height: 38, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}>
                <Icon name="close" size={17} strokeWidth={2} />
              </button>
            </div>
            <label style={{ ...KT.label, display: 'block', color: K.textMuted, marginBottom: 8 }}>Section name</label>
            <input value={newSectionName} onChange={function(e){ setNewSectionName(e.target.value); }} autoFocus className="se-search"
              onKeyDown={function(e){
                if (e.key === 'Enter') { e.preventDefault(); addSection(); }
                else if (e.key === 'Escape') { e.stopPropagation(); setAddingSection(false); setNewSectionName(''); setAddError(''); }
              }}
              placeholder="e.g. Live Chaat Counter"
              style={{ ...textInput, width: '100%', height: 48, fontSize: 15 }} />
            {addError && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, padding: '10px 14px', borderRadius: K.rMd, background: K.dangerBg, border: '1px solid ' + K.dangerBorder, color: K.danger, fontSize: 13.5 }}>
                <Icon name="alert" size={16} strokeWidth={2} /> {addError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
              <button onClick={function(){ setAddingSection(false); setNewSectionName(''); setAddError(''); }} disabled={saving} className="se-btn"
                style={{ ...ghostPill, padding: '12px 22px', fontSize: 14 }}>Cancel</button>
              {/* Wrapped, not passed by reference: onClick hands the handler a
                  click event, which arrives as parentId and makes addSection
                  treat a top-level section as a subsection. */}
              <button onClick={function(){ addSection(); }} disabled={saving || !newSectionName.trim()} className="se-btn"
                style={{ ...brandBtn(saving || !newSectionName.trim()), padding: '12px 24px', fontSize: 14 }}>
                <Icon name="plus" size={15} strokeWidth={2.2} /> {saving ? 'Saving…' : 'Add section'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Merge modal */}
      {mergeModal && (
        <div style={{ ...modalShell, zIndex: 1000 }} onClick={function(){ setMergeModal(null); setMergeTargetId(''); }}>
          <div onClick={function(e){ e.stopPropagation(); }} className="se-modal" style={{ ...modalCard, padding: '28px 30px 24px', width: '100%', maxWidth: 520 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
              <span style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.warnBg, color: K.warn, border: '1px solid ' + K.warnBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="shuffle" size={21} strokeWidth={1.9} /></span>
              <div style={{ ...KT.sectionHead, fontSize: 24, color: K.text, minWidth: 0, overflowWrap: 'anywhere' }}>Merge "{mergeModal.sourceName}"</div>
            </div>
            <p style={{ fontSize: 14, color: K.textMuted, margin: '0 0 18px', lineHeight: 1.55 }}>
              {mergeModal.dishCount > 0
                ? 'All ' + mergeModal.dishCount + ' dish' + (mergeModal.dishCount === 1 ? '' : 'es') + ' will move to the target section, then "' + mergeModal.sourceName + '" will be deleted.'
                : '"' + mergeModal.sourceName + '" is empty. Pick a target to delete cleanly.'}
            </p>
            <label style={{ ...KT.label, color: K.textMuted, display: 'block', marginBottom: 8 }}>Target section</label>
            <select value={mergeTargetId} onChange={function(e){ setMergeTargetId(e.target.value); }} className="se-search"
              style={{ ...textInput, width: '100%', height: 48, marginBottom: 22, cursor: 'pointer' }}>
              <option value="">— Pick a target —</option>
              {flatSectionOptions(mergeModal.sourceId).map(function(o){
                const c = (dishesBySection[o.id] || []).length;
                return <option key={o.id} value={o.id}>{o.label} ({c})</option>;
              })}
            </select>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={function(){ setMergeModal(null); setMergeTargetId(''); }} className="se-btn" style={{ ...ghostPill, padding: '12px 22px', fontSize: 14 }}>Cancel</button>
              <button onClick={doMerge} disabled={saving || !mergeTargetId} className="se-btn"
                style={{ ...brandBtn(saving || !mergeTargetId), padding: '12px 24px', fontSize: 14 }}>
                {mergeModal.dishCount > 0 ? 'Merge & delete' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dish merge modal (duplicate dish NAMES, not sections) */}
      {dishMergeOpen && (
        <div onClick={closeDishMerge} style={{ ...modalShell, zIndex: 1001 }}>
          <div onClick={function(e){ e.stopPropagation(); }} className="se-modal"
            style={{ ...modalCard, padding: '28px 30px 24px', maxWidth: 560, width: '100%', maxHeight: '90vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 18, gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span style={{ width: 46, height: 46, borderRadius: K.rMd, background: K.brandBg, color: K.brand, border: '1px solid ' + K.brandBorder, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="layers" size={21} strokeWidth={1.9} /></span>
                <div>
                  <div style={{ ...KT.sectionHead, fontSize: 24, color: K.text }}>
                    {bulkSel.size === 1 ? 'Rename dish' : 'Merge ' + bulkSel.size + ' dishes'}
                  </div>
                  <div style={{ fontSize: 13.5, color: K.textMuted, marginTop: 2 }}>The target name replaces the others in every menu package.</div>
                </div>
              </div>
              <button onClick={closeDishMerge} disabled={dishMergeSaving} className="se-btn" aria-label="Close"
                style={{ width: 38, height: 38, borderRadius: '50%', background: K.surface, border: '1px solid ' + K.line, color: K.textMuted, cursor: dishMergeSaving ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}><Icon name="close" size={17} strokeWidth={2} /></button>
            </div>

            <div style={{ ...KT.label, color: K.textMuted, marginBottom: 8 }}>Selected — click one to make it the target</div>
            <div className="se-scroll" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18, maxHeight: 150, overflowY: 'auto' }}>
              {Array.from(bulkSel).sort().map(function(n){
                const isT = n === dishMergeTarget;
                return (
                  <button key={n} onClick={function(){ setDishMergeTarget(n); }} disabled={dishMergeSaving} className="se-chip"
                    style={{ padding: '8px 15px', borderRadius: K.rPill, fontFamily: K.fontBody, fontSize: 13.5, lineHeight: 1, cursor: dishMergeSaving ? 'not-allowed' : 'pointer',
                      background: isT ? K.brand : K.surface, color: isT ? '#fff' : K.textBody,
                      border: '1px solid ' + (isT ? K.brand : K.lineStrong), fontWeight: isT ? 700 : 500 }}>
                    {isT ? '✓ ' : ''}{n}
                  </button>
                );
              })}
            </div>

            <div style={{ marginBottom: 18 }}>
              <div style={{ ...KT.label, color: K.textMuted, marginBottom: 8 }}>Or type a new target name</div>
              <input value={dishMergeTarget} onChange={function(e){ setDishMergeTarget(e.target.value); }} disabled={dishMergeSaving} className="se-search"
                placeholder="Target dish name…"
                style={{ ...textInput, width: '100%', height: 48 }} />
            </div>

            <div style={{ padding: '14px 16px', background: K.warnBg, border: '1px solid ' + K.warnBorder, borderRadius: K.rMd, fontSize: 13.5, color: K.text, marginBottom: 20, lineHeight: 1.6 }}>
              <div style={{ fontWeight: 700, color: K.warn, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="alert" size={16} strokeWidth={2} /> What this does</div>
              • Replaces the merged name(s) in every menu package that uses them<br/>
              • Deletes the merged dish(es) from the library<br/>
              • Drops the merged dishes' own Hindi / SOP / Inventory mappings — the target's are kept
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 16, borderTop: '1px solid ' + K.modalLine }}>
              <button onClick={closeDishMerge} disabled={dishMergeSaving} className="se-btn"
                style={{ ...ghostPill, padding: '12px 22px', fontSize: 14, cursor: dishMergeSaving ? 'not-allowed' : 'pointer' }}>
                Cancel
              </button>
              <button onClick={confirmDishMerge} disabled={dishMergeSaving || !dishMergeTarget.trim()} className="se-btn"
                style={{ ...brandBtn(dishMergeSaving || !dishMergeTarget.trim()), padding: '12px 24px', fontSize: 14 }}>
                {dishMergeSaving ? 'Working…' : (bulkSel.size === 1 ? 'Rename' : 'Merge')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Both portal to <body>, so they sit above this screen's own modals
          rather than behind them. */}
      <KToast
        open={!!toast}
        toneName={toast && toast.tone}
        title={toast && toast.title}
        body={toast && toast.body}
        onClose={function(){ setToast(null); }}
      />
      <KModal
        open={!!dlg}
        toneName={dlg && dlg.tone}
        icon={dlg && dlg.icon}
        title={dlg && dlg.title}
        subhead={dlg && dlg.subhead}
        confirmLabel={dlg && dlg.confirmLabel}
        cancelLabel="Cancel"
        onConfirm={dlg && dlg.onConfirm}
        onClose={function(){ setDlg(null); }}
      />
    </div>
  );
}

export default DishSectionsEditor;