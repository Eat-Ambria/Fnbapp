// Ambria FnB — Menu Builder Preview (Sales)
// V70 Phase 6: client-facing menu card + Print/Save-as-PDF via window.print().
// V89: rebuilt to match the printed Ambria menu (the 28-page "Luxury" PDF) —
//      A4 pages, a photo/cream split per section, Nova Quinta for the section
//      titles. Only the presentation changed; the grouping logic below is
//      untouched from V73.
// Place in: src/components/MenuBuilderPreview.jsx

import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { T } from '../data/translations.js';
import { getCatIdForDish, RECIPE_DB, getAllDishes } from '../data/recipeData.js';
import { getAltGroupOverride, MENU_PACKAGE_SECTIONS } from '../data/menuPackages.js';
import { SALES_DEPTS, ITEM_HAVING_DEPTS, DEFAULT_DEPT, pinnedDeptForDish } from '../data/salesConfig.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { resolveSectionPhoto, sectionWeight, packSheets, SHEET_CAPACITY } from '../lib/menuCardLayout.js';
import { K } from '../utils/theme.js';
import { Icon } from './KitchenUI.jsx';

// ── Palette ───────────────────────────────────────────────────────────────
// Sampled from the printed menu rather than matched by eye: the cream is the
// dominant colour of the text panel on pages 3/5/7, and the two browns are the
// darkest pixels inside a dish name and a dish description.
const M = {
  cream:    "#F1EDE2",
  ink:      "#000000",   // section title, and the all-caps diet line under it
  dish:     "#3B1110",   // dish name
  dishDesc: "#3C1211",   // description — same hue, carried lighter by weight
  gold:     "#E0A82E",   // the dot on the i in the wordmark
  dark:     "#1A1008",   // cover fallback when no photograph is supplied
};

const BASE = import.meta.env.BASE_URL;

// Optional artwork. Every one of these is allowed to be missing — the page
// falls back to a tinted panel rather than a broken image, so the preview is
// usable before the photography lands.
const ART = {
  back:      BASE + "menu/back.webp",
  qr:        BASE + "menu/qr.png",
  logoLight: BASE + "menu/ambria-logo-white.webp",
  logoDark:  BASE + "ambria-logo.webp",
};

// Section→photo matching (SECTION_ART, resolveSectionPhoto) lives in
// src/lib/menuCardLayout.js — pure logic, unit tested there.

// The cover follows the guest's diet, which is the difference a guest actually
// notices; the tier is already set in full across the cover in the script face.
function coverPhoto(diet) {
  return BASE + "menu/" + (diet === 'veg' ? "cover-veg" : "cover-nonveg") + ".webp";
}

// ── Ornament ──────────────────────────────────────────────────────────────
// Drawn rather than typed, so every piece scales with the sheet and prints at
// whatever resolution the printer has, instead of blurring like a bitmap.
const GOLD = "%23B08A3E";   // the gold, url-encoded for use inside a data URI

// One corner, placed four times by rotating it inside its own SVG: CSS cannot
// rotate a background image, and four separately drawn corners would drift
// apart the first time one of them was adjusted.
const CORNER_PATH = "M3 33 C3 16 16 3 33 3 M3 21 C3 11 11 3 21 3 M3 33 L3 26 M33 3 L26 3";
const corner = (deg) =>
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='36' height='36' viewBox='0 0 36 36'>" +
  "<g transform='rotate(" + deg + " 18 18)' fill='none' stroke='" + GOLD + "' stroke-width='1.9' stroke-linecap='round'>" +
  "<path d='" + CORNER_PATH + "'/><circle cx='11' cy='11' r='2.6' fill='" + GOLD + "' stroke='none'/></g></svg>\")";

// A symmetric scroll on a rule — the divider that sits under every heading.
const FILIGREE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='260' height='16' viewBox='0 0 260 16'>" +
  "<g stroke='" + GOLD + "' fill='none' stroke-width='1.9' stroke-linecap='round'>" +
  "<path d='M6 8 H102'/><path d='M158 8 H254'/>" +
  "<path d='M102 8 C 110 8, 114 3, 122 3 C 129 3, 131 8, 124 8'/>" +
  "<path d='M158 8 C 150 8, 146 13, 138 13 C 131 13, 129 8, 136 8'/>" +
  "<circle cx='130' cy='8' r='3' fill='" + GOLD + "' stroke='none'/>" +
  "</g></svg>\")";

// A medallion for the foot of the panel: a botanical sprig inside a broken
// ring. This is what fills a section that has only two dishes on it.
const MEDALLION =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'>" +
  "<g fill='none' stroke='%233C1211' stroke-width='2.4' stroke-linecap='round'>" +
  "<path d='M80 12 A68 68 0 0 1 148 80 A68 68 0 0 1 80 148 A68 68 0 0 1 12 80 A68 68 0 0 1 80 12' stroke-dasharray='60 14'/>" +
  "<path d='M80 128 V54'/>" +
  "<path d='M80 108 C 62 104, 50 92, 45 77 C 62 79, 74 91, 80 108z'/>" +
  "<path d='M80 108 C 98 104, 110 92, 115 77 C 98 79, 86 91, 80 108z'/>" +
  "<path d='M80 82 C 66 78, 57 68, 53 56 C 67 59, 76 69, 80 82z'/>" +
  "<path d='M80 82 C 94 78, 103 68, 107 56 C 93 59, 84 69, 80 82z'/>" +
  "<circle cx='80' cy='44' r='5.5'/></g></svg>\")";

// A trace of paper grain. Without it the cream is a flat digital fill; with it
// the panel reads as stock. Kept below 4% so it never becomes visible texture.
const GRAIN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>" +
  "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3'/></filter>" +
  "<rect width='160' height='160' filter='url(%23g)' opacity='0.35'/></svg>\")";
// Nova Quinta is a personal-use licence (public/fonts/NovaQuinta-LICENCE.txt);
// a client menu is commercial use, so a licence has to be bought before this
// ships to guests. The stack falls back to the display serif if it is pulled.
const MENU_CSS = `
/* Josefin Sans comes from the app-wide Google Fonts import in styles.js. It is
   not imported here: an @import is only valid at the very top of a stylesheet,
   and this sheet opens with the @font-face below, so one placed here would be
   dropped without an error. */
:root { --font-menu: 'Josefin Sans', var(--font-body), sans-serif; }
@font-face {
  font-family: 'NovaQuinta';
  src: url('${BASE}fonts/NovaQuinta.otf') format('opentype');
  font-weight: 400; font-style: normal; font-display: swap;
}
.amb-page {
  position: relative; width: 100%; aspect-ratio: 1 / 1.4142;
  display: flex; overflow: hidden;
  background-color: ${M.cream};
  background-image: ${GRAIN};
  background-size: 160px 160px;
}
.amb-photo { flex: 0 0 50%; background-size: cover; background-position: center; position: relative; }
/* No photograph yet: a warm panel that says so, rather than a broken image or
   a white hole that reads as a bug. */
.amb-photo.is-empty {
  background: linear-gradient(160deg, #2A1B10 0%, #140C06 100%);
  display: flex; align-items: center; justify-content: center; text-align: center;
}
.amb-panel {
  flex: 1 1 50%; min-width: 0; padding: 5% 6% 4%;
  display: flex; flex-direction: column; position: relative;
}
/* A hairline frame and a sprig at the foot. On a section with twenty dishes
   neither is noticed; on one with two, they are the difference between a
   designed page and a blank one. Both are decoration, so they stay behind the
   text and out of the accessibility tree. */
.amb-panel::before {
  content: ""; position: absolute; inset: 3.4%; pointer-events: none; z-index: 0;
  border: 1.2px solid rgba(60,18,17,.26);
  background-image: ${corner(0)}, ${corner(90)}, ${corner(180)}, ${corner(270)};
  background-repeat: no-repeat;
  background-position: left 6px top 6px, right 6px top 6px, right 6px bottom 6px, left 6px bottom 6px;
  background-size: clamp(26px, 5.8cqw, 54px);
}
/* The medallion only appears on a section short enough to leave room for it.
   On a full page the list runs down to the foot, and the medallion ended up
   sitting behind the last dish's description — decoration competing with the
   thing it is meant to frame. */
.amb-panel.is-sparse::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 9%; height: 17%;
  pointer-events: none; z-index: 0; opacity: .24;
  background: ${MEDALLION} no-repeat center bottom;
  background-size: auto 100%;
}
.amb-panel > * { position: relative; z-index: 1; }
.amb-title {
  font-family: 'NovaQuinta', var(--font-display), Georgia, serif;
  color: ${M.ink}; text-align: center; line-height: 1.05;
  font-size: clamp(26px, 6.2cqw, 58px); margin: 0 0 2% 0;
}
.amb-sub {
  text-align: center; color: ${M.ink}; letter-spacing: .14em;
  font-size: clamp(9px, 1.9cqw, 17px); margin: 0 0 4% 0;
  font-family: var(--font-menu); font-weight: 400;
}
/* The rule under the heading. A line with a lozenge on it, drawn rather than
   typed, so it scales with the sheet like everything else here. */
.amb-rule {
  display: block; margin: 0 auto 5%; width: 62%; height: clamp(9px, 2.1cqw, 19px);
  background: ${FILIGREE} no-repeat center;
  background-size: 100% 100%;
}
.amb-list { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 3.2%; }
/* A short list is not centred. Centring two dishes on a full page splits the
   emptiness into a gap above and a gap below, and the page reads as unfinished;
   sitting them under the heading puts all the space in one block at the foot,
   where the sprig is, and that reads as margin. */
.amb-list.is-sparse { justify-content: flex-start; padding-top: 6%; gap: 5%; }
/* A section whose own weight estimate still undershoots its real printed
   height (e.g. several long dish NAMES, which dishWeight only estimates
   from description length — menuCardLayout.js's own documented gap) can run
   past the panel's available height even alone. Centred (the base rule
   above), that overflow bleeds up AND down symmetrically, so the first
   dish visibly collides with the heading above it rather than just running
   off the bottom edge the way an ordinary long page does. Caught live on a
   real 500-pax event's own Assembly Menu section (42 dishes, several with
   long names) once placements started correctly counting every dish
   actually placed there. */
.amb-list.is-overfull { justify-content: flex-start; }
/* A sheet grouping several small sections (Phase 3's packSheets) renders each
   as its own smaller block instead of the single full-size heading above —
   top-aligned as a stack, never centred, since centring several blocks as one
   group would run the same gap-above/gap-below problem .is-sparse exists to
   avoid, just once per block instead of once per page. */
.amb-blocks { flex: 1; display: flex; flex-direction: column; justify-content: flex-start; gap: 4%; }
.amb-block { display: flex; flex-direction: column; }
/* gap here must NOT be a plain percentage: this list's own height is
   auto/content-sized (flex:none, unlike the single-block .amb-list above,
   which is flex:1 against the panel's definite height) — a percentage gap
   against an indefinite size is an unreliable corner of the flex spec, and
   it measurably compressed a dense (11-dish) list against its own content in
   testing, overlapping the next block's heading. cqw is width-based, so it
   stays well-defined regardless of this element's own (auto) height. */
.amb-block .amb-list { flex: none; justify-content: flex-start; gap: 1.3cqw; }
.amb-title.is-block { font-size: clamp(16px, 4.3cqw, 38px); margin-bottom: 1.5%; }
.amb-rule.is-block { width: 46%; height: clamp(7px, 1.5cqw, 13px); margin: 0 auto 4%; }
.amb-dish { text-align: center; }
.amb-dish-name {
  font-family: var(--font-menu); color: ${M.dish};
  font-size: clamp(12px, 2.7cqw, 25px); line-height: 1.2; font-weight: 400;
}
.amb-dish-desc {
  font-family: var(--font-menu); font-weight: 300; color: ${M.dishDesc}; opacity: .85;
  font-size: clamp(9px, 1.8cqw, 16px); line-height: 1.35; margin: .3em auto 0;
  max-width: 82%;
}
.amb-foot { display: flex; justify-content: flex-end; padding-top: 3%; }
.amb-foot img { height: clamp(14px, 3cqw, 30px); width: auto; }

/* Cover + back cover */
.amb-cover {
  position: relative; width: 100%; aspect-ratio: 1 / 1.4142; overflow: hidden;
  background-size: cover; background-position: center; background-color: ${M.dark};
  display: flex; flex-direction: column; align-items: center;
  padding: 7% 8%; text-align: center; color: #FFFFFF;
}
.amb-cover::after {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(180deg, rgba(0,0,0,.55) 0%, rgba(0,0,0,.18) 38%, rgba(0,0,0,.62) 100%);
}
.amb-cover > * { position: relative; z-index: 1; }
.amb-cover-mark { height: clamp(26px, 6cqw, 58px); width: auto; }
.amb-cover-tag {
  font-family: var(--font-display), Georgia, serif; letter-spacing: .06em;
  font-size: clamp(10px, 2.2cqw, 21px); margin-top: 3%;
}
.amb-cover-title {
  font-family: 'NovaQuinta', var(--font-display), Georgia, serif;
  font-size: clamp(40px, 11cqw, 104px); line-height: .95; margin: auto 0 0;
}
.amb-cover-kind {
  letter-spacing: .34em; font-size: clamp(8px, 1.8cqw, 16px);
  font-family: var(--font-menu); font-weight: 400; margin-top: 1%;
}
.amb-cover-foot { margin-top: auto; font-size: clamp(8px, 1.6cqw, 14px); line-height: 1.7;
  font-family: var(--font-menu); font-weight: 300; letter-spacing: .04em; }
.amb-cover-foot img { width: clamp(46px, 11cqw, 104px); height: auto; margin-bottom: 3%; }

@media print {
  @page { margin: 0; size: A4 portrait; }
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body * { visibility: hidden; }
  .ambria-print-card, .ambria-print-card * { visibility: visible; }
  .ambria-print-card { position: absolute !important; inset: 0 auto auto 0;
    width: 100% !important; max-width: none !important; margin: 0 !important;
    padding: 0 !important; box-shadow: none !important; background: #fff !important; }
  .ambria-print-hide { display: none !important; }
  /* The on-screen overlay is a flex column with its own inner scroller (see
     .amb-scroll below) so the sheets scroll under the top bar instead of the
     whole thing scrolling as one block — printing must undo both, or the
     printed output gets clipped to one viewport-height's worth of sheets. */
  .amb-overlay-root { position: static !important; overflow: visible !important; }
  .amb-scroll { overflow: visible !important; height: auto !important; }
  /* One sheet per page, and never split a section across two. */
  .amb-sheet { width: 100%; margin: 0 !important; box-shadow: none !important;
    break-after: page; page-break-after: always; break-inside: avoid; page-break-inside: avoid; }
  .amb-sheet:last-child { break-after: auto; page-break-after: auto; }
}
`;

export function MenuBuilderPreview({ proposal, dishItems, salesMeta, templateInfo, placements, onClose, lang = "en", currentUser = null }) {
  var T2 = function(s){ return T(s, lang); };
  var [markingSent, setMarkingSent] = useState(false);
  var [sentJust, setSentJust]       = useState(false);
  var currentStatus = proposal.status || 'draft';

  // MENU_PACKAGE_ALT_GROUP_OVERRIDES is a mutable module-level object (see
  // menuPackages.js) — mutating it is silent to React, so bump on its
  // refresh event to pick up an override saved from DishMappingModal while
  // this preview happens to already be open.
  var [pkgVer, setPkgVer] = useState(0);
  useEffect(function(){
    function onRefresh(){ setPkgVer(function(v){ return v + 1; }); }
    window.addEventListener('ambria:menu-packages-refreshed', onRefresh);
    return function(){ window.removeEventListener('ambria:menu-packages-refreshed', onRefresh); };
  }, []);

  // Dishes sharing a non-empty alt_group tag are alternatives of each other
  // (e.g. a Dish X / Dish Y choice inside Main Course). For Proposals (no
  // placements — there's no "this client picked" yet) this preview shows
  // them joined, since the point there is "what the package offers". For a
  // real booked event (placements provided), placements already say exactly
  // which alternate was actually selected — joining the label there printed
  // the UNselected alternate's name right alongside a dish the client never
  // chose (confirmed live: a Halwa Factory section joined "Gajar ka Halwa /
  // Moong Dal Halwa" even though only Gajar ka Halwa had been placed), so
  // this gating is applied at render/dedup time via `placementsProvided`
  // below rather than here. A lone tag (nobody else shares it) isn't a real
  // choice group, so it's left alone either way.
  var placementsProvided = Array.isArray(placements);
  var pkgName = (templateInfo && templateInfo.name) || '';
  var altGroupLabel = useMemo(function(){
    var byGroup = {};
    getAllDishes({ includeInactive: true }).forEach(function(d){
      var ov = pkgName ? getAltGroupOverride(pkgName, d.dish_name) : undefined;
      var tag = ov === undefined ? (d.alt_group || '') : ov;
      if (tag) { (byGroup[tag] = byGroup[tag] || []).push(d.dish_name); }
    });
    var out = {};
    Object.keys(byGroup).forEach(function(g){
      var names = byGroup[g];
      if (names.length < 2) return;
      var joined = names.slice().sort().join(' / ');
      names.forEach(function(n){ out[n] = joined; });
    });
    return out;
    // eslint-disable-next-line
  }, [pkgName, pkgVer]);

  // catalogue_section_id → its index in the package's OWN section order
  // (MenuPackagesView.jsx — a package's `sections` array, drag-reordered by
  // Ambria per package; each top-level entry's own `subsections` array nests
  // its children right under it, visited immediately after their parent in
  // traversal order below). Mirrors sortWithin's own dish-level pattern below
  // (a package-pinned dish prints before the rest, in the package's own
  // order) one level up, at the SECTION level: a section the package
  // explicitly links prints in the package's order, ahead of the catalogue's
  // own sort_order, which only still decides the order among sections the
  // package never linked (ad-hoc additions).
  var pkgSectionOrder = useMemo(function(){
    var order = {};
    var i = 0;
    var pkgSecs = (pkgName && MENU_PACKAGE_SECTIONS[pkgName]) || [];
    pkgSecs.forEach(function(s){
      if (s.catalogue_section_id && !(s.catalogue_section_id in order)) order[s.catalogue_section_id] = i++;
      (s.subsections || []).forEach(function(sub){
        if (sub.catalogue_section_id && !(sub.catalogue_section_id in order)) order[sub.catalogue_section_id] = i++;
      });
    });
    return order;
    // eslint-disable-next-line
  }, [pkgName, pkgVer]);

  // ── Group items by (dept, category) ──
  var byDeptByCat = useMemo(function(){
    var deptMap = {};
    (dishItems || []).forEach(function(item){
      var meta = salesMeta[item.dish_name];
      var dept = pinnedDeptForDish(item.dish_name) || (meta && meta.sales_dept) || DEFAULT_DEPT;
      var catId  = getCatIdForDish(item.dish_name) || 'other';
      var catObj = (RECIPE_DB.cats || []).find(function(c){ return c.id === catId; });
      if (!deptMap[dept]) deptMap[dept] = {};
      if (!deptMap[dept][catId]) {
        deptMap[dept][catId] = {
          id: catId,
          name: catObj ? catObj.name : 'Other',
          icon: catObj ? (catObj.icon || '') : '',
          items: [],
        };
      }
      deptMap[dept][catId].items.push(item);
    });

    // Sort each dept's categories using RECIPE_DB order
    var order = (RECIPE_DB.cats || []).map(function(c){ return c.id; });
    var deptsWithSortedCats = {};
    Object.keys(deptMap).forEach(function(deptId){
      var cats = deptMap[deptId];
      var sorted = order.filter(function(id){ return !!cats[id]; }).map(function(id){ return cats[id]; });
      Object.keys(cats).forEach(function(id){ if (order.indexOf(id) < 0) sorted.push(cats[id]); });
      // Sort items alphabetically within each category for a clean read
      sorted.forEach(function(cat){ cat.items.sort(function(a,b){ return a.dish_name.localeCompare(b.dish_name); }); });
      deptsWithSortedCats[deptId] = sorted;
    });
    return deptsWithSortedCats;
  }, [dishItems, salesMeta]);

  // ── V72/V73: dish_catalogue_sections (all depts) ──
  // Each section may carry a sales_dept override that routes it to a specific
  // sidebar tab. Null override defaults to 'kit'.
  var [sections, setSections] = useState([]);
  useEffect(function(){
    var cancelled = false;
    (async function(){
      try {
        var rows = await fetchAllRows(function(){
          return supabase.from('dish_catalogue_sections')
            .select('id, name, sort_order, sop_category_hint, sales_dept, dept, image_url')
            .order('sort_order', { ascending: true });
        });
        if (!cancelled) setSections(rows || []);
      } catch (e) {
        console.warn('[Preview] sections load failed, falling back to cat grouping:', e);
      }
    })();
    return function(){ cancelled = true; };
  }, []);

  // V73: sectionId → effective sales_dept (override or 'kit' default)
  var sectionSalesDeptMap = useMemo(function(){
    var m = {};
    sections.forEach(function(s){ m[s.id] = s.sales_dept || 'kit'; });
    return m;
  }, [sections]);

  // Dish → { section_id, sort_in_section, section_sort } lookup, built once
  // from hydrated master.
  var dishSectionMap = useMemo(function(){
    var m = {};
    (getAllDishes ? getAllDishes({ includeInactive: true }) : []).forEach(function(d){
      m[d.dish_name] = {
        section_id:      d.section_id || null,
        sort_in_section: (d.sort_in_section == null ? null : d.sort_in_section),
        section_sort:    d.section_sort || {},
      };
    });
    return m;
  }, []);

  // Dish → its own photo (dishes_master.image_url), when one's been set —
  // the last resort resolveSectionPhoto tries before falling back to a
  // generic department photo (see src/lib/menuCardLayout.js).
  var dishImageMap = useMemo(function(){
    var m = {};
    (getAllDishes ? getAllDishes({ includeInactive: true }) : []).forEach(function(d){
      if (d.image_url) m[d.dish_name] = d.image_url;
    });
    return m;
  }, []);

  // ── V73: section groups for any dept ──
  // { deptId: [ { id, name, icon, items }, ..., { id: '__extras__', ..., items } ] }
  // A section belongs to the dept given by its sales_dept override (or 'kit' default).
  //
  // Booked Functions (Events) pass real `placements` (event_item_placements
  // rows) — the SAME source of truth the live Items tab's own
  // groupedByPlacements (useMenuItemGrouping.js) reads. A dish there is
  // genuinely "in this section" only if a placement row says so; zero
  // placements means Extras, full stop — never a silent fallback to the
  // dish's single static catalogue section_id. Before this, the Preview
  // ignored placements entirely and always used that static section_id, so
  // a dish selected (e.g. as an add-on) but never explicitly placed — which
  // the Items tab correctly shows as unchecked in its own catalogue section
  // and only checked under Extras — still printed under its catalogue
  // section here, disagreeing with what Ambria staff saw as "selected"
  // there (reported live: an event's own Items tab showed only one Mineral
  // Water size as included, but the Preview printed both). A dish CAN carry
  // 2+ placements (print once per placement, e.g. a dish split between a
  // Kitchen-side section and a Beverages one — see eventItems.js's own
  // isKitchenTrackedDept comment for the same real example).
  //
  // Proposals never carry placements (menuItemOps.js: "Proposals never
  // calls these, no Proposal config sets placementsTable") — `placements`
  // stays undefined there, and this falls back to the previous behavior
  // exactly: the dish's static catalogue section_id, or Extras when unset/
  // orphaned/phantom.
  var sectionGroupsByDept = useMemo(function(){
    var byDept = {};
    if (!sections || sections.length === 0 || !dishItems || dishItems.length === 0) return byDept;

    var pkgOrder = {};
    ((templateInfo && templateInfo.dishes) || []).forEach(function(d, i){ pkgOrder[d] = i; });

    function iconFor(s) {
      if (!s.sop_category_hint) return '';
      var cat = (RECIPE_DB.cats || []).find(function(c){
        return c.name === s.sop_category_hint || c.id === s.sop_category_hint;
      });
      return (cat && cat.icon) ? cat.icon : '';
    }

    // Per-section order (dish_section_links.sort_order via the Sections
    // tab's own drag-reorder) — falls back to the legacy sort_in_section
    // scalar only when a dish has no section_sort entry at all. Matches
    // useMenuItemGrouping.js's identical fix.
    function sortOrderFor(it, sectionId) {
      var map = dishSectionMap[it.dish_name];
      if (!map) return 999999;
      var key = sectionId != null ? sectionId : map.section_id;
      if (map.section_sort && key != null && map.section_sort[key] != null) return map.section_sort[key];
      return map.sort_in_section == null ? 999999 : map.sort_in_section;
    }
    function sortWithin(list, sectionId) {
      var pinned = [];
      var rest = [];
      list.forEach(function(it){
        if (it.dish_name in pkgOrder) pinned.push(it);
        else rest.push(it);
      });
      pinned.sort(function(a, b){ return pkgOrder[a.dish_name] - pkgOrder[b.dish_name]; });
      rest.sort(function(a, b){
        var sa = sortOrderFor(a, sectionId);
        var sb = sortOrderFor(b, sectionId);
        if (sa !== sb) return sa - sb;
        return a.dish_name.localeCompare(b.dish_name);
      });
      return pinned.concat(rest);
    }

    var sectionById = {};
    sections.forEach(function(s){ sectionById[s.id] = s; });

    // (deptId + '|' + sectionId-or-'__extras__') -> items[], built from
    // whichever source below actually governs "which section is this dish
    // in" for this caller.
    var bucketItems = {};
    var bucketMeta = {};
    function addToBucket(deptId, sectionId, it) {
      var key = deptId + '|' + (sectionId || '__extras__');
      if (!bucketItems[key]) { bucketItems[key] = []; bucketMeta[key] = { deptId: deptId, sectionId: sectionId || null }; }
      bucketItems[key].push(it);
    }

    var placementIdsByDish = {};
    if (placementsProvided) {
      placements.forEach(function(p){
        if (!p || !p.dish_name || !p.catalogue_section_id) return;
        (placementIdsByDish[p.dish_name] = placementIdsByDish[p.dish_name] || []).push(p.catalogue_section_id);
      });
    }

    dishItems.forEach(function(it){
      var meta = salesMeta[it.dish_name];
      var fallbackDept = pinnedDeptForDish(it.dish_name) || (meta && meta.sales_dept) || DEFAULT_DEPT;

      if (placementsProvided) {
        var placedIds = placementIdsByDish[it.dish_name];
        if (placedIds && placedIds.length > 0) {
          placedIds.forEach(function(sid){
            var sec = sectionById[sid];
            if (!sec) { addToBucket(fallbackDept, null, it); return; } // orphaned placement — treat as unplaced
            // Bucket under the SECTION's own dept, never the dish's
            // kitchen-prep pinned dept (pinnedDeptForDish) — that pin exists
            // to route kitchen-tracking (e.g. ice cream/tea/coffee always
            // prepped by Beverages) and has nothing to do with which printed
            // section a placed dish belongs to. deptSections below filters
            // sections by their own sales_dept, so bucketing a placed dish
            // under any other dept would exclude it from that dept's real
            // sections and misfile it into the wrong dept's Extras instead
            // of its own named section (confirmed live: Ice Cream Parlour
            // dishes, pinned to 'bev', printed under a "bev" Extras heading
            // instead of their own "Ice Cream Parlour" section).
            addToBucket(sec.sales_dept || 'kit', sid, it);
          });
        } else {
          addToBucket(fallbackDept, null, it);
        }
        return;
      }

      // No placements concept for this caller (Proposals) — the dish's
      // single static catalogue section_id, same as before, but bucketed
      // under the section's OWN dept (see the placements branch above for
      // why pinnedDeptForDish must not govern this — same bug, same fix,
      // applied here too so both callers agree on what dept a dish prints
      // under instead of only fixing it for Booked Functions).
      var map = dishSectionMap[it.dish_name];
      var sid = map ? map.section_id : null;
      // A stale/deleted catalogue section (sid set, but no longer a real
      // row in `sections`) must fall back to Extras same as the placements
      // branch's own orphan guard above — otherwise it's bucketed under a
      // section id deptSections will never match, silently dropping the dish.
      if (sid && sectionById[sid]) {
        addToBucket(sectionSalesDeptMap[sid] || 'kit', sid, it);
      } else {
        addToBucket(fallbackDept, null, it);
      }
    });

    // Fan the (dept|section) buckets back out into byDept's own shape —
    // one entry per real catalogue section with items, plus Extras.
    var byDeptSectionIds = {};
    Object.keys(bucketMeta).forEach(function(key){
      var m = bucketMeta[key];
      (byDeptSectionIds[m.deptId] = byDeptSectionIds[m.deptId] || {})[m.sectionId || '__extras__'] = bucketItems[key];
    });

    Object.keys(byDeptSectionIds).forEach(function(deptId){
      var bySection = byDeptSectionIds[deptId];
      // Left in the catalogue's own sort_order here (what `sections` is
      // already fetched in) — package order is applied once, globally across
      // every department, in the `pages` builder below. A section can be
      // kitchen-ops-pinned to a different department than the one the
      // package actually places it in during the client's serving flow
      // (Tea/Coffee are pinned to 'bev' to prep, but a package may seat them
      // after the desserts) — sorting package order per-department here
      // would lock it to print next to its prep-department neighbours
      // instead of its real place in the package's own sequence.
      var deptSections = sections.filter(function(s){ return (s.sales_dept || 'kit') === deptId; });

      var out = [];
      deptSections.forEach(function(s){
        var list = bySection[s.id];
        if (!list || list.length === 0) return;
        out.push({ id: s.id, name: s.name, icon: iconFor(s), image: s.image_url || null, items: sortWithin(list, s.id) });
      });
      var extrasList = bySection['__extras__'];
      if (extrasList && extrasList.length > 0) {
        out.push({ id: '__extras__', name: T2('Extras'), icon: '✨', items: sortWithin(extrasList) });
      }
      if (out.length > 0) byDept[deptId] = out;
    });

    return byDept;
  }, [sections, dishItems, salesMeta, templateInfo, dishSectionMap, sectionSalesDeptMap, placements]);

  // Fallback traversal/grouping order only — real print order is decided
  // globally by the package's own section order in the `pages` builder below
  // (a package-linked section can freely cross a department boundary, e.g.
  // Tea seated after desserts despite being prepped by Beverages). This list
  // only still matters for sections the package never linked (an ad-hoc
  // catalogue addition) and for the "Extras" bucket, which fall back to
  // eating order (drinks, then food) rather than SALES_DEPTS' own order
  // (Kitchen first there, since that's the department most often edited).
  var PRINT_DEPT_ORDER = ['bev', 'kit', 'bak', 'frt'];

  // byDeptByCat (above) computes each dish's dept independently via
  // pinnedDeptForDish-first, same as sectionGroupsByDept used to before the
  // dept-resolution fix — the two can now disagree (a dish's own section
  // dept, used by sectionGroupsByDept, vs. its kitchen-prep pin, still used
  // by byDeptByCat), so a dish genuinely routed to a real section under dept
  // X can ALSO still show up in byDeptByCat's dept Y. Without this guard,
  // whenever dept Y ends up with no sectionGroupsByDept content of its own
  // (every Y-pinned dish resolved elsewhere), `pages` below falls back to
  // byDeptByCat[Y] wholesale and reprints that same dish a second time under
  // a generic category heading — confirmed live: Ice Cream Parlour dishes
  // (pinned to 'bev', section's own dept 'kit') printed once correctly under
  // "Ice Cream Parlour" AND again under a 'bev' category fallback once no
  // other bev-pinned dish was left unplaced to keep sectionGroupsByDept['bev']
  // non-empty. Collect every dish sectionGroupsByDept already placed
  // somewhere, so byDeptByCat's fallback only ever covers what's genuinely
  // unrouted.
  var routedDishNames = useMemo(function(){
    var set = {};
    Object.keys(sectionGroupsByDept).forEach(function(deptId){
      (sectionGroupsByDept[deptId] || []).forEach(function(sec){
        (sec.items || []).forEach(function(it){ set[it.dish_name] = true; });
      });
    });
    return set;
  }, [sectionGroupsByDept]);

  function unroutedCatItems(cat) {
    return cat.items.filter(function(it){ return !routedDishNames[it.dish_name]; });
  }

  var deptSections = useMemo(function(){
    var list = SALES_DEPTS.filter(function(d){
      if (ITEM_HAVING_DEPTS.indexOf(d.id) < 0) return false;
      var hasCat = byDeptByCat[d.id] && byDeptByCat[d.id].some(function(c){ return unroutedCatItems(c).length > 0; });
      var hasSec = sectionGroupsByDept[d.id] && sectionGroupsByDept[d.id].length > 0;
      return hasCat || hasSec;
    });
    list.sort(function(a, b){
      var ai = PRINT_DEPT_ORDER.indexOf(a.id); if (ai < 0) ai = PRINT_DEPT_ORDER.length;
      var bi = PRINT_DEPT_ORDER.indexOf(b.id); if (bi < 0) bi = PRINT_DEPT_ORDER.length;
      return ai - bi;
    });
    return list;
  // eslint-disable-next-line
  }, [byDeptByCat, sectionGroupsByDept, routedDishNames]);

  var totalItems = (dishItems || []).length;

  // ── V89: one entry per section ──
  // The printed menu has no notion of departments; it is a run of sections,
  // read in the package's own serving order (pkgSectionOrder) wherever the
  // package links a section — department only still decides the order among
  // whatever the package never linked (see the final sort below). packSheets
  // (below) is what turns these into actual sheets — several small
  // consecutive sections in one department may end up sharing a single sheet
  // (Phase 3); a department change (package order can freely cross
  // departments, e.g. Tea seated after desserts despite being prepped by
  // Beverages) always starts a new one.
  var pages = useMemo(function(){
    var raw = [];

    // Built dept-by-dept first (this order is the fallback for anything the
    // package never linked — see the sort below).
    deptSections.forEach(function(d){
      var groups = sectionGroupsByDept[d.id];
      if (groups && groups.length) {
        groups.forEach(function(g){
          raw.push({ key: d.id + ':' + g.id, title: g.name || d.name, image: g.image, items: g.items, deptId: d.id, pkgIdx: pkgSectionOrder[g.id] });
        });
        return;
      }
      // No section routing for this dept yet — fall back to the category
      // buckets so the dept still prints rather than silently vanishing.
      // Excludes anything sectionGroupsByDept already routed to a real
      // section elsewhere (see routedDishNames above) — otherwise that dish
      // prints twice, once under its real section and again here.
      (byDeptByCat[d.id] || []).forEach(function(c){
        var items = unroutedCatItems(c);
        if (!items.length) return;
        raw.push({ key: d.id + ':cat:' + c.id, title: c.name, image: null, items: items, deptId: d.id, pkgIdx: undefined });
      });
    });

    // Global reorder: every section the package links prints in the
    // package's own serving-order sequence, ahead of anything it doesn't
    // (an ad-hoc catalogue addition, or the "Extras" bucket) — mirrors
    // sortWithin's identical dish-level rule above, one level up. A stable
    // sort leaves the department-grouped fallback order above untouched for
    // ties (both unlinked), so an ad-hoc section still prints with its own
    // department's run rather than at a random point in the document. This
    // has to happen BEFORE the alt-group dedup below, not after — dedup
    // keeps whichever occurrence comes first in print order, which is only
    // true once `raw` is actually in print order.
    raw.sort(function(a, b){
      var ai = a.pkgIdx, bi = b.pkgIdx;
      if (ai != null && bi != null) return ai - bi;
      if (ai != null) return -1;
      if (bi != null) return 1;
      return 0;
    });

    // Two dishes sharing an alt_group are shown as one joined "X / Y" line
    // (see altGroupLabel above) — collapse them to a single entry here, once,
    // so both the printed row count and each section's weight (used for
    // Phase 3's sheet grouping, below) reflect what's actually printed,
    // rather than the render loop re-deriving and re-hiding duplicates every
    // time (that used to live in SectionPage itself). Only for Proposals
    // (no placements) — a real booked event's dishItems only ever contains
    // what was actually selected, so an unchosen alternate was never in
    // `raw` to begin with, and if BOTH alternates genuinely got placed for
    // this event, that's a real double-selection that should print as two
    // separate rows, not collapse into one joined "offering" line.
    //
    // `seen` lives outside the loop — shared across every section/dept, not
    // reset per section — because the two alternates don't have to land in
    // the same section's own item list: one can have a real catalogue
    // section_id while the other is orphaned (and now prints under the
    // "Extras" bucket), so deduping within just one section would miss that
    // pair and print both. `raw` is already in final print order (sorted
    // above), so the first occurrence of a shared label is the one that's
    // kept.
    var seenAltGroupLabel = {};
    function dedupeAltGroups(items) {
      if (placementsProvided) return items;
      var result = [];
      items.forEach(function(it){
        var label = altGroupLabel[it.dish_name];
        if (label) {
          var seenDish = seenAltGroupLabel[label];
          // Only an actual ALTERNATE (a different dish sharing this label)
          // gets collapsed into the first occurrence's joined line. The same
          // dish can legitimately appear twice here when it has 2+ real
          // placements (multi-department dishes) — that's not an alt-group
          // collision, so it must still print under each of its own sections.
          if (seenDish) { if (seenDish !== it.dish_name) return; }
          else { seenAltGroupLabel[label] = it.dish_name; }
        }
        result.push(it);
      });
      return result;
    }

    return raw.map(function(r){
      var deduped = dedupeAltGroups(r.items);
      var descLens = deduped.map(function(it){
        var meta = salesMeta[it.dish_name];
        return (meta && meta.sales_description) ? meta.sales_description.length : 0;
      });
      return {
        key: r.key, title: r.title, items: deduped, deptId: r.deptId, pkgIdx: r.pkgIdx,
        weight: sectionWeight(descLens),
        photo: resolveSectionPhoto({
          name: r.title, image: r.image || null, items: deduped,
          dishImageMap: dishImageMap, deptId: r.deptId, base: BASE,
        }),
      };
    });
  }, [deptSections, sectionGroupsByDept, byDeptByCat, routedDishNames, altGroupLabel, salesMeta, dishImageMap, pkgSectionOrder, placementsProvided]);

  // ── Phase 3: group small consecutive same-department sections onto a
  // shared sheet, so a run of 1-2-dish sections stops inflating page count.
  // See src/lib/menuCardLayout.js's packSheets for the rules.
  var sheets = useMemo(function(){
    return packSheets(pages);
  }, [pages]);

  // Reads off templateInfo.diet (already computed the same way — via
  // detectPackageDiet — by both this preview's callers: ProposalsView's menu
  // builder and Booked Functions' Items tab) rather than proposal.menu_diet,
  // so this one component works for either an actual `proposal` row or an
  // already-booked `event`, which has no menu_diet column of its own.
  var dietLine = templateInfo.diet === 'veg' ? T2("VEGETARIAN")
               : templateInfo.diet === 'nonveg' ? T2("NON-VEGETARIAN") : "";
  var tierName = (templateInfo && templateInfo.name) || T2("Curated Menu");

  // ── Mark as Sent ──
  async function markAsSent() {
    if (markingSent) return;
    setMarkingSent(true);
    try {
      var res = await supabase.from('proposals')
        .update({ status: 'sent', updated_at: new Date().toISOString() })
        .eq('id', proposal.id);
      if (res.error) throw res.error;
      setSentJust(true);
    } catch (e) {
      console.error('[Preview] mark as sent failed:', e);
      alert(T2('Failed to mark as sent:') + ' ' + (e.message || e));
    } finally {
      setMarkingSent(false);
    }
  }
  var showMarkSent = currentStatus === 'draft' && !sentJust;

  function handlePrint() { window.print(); }

  var barBtn = {
    display: "inline-flex", alignItems: "center", gap: 7, padding: "9px 15px",
    borderRadius: K.rPill, fontSize: 13.5, fontWeight: 600, cursor: "pointer",
    fontFamily: K.fontBody, background: "#FFFFFF", border: "1px solid " + K.cardWarmLine,
    color: K.textBody,
  };

  // Full-screen overlay, portalled out of the app's own scroll shell and with
  // the underlying page's scroll locked while open — matching every other
  // full-screen modal in this app (see KitchenHub.jsx's PlanSectionModal).
  // Portalling also breaks the inherited `scrollbar-color` chain below: this
  // view used to be a plain child of .kh-shellscroll (App.jsx), whose thin
  // grey scrollbar-color is an INHERITED CSS property. Chrome (121+) ignores
  // all ::-webkit-scrollbar styling on any element with a non-auto
  // scrollbar-color/-width, inherited or not — so this view's own scrollbar
  // silently fell back to the full native Windows scrollbar (wide, with
  // arrow buttons) recoloured with that inherited grey, instead of the app's
  // usual slim pill-shaped bar. Confirmed live: this div's computed
  // scrollbar-color matched .kh-shellscroll's exactly before this fix.
  useEffect(function(){
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return function(){ document.body.style.overflow = prevOverflow; };
  }, []);

  return createPortal(
    <div className="amb-overlay-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#2C2A26",
      display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <style>{MENU_CSS}</style>

      {/* ── Top bar (hidden in print) — a plain flex child now, not
          position:sticky, since the sheets below scroll in their own pane
          (.amb-scroll) rather than this whole overlay scrolling as one
          block; that also keeps the bar flush to the true right edge
          instead of leaving a gap for a scrollbar running beside it. ── */}
      <div className="ambria-print-hide"
        style={{ flex: "none", zIndex: 10, background: K.cardWarm,
          borderBottom: "1px solid " + K.cardWarmLine, padding: "10px 18px", display: "flex",
          alignItems: "center", gap: 10, flexWrap: "wrap", boxShadow: K.shadowCard }}>
        <button onClick={onClose} style={barBtn}>
          <Icon name="chevronL" size={14} strokeWidth={2.1} />{T2("Back to menu")}
        </button>
        <span style={{ flex: 1, fontSize: 13, color: K.hdrMeta }}>
          {T2("Client-facing preview")} · {totalItems} {T2(totalItems === 1 ? "item" : "items")} · {sheets.length} {T2("pages")}
        </span>
        {showMarkSent && (
          <button onClick={markAsSent} disabled={markingSent}
            style={{ ...barBtn, background: K.sageSel, borderColor: K.sage, color: K.sageText,
              cursor: markingSent ? "wait" : "pointer", opacity: markingSent ? .7 : 1 }}>
            <Icon name="check" size={14} strokeWidth={2.3} />
            {markingSent ? T2("Saving…") : T2("Mark as Sent")}
          </button>
        )}
        <button onClick={handlePrint}
          style={{ ...barBtn, background: K.brand, borderColor: K.brand, color: "#FFFFFF" }}>
          <Icon name="fileText" size={14} strokeWidth={2} />{T2("Print / Save PDF")}
        </button>
      </div>

      {/* ── The sheets, in their own scrolling pane under the bar ── */}
      <div className="amb-scroll kh-thinscroll" style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
        <div className="ambria-print-card" style={{ maxWidth: 820, margin: "22px auto 60px" }}>
          <Sheet><Cover tier={tierName} diet={dietLine} dietRaw={templateInfo.diet} proposal={proposal} T2={T2} /></Sheet>

          {sheets.map(function(sh, i){
            return (
              <Sheet key={sh.key}>
                <SectionPage sheet={sh} diet={dietLine} flip={i % 2 === 1} salesMeta={salesMeta} altGroupLabel={altGroupLabel} placementsProvided={placementsProvided} T2={T2} />
              </Sheet>
            );
          })}

          <Sheet><BackCover /></Sheet>
        </div>
      </div>
    </div>,
    document.body
  );
}

// A single A4 sheet. containerType so the clamp()s inside scale with the sheet
// rather than the viewport — the same page then prints and previews identically.
function Sheet({ children }) {
  return (
    <div className="amb-sheet"
      style={{ containerType: "inline-size", background: "#FFF", marginBottom: 18,
        boxShadow: "0 6px 26px rgba(0,0,0,.35)" }}>
      {children}
    </div>
  );
}

// An <img> that removes itself if the file is not there, so a missing asset
// leaves the layout intact instead of showing a broken-image glyph.
function Art({ src, alt, className, style }) {
  return (
    <img src={src} alt={alt || ""} className={className} style={style} draggable="false"
      onError={function(e){ e.currentTarget.style.display = "none"; }} />
  );
}

function Cover({ tier, diet, dietRaw, proposal, T2 }) {
  return (
    <div className="amb-cover" style={{ backgroundImage: "url(" + coverPhoto(dietRaw) + ")" }}>
      <Art src={ART.logoLight} alt="Ambria Cuisines" className="amb-cover-mark" />
      <div className="amb-cover-tag">{T2("Curated to indulge, crafted to impress!")}</div>
      <div className="amb-cover-title">{tier}</div>
      {diet && <div className="amb-cover-kind">{diet}</div>}
      <div className="amb-cover-foot">
        <Art src={ART.qr} alt="" />
        <div>{proposal.guest_name}</div>
        <div>{T2("TO HOST YOU, CALL US")} : +91-8826399444 | +91-8800163444</div>
        <div>F-20, DWARKA LINK ROAD, SAMALKA, NEW DELHI, 110061</div>
      </div>
    </div>
  );
}

function BackCover() {
  return (
    <div className="amb-cover" style={{ backgroundImage: "url(" + ART.back + ")", justifyContent: "flex-start" }}>
      <Art src={ART.logoLight} alt="Ambria Cuisines" className="amb-cover-mark" />
      <div className="amb-cover-foot" style={{ width: "100%", display: "flex",
        justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span>CATERING@AMBRIA.IN</span>
        <span>8826399444 | +91- 8800163444</span>
      </div>
    </div>
  );
}

function SectionPage({ sheet, diet, flip, salesMeta, altGroupLabel, placementsProvided, T2 }) {
  var blocks = sheet.blocks;
  var singleBlock = blocks.length === 1;
  var photo = sheet.photo ? sheet.photo.src : null;
  // "Sparse" (earns the foot medallion + top-aligned list) judges by how
  // much of the panel the section's own weight actually fills, same test for
  // a lone section as for a sheet grouping several small ones — a raw item
  // count used to govern the lone-section case instead, but that missed a
  // section with several items that are each still short (no description,
  // short dish names): e.g. a 5-cocktail Mocktails section weighs only ~7.2
  // of a 24 capacity (clearly sparse), but 5 > 4 failed the old count-based
  // test, so it centered instead and left a large blank gap above the list
  // on a real event's printed menu.
  var sparse = sheet.weight < SHEET_CAPACITY * 0.4;
  // Only the single-block case still centers its list at all (a grouped
  // sheet's blocks already top-align, see .amb-blocks above) — so only that
  // case can run into the centered-overflow collision .is-overfull exists
  // to prevent.
  // The threshold sits below capacity, not at it: dishWeight only estimates
  // from description length, not dish NAME length (menuCardLayout.js's own
  // documented gap), so a section can be ~15% taller in print than its own
  // weight says — confirmed live on this real event's Assembly Menu section
  // (weight 23.2 of a 24 capacity, i.e. "fits"; actually overflowed ~15%).
  var overfull = singleBlock && sheet.weight > SHEET_CAPACITY * 0.9;

  function renderDish(it) {
    // A real booked event (placements provided) only ever prints a dish it
    // actually selected — the joined "X / Y" alt-group label is a Proposals-
    // only concept ("what the package offers", before anything's chosen),
    // so a placed event always shows the dish's own real name instead.
    var label = placementsProvided ? null : altGroupLabel[it.dish_name];
    var meta = salesMeta[it.dish_name];
    var desc = (meta && meta.sales_description) || "";
    return (
      <div className="amb-dish" key={it.dish_name}>
        <div className="amb-dish-name">{label || it.dish_name}</div>
        {desc && <div className="amb-dish-desc">{desc}</div>}
      </div>
    );
  }

  var panel = (
    <div className={"amb-panel" + (sparse ? " is-sparse" : "")}>
      {singleBlock ? (
        <>
          <h2 className="amb-title">{blocks[0].title}</h2>
          {diet && <div className="amb-sub">{diet}</div>}
          <span className="amb-rule" aria-hidden="true" />
          <div className={"amb-list" + (sparse ? " is-sparse" : "") + (overfull ? " is-overfull" : "")}>
            {blocks[0].items.map(renderDish)}
          </div>
        </>
      ) : (
        <div className="amb-blocks">
          {blocks.map(function(b, bi){
            return (
              <div className="amb-block" key={b.key}>
                <h3 className="amb-title is-block">{b.title}</h3>
                {bi === 0 && diet && <div className="amb-sub">{diet}</div>}
                <span className="amb-rule is-block" aria-hidden="true" />
                <div className="amb-list is-block">
                  {b.items.map(renderDish)}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="amb-foot"><Art src={ART.logoDark} alt="Ambria Cuisines" /></div>
    </div>
  );

  var art = (
    <div className={"amb-photo" + (photo ? "" : " is-empty")}
      style={photo ? { backgroundImage: "url(" + photo + ")" } : undefined}>
      {!photo && (
        <span style={{ color: "rgba(255,255,255,.45)", fontFamily: "var(--font-body), sans-serif",
          fontSize: "clamp(8px, 1.5cqw, 13px)", letterSpacing: ".12em", padding: "0 10%" }}>
          {T2("PHOTOGRAPH")}
        </span>
      )}
    </div>
  );

  // The printed menu alternates which side carries the photograph, so facing
  // pages do not mirror each other.
  return <div className="amb-page">{flip ? <>{panel}{art}</> : <>{art}{panel}</>}</div>;
}

export default MenuBuilderPreview;
