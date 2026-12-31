// Ambria FnB — Function Plan printable summary
// V91: redesigned onto the classic Ambria prospectus sheet layout — a bordered
// header grid (Date/Function/Guest/Address/Rate/...), two boxed columns
// (Customized Menu | F&B and Banquet Informations), and bottom sign-off boxes
// (Attn Chef / Prospectus checked-approved-circulated).
// Fields this app doesn't capture digitally (Contact No., Mode of Payment,
// Rate, Advance, sign-off) print as blank ruled boxes, same as the paper
// form — meant to be filled by hand. Direct/Repeat Guest was dropped
// (2026-10-26), Board to Read dropped (2026-10-29) — never filled in, just
// empty ruled boxes nobody used.
// Place in: src/components/FunctionPlanPrintView.jsx

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { C } from '../data/constants.js';
import { localDateStr, isIOSPrintBlocked } from '../utils/helpers.js';
import { exportPrintNodesToPdf } from '../utils/pdfExport.js';
import { SALES_DEPTS, DEPT_CONFIGS, isDefaultConfigValue } from '../data/salesConfig.js';
import { FOOD_SERVICE_TIME_GROUPS, EVENT_TIME_GROUPS, EQUIP_FIELDS, getLmsPlateInfo, calcDriversFoodTotal } from './FunctionPlanTab.jsx';
import { resolveDishDiet, getAllDishes } from '../data/recipeData.js';
import { getAltGroupOverride, MENU_PACKAGES } from '../data/menuPackages.js';
import { resolveEffectiveFunctionType } from '../lib/eventItems.js';

// Veg first, then egg, then unclassified, then non-veg. resolveDishDiet
// never guesses from the name, so an unclassified dish sits in its own
// bucket rather than being silently called veg or non-veg.
function dietRank(name) {
  var v = resolveDishDiet(name);
  return v === 'veg' ? 0 : v === 'egg' ? 1 : v === 'nonveg' ? 3 : 2;
}
// Primary order is the dish's catalogue section (Snacks before Main Course,
// etc. — dishSectionOrder maps dish name -> that section's sort_order, built
// by EventMenuBuilderView from dish_catalogue_sections); veg/non-veg only
// breaks ties within the same section. A dish with no known section (map
// missing, or no section_id) sorts after everything that has one.
function sortedByVeg(names, dishSectionOrder) {
  return (names || []).slice().sort(function(a, b){
    var sa = (dishSectionOrder && dishSectionOrder[a] != null) ? dishSectionOrder[a] : Infinity;
    var sb = (dishSectionOrder && dishSectionOrder[b] != null) ? dishSectionOrder[b] : Infinity;
    if (sa !== sb) return sa - sb;
    return dietRank(a) - dietRank(b);
  });
}

var SPICE_LABELS = {
  mild:   'Mild',
  normal: 'Normal',
  spicy:  'Spicy',
};

var SWEETNESS_LABELS = {
  less_sweet:  'Less Sweet',
  normal:      'Normal',
  extra_sweet: 'Extra Sweet',
};

var OIL_LABELS = {
  less_oil:   'Less Oil',
  normal:     'Normal',
  extra_ghee: 'Extra Ghee',
};

var DIFF_KIND_META = {
  addon:     { label: 'Add-on',    color: '#2A7A48', bg: '#E5F5EA' },
  deduction: { label: 'Deduction', color: '#A52828', bg: '#FAE5E5' },
  swap:      { label: 'Swap',      color: '#1858A5', bg: '#E5F0FA' },
};

// LMS staff id (fisc_entryby, who entered the contract) -> name.
var LMS_STAFF_NAMES = {
  3: 'Rajnish', 4: 'Aman Chibber', 5: 'Nivedita', 6: 'Harsh Sharma', 7: 'Kartik Atree',
  10: 'Tarun', 11: 'Krati Agarwal', 12: 'Himanshu Vats', 14: 'Tushita', 15: 'Dipesh',
  16: 'Medhavi', 17: 'Gaurav Arora', 18: 'Sahaj Kalra', 20: 'Ajay Chaudhary', 21: 'Ajay Chauhan',
  25: 'Anmol Oberoi', 29: 'Jitanshu Gulati', 30: 'Arjun Kumar', 34: 'Ompal Sharma', 36: 'Sudheer',
  40: 'Vindeep Kapoor', 48: 'Saloni', 49: 'Chaitanya Arora', 52: 'Pratik Agarwal', 54: 'Virendra',
  55: 'Umakant', 59: 'Rajshekhar', 60: 'Vipin Kumar', 61: 'Vinay', 63: 'Aditya Singh',
  66: 'Abhishek Srivastav',
};

// Renders one saved config value as a short human-readable line, using the
// same DEPT_CONFIGS schema ConfigsPanel edits it with (option ids -> names,
// ratio ids -> the num:den + live staff count, etc.) instead of dumping the
// raw { selected_id / items / ... } shape.
function formatConfigValue(cfg, value, pax) {
  if (value == null) return null;
  if (cfg.type === 'options' || cfg.type === 'radio') {
    var opt = (cfg.options || []).find(function(o){ return o.id === value.selected_id; });
    return opt ? opt.name : null;
  }
  if (cfg.type === 'count') {
    return value.count != null ? String(value.count) : null;
  }
  if (cfg.type === 'ratio') {
    var r = (cfg.ratios || []).find(function(x){ return x.id === value.ratio_id; });
    if (!r) return null;
    var extras = value.extras || 0;
    var count = pax ? Math.ceil(pax / r.den) * r.num + extras : null;
    return r.num + ':' + r.den + (extras ? ' +' + extras + ' extra' : '') + (count != null ? ' → ' + count + ' staff' : '');
  }
  if (cfg.type === 'multi_count') {
    var items = (value.items || []).filter(function(it){ return it.count > 0; });
    if (items.length === 0) return null;
    return items.map(function(it){
      var opt = (cfg.options || []).find(function(o){ return o.id === it.id; });
      return (opt ? opt.name : it.id) + ': ' + it.count;
    }).join(', ');
  }
  if (cfg.type === 'tags') {
    var ids = value.selected_ids || [];
    if (ids.length === 0) return null;
    return ids.map(function(id){
      var opt = (cfg.options || []).find(function(o){ return o.id === id; });
      return opt ? opt.name : id;
    }).join(', ');
  }
  return null;
}

function ordinalSuffix(n) {
  var v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  switch (n % 10) {
    case 1: return n + 'st';
    case 2: return n + 'nd';
    case 3: return n + 'rd';
    default: return n + 'th';
  }
}

// "9th Oct 2026" — used for every date printed on this sheet.
function prettyDate(dateStr) {
  if (!dateStr) return '';
  try {
    var d = new Date(dateStr + 'T00:00');
    if (isNaN(d.getTime())) return dateStr;
    return ordinalSuffix(d.getDate()) + ' ' + d.toLocaleDateString('en-US', { month: 'short' }) + ' ' + d.getFullYear();
  } catch (e) { return dateStr; }
}

// A boxed field: the filled-in value sits above a small uppercase label at
// the bottom edge of its own cell — same convention as the paper prospectus,
// where an empty cell is left as a ruled box to fill in by hand.
function FCell({ value, label, last, large, size }) {
  var valueSize = size != null ? size : (large ? 16 : 9);
  return (
    <div style={{ flex: 1, minWidth: 0, padding: "4px 10px 3px", borderRight: last ? "none" : "1px solid #000",
      display: "flex", flexDirection: "column" }}>
      <div style={{ fontSize: valueSize, fontWeight: large ? 700 : 600, wordBreak: "break-word" }}>{value || ' '}</div>
      <div style={{ fontSize: 5, fontWeight: 700, letterSpacing: ".5px", color: "#555", marginTop: 1 }}>{label}</div>
    </div>
  );
}

function FRow({ children, thick }) {
  return <div style={{ display: "flex", borderBottom: thick ? "2px solid #000" : "1px solid #000" }}>{children}</div>;
}

function SubHead({ children, tight }) {
  // breakAfter, not breakInside on the whole block below it: a department's
  // dish list can run to 20+ lines, easily taller than a full page's
  // remaining room, and forcing that entire block to stay together just
  // pushed it wholesale onto the next page — the exact "why is the menu on
  // page 2 while everything else sits on an almost-empty page 1" bug. This
  // only keeps the heading itself from being stranded alone at a page's
  // bottom edge; the list under it is free to split wherever it naturally
  // runs out of room.
  // `tight` -- the F&B/Banquet Info column's grouped headings (Food
  // Preference, Timings, ...) sat too far from their own first line; the
  // Customized Menu column's dept headings keep the roomier default. The
  // gap to the PREVIOUS group's last line (marginTop) isn't part of that --
  // it got widened back out separately after the two shrank together made
  // one section run straight into the next (e.g. "Community" into "Timings").
  return <div style={{ fontSize: 10.5, fontWeight: 700, marginTop: 10, marginBottom: tight ? 1 : 4, breakAfter: "avoid" }}>{children}</div>;
}

// A catalogue section's name (Dish Library > Sections tab), printed as a
// lighter sub-heading under the department heading — e.g. "Pass Around
// Snacks" / "Indian Main Course" grouping the dishes under Kitchen. Only
// used on the no-package (custom menu) branch, where there's no package
// section name to group by instead.
function SectionSubHead({ children }) {
  return <div style={{ fontSize: 9, fontWeight: 700, fontStyle: "italic", color: "#555", marginTop: 8, marginBottom: 2, breakAfter: "avoid" }}>{children}</div>;
}

// `changed` -- a bright highlighter background, distinct from the existing
// green/red add-remove text colors, for anything that's different now from
// what a head chef last acknowledged (FunctionPlanPrintView's ackSnap diff).
// WebkitPrintColorAdjust/printColorAdjust: "exact" forces it to actually
// show up printed, same reasoning as the guest-preference highlight.
var CHANGED_HILITE = { background: "#FFE066", borderRadius: 3, paddingLeft: 4, paddingRight: 4, WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" };

function Bullet({ children, dot, changed }) {
  var hilite = changed ? CHANGED_HILITE : null;
  if (dot === false) {
    return <div style={{ fontSize: 10.5, padding: "2px 0", ...hilite }}>{children}</div>;
  }
  return <div style={{ fontSize: 10.5, padding: "2px 0 2px 14px", position: "relative", ...hilite }}>
    <span style={{ position: "absolute", left: 0 }}>•</span>{children}
  </div>;
}

export function FunctionPlanPrintView({ event, fp, itemsByDept, dishSectionOrder, dishSectionName, dishSectionId, dishPrintPlacements, packageName, menuDiffByDept, configsByDept, outsourcedSet, currentUser, onAckChef, onClose, T2 }) {
  var [acking, setAcking] = useState(false);
  function handleAck() {
    if (!onAckChef || acking) return;
    setAcking(true);
    // fpSnapshotMap/currentDishNames are built further down this same
    // render, in lockstep with the bullets/menu they describe -- by the
    // time this actually runs (a click, always after render), they hold
    // exactly what's on screen right now.
    var snapshot = { fp: fpSnapshotMap, dishNames: Array.from(currentDishNames), dishPlacement: currentDishPlacement };
    Promise.resolve(onAckChef(snapshot)).finally(function(){ setAcking(false); });
  }
  // Shared with both "Print → Save as PDF"'s filename suggestion (via
  // document.title, below) and the iOS PDF-download fallback's own filename
  // — the fallback below only matters for that second use (a download needs
  // SOME filename; document.title is left alone when this is empty, same as
  // before).
  var pdfNameParts = [event && event.guest, event && event.date, event && event.type,
    (event && event.pax != null) ? (event.pax + 'pax') : null, 'FP'].filter(Boolean)
    .join('_').replace(/[\\/:*?"<>|]/g, '-').trim();
  var pdfFileBase = pdfNameParts || 'function-plan';

  // Browsers suggest document.title as the filename for "Print → Save as PDF",
  // so this is the one lever that controls what the chef/sales actually sees
  // in that Save dialog — set it for as long as this view is on screen, then
  // put the tab's real title back.
  useEffect(function(){
    var prevTitle = document.title;
    if (pdfNameParts) document.title = pdfNameParts;
    return function(){ document.title = prevTitle; };
  // eslint-disable-next-line
  }, []);

  // iOS running the app as an installed Home Screen app can't use
  // window.print() at all — falls back to generating a PDF client-side and
  // handing it to the user instead (see isIOSPrintBlocked's own comment).
  var [pdfBusy, setPdfBusy] = useState(false);
  function handlePrintClick() {
    if (!isIOSPrintBlocked()) { window.print(); return; }
    var node = document.querySelector('.fp-print-root .fp-pdf-content');
    if (!node) return;
    setPdfBusy(true);
    exportPrintNodesToPdf([node], { filename: pdfFileBase + '.pdf', orientation: 'portrait' })
      .catch(function () { alert(T2("Couldn't generate the PDF. Please try again.")); })
      .then(function () { setPdfBusy(false); });
  }

  // ── Right-column bullets, grouped the same way FunctionPlanTab.jsx's own
  // panels group these fields (Food Preference, Timings, Room Info, Equipment
  // Add-ons, Drivers Food, Extra Plate Info, After Party) -- a flat list used
  // to read as one undifferentiated pile with no sense of which form section
  // a line actually came from.
  var bulletGroups = [];
  function pushGroup(heading, items) {
    if (items.length) bulletGroups.push({ heading: heading, items: items });
  }
  // getLmsPlateInfo only needs `event`, not `fp` -- computed up front so its
  // group can land between Drivers Food and After Party (the form's own
  // panel order) and still show even before any FP row exists.
  var lmsPlate = getLmsPlateInfo(event);

  // ── Highlight-since-acknowledged: once a head chef has acknowledged this
  // FP, chef_ack_snapshot is exactly what FunctionPlanPrintView rendered at
  // that moment -- {fp: {key: diffVal}, dishNames: [...]}. Anything that's
  // different NOW (a menu dish, an F&B/banquet info line, a timing,
  // anything printed) gets a bright highlight distinct from the existing
  // add/remove green/red, so the chef can tell at a glance what changed
  // since they last looked instead of re-reading the whole sheet. No
  // snapshot (never acknowledged) means nothing is flagged -- there's no
  // "since" yet. fpSnapshotMap is built fresh below, in lockstep with the
  // bullets themselves, and doubles as the payload a fresh Acknowledge saves.
  var ackSnap = (fp && fp.chef_ack_by && fp.chef_ack_snapshot) ? fp.chef_ack_snapshot : null;
  var ackSnapFp = (ackSnap && ackSnap.fp) || {};
  var ackSnapDishes = new Set((ackSnap && ackSnap.dishNames) || []);
  // Caught by a Fable audit ("ack snapshot ignores section tags"): the
  // snapshot used to record only WHICH dishes were on the menu at ack time,
  // not WHERE each one printed (its dept + catalogue-section id). A
  // dish re-tagged to a different section/dept since ack — same name, same
  // overall dish set, just moved on the printed sheet — was invisible to
  // both dishChanged (no per-dish highlight) and hasChangesSinceAck (no
  // "Changed since" banner), even though the sheet the chef is looking at
  // now genuinely differs from what they acknowledged. ackSnapPlacement is
  // only present on a snapshot taken AFTER this fix (an older ack's snapshot
  // has no `dishPlacement` field at all) — `name in ackSnapPlacement` is
  // false for every name on an old snapshot, so this never produces a false
  // positive against pre-existing acks; it just doesn't retroactively catch
  // re-tagging they predate, same as any other new diff dimension would.
  var ackSnapPlacement = (ackSnap && ackSnap.dishPlacement) || {};
  var currentDishNames = new Set();
  // A dish can now legitimately appear in 2+ of itemsByDept's own dept
  // buckets at once (real placements in 2+ departments — e.g. "Mineral
  // Water 250ml", kit + bev). Collect every (dept, section) signature the
  // dish has, not just the last one this loop happens to visit — a plain
  // last-write-wins object (the original shape here) silently dropped every
  // placement but one, deterministically favoring whichever dept iterates
  // last, so a later change to the OTHER placement never invalidated the
  // chef's ack. Caught by adversarial review alongside the itemsByDept
  // multi-dept fix that made this reachable.
  var currentDishPlacementParts = {};
  Object.keys(itemsByDept || {}).forEach(function(d){ (itemsByDept[d] || []).forEach(function(n){
    currentDishNames.add(n);
    // Keyed by the section's own id (dishSectionId, falling back to its
    // display NAME only if the id prop is somehow missing), not the display
    // name alone — two distinct catalogue sections can share a name (the
    // Sections editor doesn't enforce uniqueness), and a dish re-tagged
    // between two same-named sections would otherwise produce an identical
    // signature and silently miss the re-tag this check exists to catch.
    var sid = dishSectionId && (n in dishSectionId) ? dishSectionId[n] : undefined;
    var part = d + '|' + (sid !== undefined ? String(sid) : ((dishSectionName && dishSectionName[n]) || 'Extras'));
    (currentDishPlacementParts[n] = currentDishPlacementParts[n] || []).push(part);
  }); });
  var currentDishPlacement = {};
  Object.keys(currentDishPlacementParts).forEach(function(n){
    // Sorted so the combined signature doesn't depend on which dept
    // happened to iterate first — only on the actual SET of placements.
    currentDishPlacement[n] = currentDishPlacementParts[n].slice().sort().join(';');
  });
  // Dishes carrying a non-empty alt_group tag (baseline dishes_master.alt_group,
  // overridden per-package via menu_package_alt_group_overrides — same
  // resolution MenuBuilderPreview.jsx's own altGroupLabel uses) are "either/or"
  // choices (e.g. Jeera Rice / Steam Rice, Sarson Ka Saag / Aloo Methi) — by
  // request, these print under their own "Options" heading instead of
  // scattered into their normal catalogue section. Scoped to just the dishes
  // actually on THIS event's FP (currentDishNames), not the whole catalogue —
  // a tag only one of them carries here isn't a real choice on this sheet,
  // even if more dishes share it elsewhere in the library.
  //
  // This used to also require a SECOND currently-selected dish sharing the
  // same tag (a visible swap pair, one "+" one "-") before treating either
  // one as an Options dish — correct for a package-default SWAP (both sides
  // print), but wrong for an add-on pick: the Menu Builder's own either-or
  // picker (MenuBuilderView.jsx's altGroups) already resolves the choice
  // between e.g. Jeera Rice/Steam Rice down to just the one picked dish, so
  // the unpicked sibling is never on the menu at all to pair against — every
  // one of these printed as a plain dish in its normal section instead of
  // under Options. Caught by the user testing "Luxury Veg": every add-on
  // dish shown (Jeera Rice, Palak Saag, Gajar ka Halwa, Citrus Iced Tea,
  // Doodh Ki Kadhai Live) DOES carry a real per-package alt_group override,
  // just with no sibling also on this particular menu. A dish being tagged
  // at all is enough to say "this was picked from a named set of
  // alternatives" — worth flagging on its own, not only when both sides of
  // a swap happen to be visible.
  var altGroupOf = (function(){
    var out = {};
    getAllDishes({ includeInactive: true }).forEach(function(d){
      if (!currentDishNames.has(d.dish_name)) return;
      var ov = packageName ? getAltGroupOverride(packageName, d.dish_name) : undefined;
      var tag = ov === undefined ? (d.alt_group || '') : ov;
      if (!tag) return;
      out[d.dish_name] = tag;
    });
    return out;
  })();
  // altGroupOf dishes used to print under their own department's "Options"
  // sub-heading -- fine for a swap entirely within one dept, but a kitchen
  // either/or and a beverage either/or then showed as two SEPARATE "Options"
  // headings, one buried in each dept's own block, instead of reading as one
  // list of the choices made on this FP. By request, pull every
  // Kitchen/Beverage/Bakery alt_group dish out of its dept's own list and
  // print them together, once, ahead of the per-dept blocks below -- Fruits/
  // Service/Crockery/Transport are left on the old per-dept behavior (no
  // alt_group dish has ever come from one of those depts in practice, and
  // scoping the merge keeps this a narrow, request-matched change).
  var OPTIONS_DEPT_IDS = ['kit', 'bev', 'bak'];
  var optionEntries = (function(){
    var out = [];
    // A dish can now legitimately sit in 2+ of these three depts' own
    // buckets at once (real placements in 2+ departments) — without this
    // guard, it pushed one Options entry PER dept it appeared in, printing
    // the exact same either-or choice twice. Caught by adversarial review
    // alongside the itemsByDept multi-dept fix that made this reachable.
    var pushed = {};
    if (packageName) {
      OPTIONS_DEPT_IDS.forEach(function(deptId){
        var diff = menuDiffByDept && menuDiffByDept[deptId];
        if (!diff) return;
        // diff.added entries are {name, catId} pairs in placements mode (see
        // menuDiffByDept, EventMenuBuilderView.jsx) — only the name matters
        // here. diff.removed stays plain dish-name strings either way
        // (placements mode never populates it; the pre-rebuild branch does).
        (diff.added || []).forEach(function(a){ var n = a && a.name != null ? a.name : a; if (altGroupOf[n] && !pushed[n]) { pushed[n] = true; out.push({ name: n, sign: '+' }); } });
        (diff.removed || []).forEach(function(n){ if (altGroupOf[n] && !pushed[n]) { pushed[n] = true; out.push({ name: n, sign: '-' }); } });
      });
    } else {
      OPTIONS_DEPT_IDS.forEach(function(deptId){
        ((itemsByDept && itemsByDept[deptId]) || []).forEach(function(n){ if (altGroupOf[n] && !pushed[n]) { pushed[n] = true; out.push({ name: n, sign: null }); } });
      });
    }
    return out;
  })();
  var optionSignByName = {};
  optionEntries.forEach(function(e){ optionSignByName[e.name] = e.sign; });
  var optionNamesSorted = sortedByVeg(optionEntries.map(function(e){ return e.name; }), dishSectionOrder);
  // Every either-or tag this package can offer, together with every dish
  // name (catalogue-wide, not just currentDishNames) carrying it — used only
  // to catch a group where NEITHER side was ever picked, so it still prints
  // as its own "− " line under Options instead of silently not appearing at
  // all (optionEntries above can only ever list a dish that IS on this FP,
  // so an unresolved pair never reaches it). Same 2+-members-share-the-tag
  // rule useMenuItemGrouping.js's own altGroupsByDept uses to decide "is
  // this a real either-or" at all. By request, alongside the Menu Builder's
  // own one-way-latch fix for the same either-or mechanism.
  var unresolvedAltGroups = (function(){
    if (!packageName) return [];
    var pkgDishes = MENU_PACKAGES[packageName] || [];
    var pkgDishSet = {}; pkgDishes.forEach(function(n){ pkgDishSet[n] = true; });
    var byTag = {};
    getAllDishes({ includeInactive: true }).forEach(function(d){
      if (!pkgDishSet[d.dish_name]) return;
      var ov = getAltGroupOverride(packageName, d.dish_name);
      var tag = ov === undefined ? (d.alt_group || '') : ov;
      if (!tag) return;
      (byTag[tag] = byTag[tag] || []).push(d.dish_name);
    });
    var out = [];
    Object.keys(byTag).sort().forEach(function(tag){
      var names = byTag[tag];
      if (names.length < 2) return; // nobody else shares the tag — not a real either-or
      if (names.some(function(n){ return currentDishNames.has(n); })) return; // resolved — one side IS on this FP
      out.push({ tag: tag, label: names.slice().sort().join(' / ') });
    });
    return out;
  })();
  var optionsBlock = (optionEntries.length === 0 && unresolvedAltGroups.length === 0) ? null : (
    <div>
      <SubHead>{T2('Options')}</SubHead>
      {optionNamesSorted.map(function(n){
        var sign = optionSignByName[n];
        return (
          <Bullet key={'opt-' + n} dot={!packageName} changed={dishChanged(n)}>
            {sign === '+'
              ? <span style={{ color: "#1C7A3D", fontWeight: 700 }}>+ {n}{outTag(n)}</span>
              : sign === '-'
              ? <span style={{ color: "#B3281F", fontWeight: 700 }}>− {n}</span>
              : <span>{n}{outTag(n)}</span>}
          </Bullet>
        );
      })}
      {unresolvedAltGroups.map(function(g){
        return (
          <Bullet key={'opt-none-' + g.tag} dot={!packageName}>
            <span style={{ color: "#B3281F", fontWeight: 700 }}>− {g.label}</span>
          </Bullet>
        );
      })}
    </div>
  );
  // Expands an already-sorted dish-name list into one entry per (dish,
  // heading) pair — most dishes have exactly one placement (dishPrintPlacements
  // falls back to the single effective section for those, byte-identical to
  // before); a genuine multi-section tag produces 2+ entries for the SAME
  // dish name, one per heading it should print under (see
  // EventMenuBuilderView.jsx's dishPrintPlacements for why). Re-sorted by
  // each entry's own section order afterward — Array.sort is stable in every
  // browser this app targets, so entries sharing one order keep their
  // incoming relative order (the diet/name ordering sortedByVeg already
  // applied). Options dishes are pinned to the very front (order -1,
  // beating any real section order) regardless of this re-sort.
  // deptId: this dish is printing inside ONE specific department's own block
  // (the caller already knows which — e.g. menuDiffByDept[deptId]'s own
  // "added" list) — but dishPrintPlacements[n] holds EVERY real placement
  // this dish has, across every department it spans (a dish can now be
  // genuinely placed in 2+ departments at once, e.g. "Steam Rice" under both
  // a kitchen section and a Beverages one). Without filtering to just this
  // dept's own placement(s), expanding inside the WRONG department's block
  // pulled in every placement regardless of which department it actually
  // belongs to: a kit+bev dish's Kitchen-side section heading printed
  // nested under the Beverage block too, and vice versa. Reported against a
  // real event. Falls back to the UNFILTERED list if filtering would leave
  // nothing (an older/undated entry with no `dept` field, or a genuine gap)
  // rather than silently dropping the dish from this block entirely.
  function expandPlacements(names, deptId) {
    var flat = [];
    names.forEach(function(n){
      var placements = (dishPrintPlacements && dishPrintPlacements[n]) || [{ name: (dishSectionName && dishSectionName[n]) || 'Extras', order: (dishSectionOrder && dishSectionOrder[n] != null) ? dishSectionOrder[n] : Infinity }];
      var scoped = deptId ? placements.filter(function(p){ return p.dept === deptId; }) : placements;
      if (deptId && scoped.length === 0) scoped = placements;
      scoped.forEach(function(p){ flat.push({ name: n, sectionName: p.name, order: altGroupOf[n] ? -1 : p.order }); });
    });
    flat.sort(function(a, b){ return a.order - b.order; });
    return flat;
  }
  // Groups an already order-sorted flat entry list by its own resolved
  // section NAME into one bucket per name, instead of only merging
  // consecutive runs of the same name — a "+added"/"-removed" diff (the
  // Swap/Add-on/Deduction dept blocks) builds its flat list by concatenating
  // the whole added list then the whole removed list before sorting by
  // order, so a section with BOTH an addition and a removal can land in two
  // separate, non-adjacent spots (an added dish's order comes from its real
  // current placement row; a removed dish's comes from the package's own
  // static baseline position for that dish — these aren't always identical
  // even for dishes nominally in "the same" section) — printing the exact
  // same section heading twice with other sections' entries sandwiched in
  // between, reading as if it changed twice instead of once. Reported by
  // the user with a screenshot: "Chaat Station" and "Signature Dishes &
  // Curries" each appeared as two separate headings under one dept.
  // Groups preserve each entry's pre-sort relative order (first occurrence
  // of a name sets the group's own sort position), so a section's own
  // internal dish ordering is untouched — only the heading is deduplicated.
  function groupFlatEntriesBySection(flatEntries) {
    var order = [];
    var bySec = {};
    flatEntries.forEach(function(entry){
      var sec = altGroupOf[entry.name] ? T2('Options') : entry.sectionName;
      var g = bySec[sec];
      if (!g) { g = bySec[sec] = { sec: sec, entries: [] }; order.push(sec); }
      g.entries.push(entry);
    });
    return order.map(function(sec){ return bySec[sec]; });
  }
  function dishChanged(name) {
    if (!ackSnap) return false;
    if (ackSnapDishes.has(name) !== currentDishNames.has(name)) return true;
    if (currentDishNames.has(name) && (name in ackSnapPlacement)) {
      return ackSnapPlacement[name] !== currentDishPlacement[name];
    }
    return false;
  }
  // Fable audit item #12 ("outsourced dishes aren't marked on the FP"): a
  // dish toggled "outsourced" (vendor-supplied, events.outsourced_dishes)
  // used to print exactly like any in-house dish, with nothing telling the
  // kitchen it isn't theirs to prep. Only tags a dish that's actually ON the
  // menu right now — a removed ("−") diff line is gone either way, so
  // marking it outsourced would be noise, not information.
  function outTag(name) {
    // hasOwnProperty, not a bare outsourcedSet[name] lookup -- dish names are
    // free text in the Dish Library, and a dish literally named "constructor"/
    // "toString"/"__proto__" would otherwise resolve through Object.prototype's
    // own chain to a truthy inherited value, falsely printing "(Outsourced)"
    // for a dish that was never toggled outsourced. Caught by adversarial review.
    return (outsourcedSet && Object.prototype.hasOwnProperty.call(outsourcedSet, name))
      ? <span style={{ fontWeight: 400, fontStyle: "italic", color: "#555" }}> ({T2("Outsourced")})</span>
      : null;
  }
  // outTag() above only ever prints next to a dish that's already being
  // printed as its own bullet -- fine for the no-package branch (every
  // selected dish gets its own bullet, under every section it's placed in)
  // but NOT for the package branch just below: that one only prints DIFFS
  // from the package baseline (added/removed/new-section dishes), so an
  // outsourced dish that's simply part of the unchanged package menu never
  // gets a bullet at all, and the outsourced flag on it is invisible to the
  // kitchen -- reported: toggling a package dish outsourced didn't show up
  // anywhere on a from-package FP. This standalone block lists every
  // currently-selected outsourced dish regardless of diff status, each with
  // EVERY section it's placed in (dishPrintPlacements already carries every
  // placement, same source outTag's own per-section bullets use), so a
  // multi-section dish reads as outsourced everywhere it appears, not just
  // wherever it happened to also be a swap.
  // A dish that's BOTH outsourced AND a genuine swap/add-on already gets its
  // own "+ Dish (Outsourced)" bullet from the diff loop below (outTag runs
  // there too) — these two sets keep this block from printing that same
  // dish/placement a second time right above it. Split by granularity on
  // purpose: a catId-pinned addition (the only shape this print's one real
  // caller ever supplies, per the diff-render's own comment below) only
  // prints ONE specific placement as "+", so only THAT section is excluded
  // here (addedSectionKeySet) — a dish added in one department while still
  // sitting, unchanged, in another must still show that other placement as
  // outsourced. The whole-name exclusion (addedNameSet) is only for the
  // two shapes that print EVERY current placement as "+" already (the
  // legacy non-catId added-names path, unreachable from today's one caller
  // but kept for parity, and an Options/alt-group swap, which isn't a real
  // catalogue section to begin with).
  var addedSectionKeySet = {};
  var addedNameSet = (function(){
    var s = {};
    Object.keys(menuDiffByDept || {}).forEach(function(deptId){
      var diff = menuDiffByDept[deptId];
      if (!diff) return;
      (diff.added || []).forEach(function(a){
        if (a && typeof a === 'object' && a.catId) {
          // Same lookup the diff-render itself uses to resolve a pinned
          // addition to its one real placement — see "Each genuinely-pinned
          // addition resolves to its OWN one placement" below.
          var placementsForDish = (dishPrintPlacements && dishPrintPlacements[a.name]) || [];
          var match = null;
          for (var pi = 0; pi < placementsForDish.length; pi++) { if (placementsForDish[pi].catId === a.catId) { match = placementsForDish[pi]; break; } }
          // 'Extras' stays the raw, untranslated fallback key here (matching
          // expandPlacements' and dishPrintPlacements' own internal fallback
          // below) — translating it here would silently break the match
          // against outsourcedBlock's own fallback key under a non-English
          // UI, letting an already-shown dish print a second time.
          addedSectionKeySet[a.name + '::' + ((match && match.name) || 'Extras')] = true;
        } else {
          var n = a && typeof a === 'object' ? a.name : a;
          if (n) s[n] = true;
        }
      });
      (diff.newSections || []).forEach(function(sec){ (sec.dishes || []).forEach(function(n){ if (n) addedSectionKeySet[n + '::' + sec.name] = true; }); });
    });
    optionEntries.forEach(function(e){ if (e.sign === '+') s[e.name] = true; });
    return s;
  })();
  var outsourcedBlock = (function(){
    if (!outsourcedSet) return null;
    var names = Object.keys(outsourcedSet).filter(function(n){ return currentDishNames.has(n) && !addedNameSet[n]; });
    if (names.length === 0) return null;
    var rows = [];
    sortedByVeg(names, dishSectionOrder).forEach(function(n){
      var placements = (dishPrintPlacements && dishPrintPlacements[n]) || [];
      // Raw 'Extras' here too (not T2(...)) — this is the same internal
      // fallback key addedSectionKeySet was built with above; translate only
      // where it's actually displayed, right below.
      var secNames = placements.length ? placements.map(function(p){ return p.name; }) : [(dishSectionName && dishSectionName[n]) || 'Extras'];
      var seen = {}; var uniqueSecs = [];
      secNames.forEach(function(s){ if (!seen[s] && !addedSectionKeySet[n + '::' + s]) { seen[s] = true; uniqueSecs.push(s); } });
      // Every one of this dish's current placements is already shown (and
      // tagged outsourced) by the diff loop itself — nothing left to add.
      if (uniqueSecs.length === 0) return;
      var displaySecs = uniqueSecs.map(function(s){ return s === 'Extras' ? T2('Extras') : s; });
      rows.push(
        <Bullet key={"out-" + n} dot={false} changed={dishChanged(n)}>
          <span style={{ fontStyle: "italic", color: "#555" }}>{n} — {displaySecs.join(", ")}</span>
        </Bullet>
      );
    });
    if (rows.length === 0) return null;
    return (
      <div>
        <SubHead>{T2("Outsourced (Vendor-Supplied)")}</SubHead>
        {rows}
      </div>
    );
  })();
  var fpSnapshotMap = {};
  function fieldChanged(key, diffVal) {
    fpSnapshotMap[key] = diffVal;
    if (!ackSnap) return false;
    return !(key in ackSnapFp) || ackSnapFp[key] !== diffVal;
  }
  function plainItem(key, text) {
    return { changed: fieldChanged(key, text), node: text };
  }

  if (fp) {
    var foodPrefItems = [];
    // Printers (and PDF export) drop background colors by default unless the
    // browser's own "Background graphics" print option is on — WebkitPrintColorAdjust
    // / printColorAdjust: "exact" forces this highlight to actually show up on
    // the printed page regardless of that checkbox, not just in the on-screen preview.
    if (fp.guest_preference) foodPrefItems.push({
      changed: fieldChanged('guest_preference', fp.guest_preference),
      node: <span>Guest preference — <span style={{ background: "#CFE8FF", padding: "1px 3px", borderRadius: 2, whiteSpace: "pre-wrap", WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>{fp.guest_preference}</span></span>
    });
    if (fp.spice_tolerance && SPICE_LABELS[fp.spice_tolerance]) foodPrefItems.push(plainItem('spice_tolerance', 'Spice level: ' + SPICE_LABELS[fp.spice_tolerance]));
    if (fp.sweetness_tolerance && SWEETNESS_LABELS[fp.sweetness_tolerance]) foodPrefItems.push(plainItem('sweetness_tolerance', 'Sweetness level: ' + SWEETNESS_LABELS[fp.sweetness_tolerance]));
    if (fp.oil_preference && OIL_LABELS[fp.oil_preference]) foodPrefItems.push(plainItem('oil_preference', 'Oil preference: ' + OIL_LABELS[fp.oil_preference]));
    if (fp.guest_community) foodPrefItems.push(plainItem('guest_community', 'Community: ' + fp.guest_community));
    if (fp.corkage_price != null) foodPrefItems.push(plainItem('corkage', 'Corkage: ₹' + fp.corkage_price + (fp.corkage_details ? ' — ' + fp.corkage_details : '') + (fp.corkage_liquor ? ' (liquor being served)' : '')));
    else if (fp.corkage_liquor) foodPrefItems.push(plainItem('corkage', 'Liquor being served'));
    pushGroup('Food Preference', foodPrefItems);

    // Not every one of these is a START time -- "Wind-up"/"Chaat end"/
    // "Snacks end"/"Live end"/"Valet end" are all end-of-something times, so
    // a blanket " start time @ " suffix was wrong for them (and redundant
    // for "Function start"). Just the label and the time.
    // Grouped start/end pairs (Chaat, Snacks, Live, Valet) print as one
    // bullet — "Chaat @ 07:30 PM – 11:00 PM" — instead of two separate
    // lines, same pairing the Timings panel itself edits side by side.
    function timingItemsFor(groups) {
      var items = [];
      groups.forEach(function(g){
        var startVal = fp[g.start];
        var endVal = g.end ? fp[g.end] : null;
        if (!startVal && !endVal) return;
        var text = (startVal && endVal) ? (T2(g.label) + ' @ ' + startVal + ' – ' + endVal) : (T2(g.label) + ' @ ' + (startVal || endVal));
        items.push(plainItem('timing:' + g.start, text));
      });
      return items;
    }
    pushGroup('Food Service Timings', timingItemsFor(FOOD_SERVICE_TIME_GROUPS));
    pushGroup('Event Timings', timingItemsFor(EVENT_TIME_GROUPS));

    var roomItems = [];
    if (fp.room_info_enabled) {
      var roomParts = [];
      if (fp.room_check_in) roomParts.push('check-in ' + fp.room_check_in);
      if (fp.room_check_out) roomParts.push('check-out ' + fp.room_check_out);
      if (fp.room_count != null) roomParts.push(fp.room_count + ' room(s)');
      if (roomParts.length) roomItems.push(plainItem('room_info', 'Rooms — ' + roomParts.join(', ')));
    }
    pushGroup('Room Info', roomItems);

    var equipItems = [];
    EQUIP_FIELDS.filter(function(f){ return fp[f.id + '_enabled']; }).forEach(function(f){
      var count = fp[f.id + '_count']; var price = fp[f.id + '_price'];
      var text = T2(f.label) + (count != null ? ': ' + count : '') + (price != null ? ' @ ₹' + price : '');
      equipItems.push(plainItem('equip:' + f.id, text));
    });
    pushGroup('Equipment Add-ons', equipItems);

    var driversItems = [];
    if (fp.drivers_food_required) {
      var dfParts = [];
      if (fp.drivers_food_count != null) dfParts.push(fp.drivers_food_count + ' pax');
      if (fp.drivers_food_foc) {
        dfParts.push('FOC');
      } else {
        var dfTotal = calcDriversFoodTotal(fp.drivers_food_count, fp.drivers_food_total_override);
        if (dfTotal != null) dfParts.push('total ₹' + dfTotal.toLocaleString('en-IN'));
      }
      driversItems.push(plainItem('drivers_food', 'Drivers food' + (dfParts.length ? ' — ' + dfParts.join(', ') : '')));
    }
    pushGroup('Drivers Food', driversItems);

    if (fp.assembly_enabled) {
      var asmParts = [];
      if (fp.assembly_pax != null) asmParts.push(fp.assembly_pax + ' pax');
      if (fp.assembly_time) asmParts.push('start ' + fp.assembly_time);
      pushGroup('Assembly', [plainItem('assembly', 'Assembly' + (asmParts.length ? ' — ' + asmParts.join(', ') : ''))]);
    }
  }

  var lmsPlateItems = [];
  if (lmsPlate) {
    if (lmsPlate.comp != null) lmsPlateItems.push(plainItem('extra_plate_comp', 'Complimentary plates: ' + lmsPlate.comp));
    if (lmsPlate.rateFull != null) lmsPlateItems.push(plainItem('extra_plate_rate', 'Extra plate @ ₹' + lmsPlate.rateFull.toLocaleString('en-IN') + ' per plate'));
  }
  pushGroup('Extra Plate Info', lmsPlateItems);

  if (fp && fp.after_party_enabled) {
    var apParts = [];
    if (fp.after_party_pax != null) apParts.push(fp.after_party_pax + ' pax');
    if (fp.after_party_start_time) apParts.push('start ' + fp.after_party_start_time);
    if (fp.after_party_windup_time) apParts.push('wind-up ' + fp.after_party_windup_time);
    pushGroup('After Party', [plainItem('after_party', 'After party' + (apParts.length ? ' — ' + apParts.join(', ') : ''))]);
  }

  if (fp && fp.bhaat_function_enabled) {
    var bfParts = [];
    if (fp.bhaat_function_pax != null) bfParts.push(fp.bhaat_function_pax + ' pax');
    if (fp.bhaat_function_start_time) bfParts.push('start ' + fp.bhaat_function_start_time);
    if (fp.bhaat_function_end_time) bfParts.push('end ' + fp.bhaat_function_end_time);
    pushGroup('Bhaat Function', [plainItem('bhaat_function', 'Bhaat function' + (bfParts.length ? ' — ' + bfParts.join(', ') : ''))]);
  }

  var functionTypeLabel = resolveEffectiveFunctionType(event);
  var lmsRaw = event.lms_raw || null;
  // sales_person_name (resolved at lms-sync time via LMS's get_user_list, see
  // LMS_USER_LIST_API.md) is preferred once it's populated — it covers BOTH
  // venue and catering contracts; LMS_STAFF_NAMES below only ever covered
  // fisc_entryby (venue). Kept as a fallback for any row synced before the
  // backfill migration ran, or while sales_person_name is still null (e.g.
  // the id has no match in this run's LMS user list). Safe to delete
  // LMS_STAFF_NAMES once every id in it resolves to the same person via
  // sales_person_name (see Phase 1's verification gate).
  var mgrName = (event.sales_person_name) || (lmsRaw ? LMS_STAFF_NAMES[Number(lmsRaw.fisc_entryby)] : null);
  // address1 from LMS is the specific lawn/hall within the venue property
  // (e.g. "EMERALD LAWN + GLASS HOUSE" at "Manaktala Farm") — not captured
  // anywhere else in this app, so it only ever shows up on the FP print.
  var subVenue = (lmsRaw && lmsRaw.address1 && lmsRaw.address1.trim()) || '';
  // Session (Lunch/Dinner/Sundowner/...) — a venue contract's row names it
  // fiscd_session, a catering contract's chcd_session; never both on the
  // same row, so either lookup is safe.
  var sessionLabel = (lmsRaw && (lmsRaw.fiscd_session || lmsRaw.chcd_session)) || '';

  // Outdoor Catering functions carry their venue separately (events.odc_location
  // / odc_address, set by lms-sync's transformCateringContract) since event.venue
  // is just the literal "Outdoor Catering (ODC)" label for these — not the
  // actual place the function is happening, which the kitchen/ops team needs.
  // Goes in the header's own ADDRESS cell (full location + street address),
  // not a separate bullet — "where's the address" should be answered by the
  // field literally labelled ADDRESS, not a line buried in the F&B column.
  var addressValue = (event.odc_location || event.odc_address)
    ? [event.odc_location, event.odc_address].filter(Boolean).join(' — ')
    : (event.venue || '');
  var deptConfigItems = [];
  SALES_DEPTS.forEach(function(d){
    var deptDefs = DEPT_CONFIGS[d.id] || [];
    var deptValues = (configsByDept && configsByDept[d.id]) || {};
    deptDefs.forEach(function(cfg){
      // ConfigsPanel auto-fills every single-choice config (options/radio/
      // ratio) to its "Standard" tier the moment that dept's tab is opened,
      // even if nobody actually chose anything — printing that baseline here
      // made it look like sales had configured every dept on every FP. Only
      // call one out once it's actually been moved off the standard tier.
      if (isDefaultConfigValue(cfg, deptValues[cfg.key])) return;
      var val = formatConfigValue(cfg, deptValues[cfg.key], event.pax);
      if (val) deptConfigItems.push(plainItem('config:' + d.id + ':' + cfg.key, d.name + ' — ' + cfg.label + ': ' + val));
    });
  });
  pushGroup('Department Configs', deptConfigItems);

  // Layout Information lives outside bulletGroups (its own block, with an
  // optional image) but still needs to register in fpSnapshotMap / flag a
  // change the same way every other line does.
  var layoutHasData = !!(fp && ((fp.layout_info && fp.layout_info.trim()) || fp.layout_image_url));
  var layoutChanged = layoutHasData ? fieldChanged('layout_info', (fp.layout_info || '') + '|' + (fp.layout_image_url || '')) : false;

  // Whether there's anything new to show the chef since their last
  // acknowledgement -- drives both the highlight legend and whether the
  // Acknowledge button reappears (re-acknowledging clears every highlight
  // by overwriting the snapshot with the current one).
  var hasChangesSinceAck = false;
  if (ackSnap) {
    // Same-size, same-names is not the same as same-PLACEMENT — a dish
    // re-tagged to a different section/dept since ack keeps the overall
    // dish set identical, so this must also check each dish's placement,
    // not just that the set of names matches (see dishChanged's own
    // comment above for why ackSnapPlacement is safe against old snapshots).
    var dishesEqual = ackSnapDishes.size === currentDishNames.size &&
      Array.from(currentDishNames).every(function(dn){
        return ackSnapDishes.has(dn) && (!(dn in ackSnapPlacement) || ackSnapPlacement[dn] === currentDishPlacement[dn]);
      });
    if (!dishesEqual) hasChangesSinceAck = true;
    else {
      var allKeys = Object.keys(fpSnapshotMap).concat(Object.keys(ackSnapFp));
      hasChangesSinceAck = allKeys.some(function(k){ return fpSnapshotMap[k] !== ackSnapFp[k]; });
    }
  }

  var attnChefLines = [fp && fp.service_notes, fp && fp.general_notes]
    .filter(Boolean).join('\n').split('\n').map(function(s){ return s.trim(); }).filter(Boolean);

  // Dept block order on the printed menu used to be the fixed app-wide
  // SALES_DEPTS sequence (Kitchen, Beverage, Bakery, Fruits, ...) — but the
  // Dish Library's Sections tab is now one combined, freely-orderable list
  // (no more per-dept split there either), so a dept with its sections
  // dragged earlier in that list (e.g. Beverage before Kitchen) should print
  // first too. Rank each dept by the lowest sort_order among its own items'
  // sections — dishSectionOrder already carries that globally-meaningful
  // value for every dish actually on this menu — and order SALES_DEPTS by
  // that instead of its own declaration order. A dept with nothing on this
  // menu sorts last (nothing to rank it by).
  function minSectionOrderForDept(deptId) {
    var names = (itemsByDept && itemsByDept[deptId]) || [];
    var best = Infinity;
    names.forEach(function(n){
      var o = dishSectionOrder && dishSectionOrder[n];
      if (o != null && o < best) best = o;
    });
    return best;
  }
  var orderedDepts = SALES_DEPTS.slice().sort(function(a, b){
    return minSectionOrderForDept(a.id) - minSectionOrderForDept(b.id);
  });

  // ── Flat Items-by-Section page — every dish CURRENTLY on this function's
  // menu (events.menu/event_items, same source each dept's own list above
  // reads), grouped ONCE by its own catalogue/package section instead of
  // being split per-department like the diff/no-package column above (the
  // same dish's two different placements in two different depts still
  // produce two entries here, one per section, via expandPlacements'
  // existing dept-unscoped behavior — deptId omitted below). Printed as a
  // separate page after the main FP sheet (see its own render block for
  // the forced page-break), by request: "a flat list of that function's
  // items grouped by the section they appear in the package and catalogue".
  var allMenuNames = Array.from(new Set(
    [].concat.apply([], Object.keys(itemsByDept || {}).map(function(d){ return itemsByDept[d] || []; }))
  ));
  var allMenuGroups = groupFlatEntriesBySection(expandPlacements(sortedByVeg(allMenuNames, dishSectionOrder), null));

  return createPortal(
    <div className="fp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      {/* Browsers don't paginate a `position: fixed` overlay as the page to
          print — many fall back to printing whatever's in normal document
          flow underneath it (the app shell: sidebar, nav, user chip, shrunk
          to fit one page), which is the "tiny screenshot of the whole app"
          bug. This view is nested arbitrarily deep inside the app tree
          (wherever the screen that opened it put it), so hiding "everything
          but this" can't rely on a parent/child selector — hide the whole
          page's visibility, then restore it for just this subtree and pull
          it to the page origin, same as the standard "print this one modal"
          technique.
          Pulling it out of `position:fixed` wasn't enough on its own, though:
          the root's own inline style also sets `inset:0` (a fixed top+right+
          bottom+left, i.e. a box pinned to exactly one viewport tall) and
          `overflowY:"auto"` for its on-screen scrolling. Neither is cleared
          by just switching `position` to `absolute` — `bottom:0` still
          stretches the box to exactly one page's height with the rest
          scrollable-and-clipped, which is what printed as a single
          screenshot-like page instead of flowing a long FP across as many
          printed pages as it needs. `inset:auto` + an explicit `height:auto`
          and `overflow:visible` let the box grow to its real content height,
          which is what a browser's print engine actually paginates.
          Still not enough by itself, though: this view is mounted deep
          inside the app tree (BookedFunctions -> EventMenuBuilderView), and
          ANY ancestor with its own CSS `transform` (ripple effects, sidebar
          slide transitions — common in this app) becomes the containing
          block for every `position:fixed`/`absolute` descendant below it,
          not the real viewport. If that ancestor also clips overflow, the
          print engine genuinely has less content to paginate, no matter
          what this element's own height/overflow say — still "1 page" in
          the print preview even with the CSS above. Portalling straight to
          `document.body` (same fix as the notification bell / Used In
          popovers / Ingredients modal elsewhere this session) makes this a
          direct child of body, with no transformed/clipping ancestor
          between it and the real page. */}
      <style>{"@media print { body * { visibility: hidden !important; } .fp-print-root, .fp-print-root * { visibility: visible !important; } .fp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .fp-no-print { display: none !important; } }"}</style>
      <div className="fp-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: C.surface, borderBottom: "1px solid " + C.border, padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        {fp && fp.chef_ack_by && !hasChangesSinceAck && (
          <span style={{ marginRight: "auto", fontSize: 10.5, fontWeight: 600, color: "#1C7A3D" }}>
            ✓ {T2("Seen by")} {fp.chef_ack_by}
          </span>
        )}
        {fp && fp.chef_ack_by && hasChangesSinceAck && (
          <span style={{ marginRight: "auto", fontSize: 10.5, fontWeight: 600, color: "#B38600" }}>
            ⚠ {T2("Changed since")} {fp.chef_ack_by} {T2("last acknowledged")}
          </span>
        )}
        {currentUser && currentUser.role === 'head_chef' && (!(fp && fp.chef_ack_by) || hasChangesSinceAck) && onAckChef && (
          <button onClick={handleAck} disabled={acking}
            style={{ padding: "8px 16px", borderRadius: 8, background: "#1C7A3D", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: acking ? "default" : "pointer", opacity: acking ? 0.7 : 1 }}>
            {acking ? T2("Saving…") : "✓ " + T2(fp && fp.chef_ack_by ? "Re-acknowledge" : "Acknowledge")}
          </button>
        )}
        <button onClick={onClose}
          style={{ padding: "8px 16px", borderRadius: 8, background: C.surface, border: "1px solid " + C.border, color: C.text, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
          {T2("Close")}
        </button>
        <button onClick={handlePrintClick} disabled={!!pdfBusy}
          style={{ padding: "8px 16px", borderRadius: 8, background: pdfBusy ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: pdfBusy ? "not-allowed" : "pointer" }}>
          {pdfBusy ? T2("Generating PDF…") : "🖨 " + T2("Print")}
        </button>
      </div>

      <div className="fp-pdf-content" style={{ maxWidth: 820, margin: "0 auto", padding: "30px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif" }}>
        <div style={{ textAlign: "center", marginBottom: 18 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>Ambria Cuisines</div>
          <div style={{ fontSize: 8, color: "#555" }}>{T2("Function Plan")}</div>
          {fp && fp.locked && (
            <div style={{ display: "inline-block", marginTop: 6, padding: "3px 10px", borderRadius: 4, border: "1px solid #1C7A3D", color: "#1C7A3D", fontSize: 6.5, fontWeight: 700, letterSpacing: ".5px" }}>
              🔒 {T2("FINAL — SENT TO KITCHEN")}
            </div>
          )}
          {hasChangesSinceAck && (
            <div style={{ marginTop: 6, fontSize: 7, color: "#7A5F00" }}>
              <span style={{ ...CHANGED_HILITE, paddingTop: 1, paddingBottom: 1 }}>■</span> {T2("= changed since")} {fp.chef_ack_by} {T2("last acknowledged this FP")}
            </div>
          )}
        </div>

        {/* ── Header grid — DATE/FUNCTION/SESSION/MIN GTD, GUEST/ADDRESS/SUB-VENUE/CONTACT, PACKAGE/MANAGER ── */}
        <div style={{ border: "2px solid #000" }}>
          <FRow>
            <FCell value={prettyDate(event.date)} label="DATE" />
            <FCell value={functionTypeLabel} label="FUNCTION" />
            <FCell value={sessionLabel} label="SESSION" />
            <FCell value={event.pax != null ? event.pax : ''} label="MIN GTD" last />
          </FRow>
          <FRow>
            <FCell value={event.guest || ''} label="GUEST NAME" />
            {/* fisc_client_mobile is the venue-contract field name; a catering
                contract (ODC or in-house) names it chc_contact_no instead —
                never both on the same row, same reasoning as sessionLabel's
                own fiscd_session/chcd_session split above. odc_contact_phone
                is kept as a last-ditch fallback (lms-sync's own copy of this
                same number for outdoor functions specifically) in case a row
                was synced before chc_contact_no started being preserved. */}
            <FCell value={(event.lms_raw && (event.lms_raw.fisc_client_mobile || event.lms_raw.chc_contact_no)) || event.odc_contact_phone || ''} label="CONTACT NO." />
            <FCell value={addressValue} label="ADDRESS" last={!subVenue} />
            {subVenue && <FCell value={subVenue} label="SUB-VENUE" size={7} last />}
          </FRow>
          <FRow thick>
            <FCell value={packageName || T2("Custom")} label="PACKAGE" large size={8} />
            <FCell value={(fp && fp.ops_manager_name) || ''} label="OPERATION MANAGER" />
            <FCell value={(fp && fp.ops_manager_contact) || ''} label="MANAGER CONTACT" last />
          </FRow>
        </div>

        {/* ── Two boxed columns — Customized Menu | F&B and Banquet Informations ──
            These stay side by side for print too, matching the on-screen
            layout — the actual bug behind "why are the swaps coming from the
            second page" wasn't the two columns themselves, it was each
            department's long swap list having `breakInside:"avoid"`, which
            forces an unbreakable block (and the WHOLE grid row carrying it,
            since a grid row is as tall as its tallest cell) to jump wholesale
            to the next page rather than split — leaving most of the previous
            page blank under the shorter F&B column. Now that only the
            (short, one-line) SubHead headings get `breakAfter:"avoid"` and the
            long lists below them are free to split, the columns can run side
            by side and continue in the same left/right position on
            subsequent pages like a normal two-column print layout. */}
        <div className="fp-print-cols" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", border: "2px solid #000", borderTop: "none" }}>
          <div className="fp-print-col-left" style={{ padding: "14px 16px", borderRight: "2px solid #000" }}>
            {packageName ? (
              <div>
                {Object.keys(menuDiffByDept || {}).length === 0 ? (
                  <div style={{ fontSize: 10.5, fontStyle: "italic", color: "#555" }}>{T2("Menu matches the package exactly — no swaps or add-ons.")}</div>
                ) : (
                  <>
                    {optionsBlock}
                    {orderedDepts.map(function(d){
                    var diff = menuDiffByDept && menuDiffByDept[d.id];
                    if (!diff) return null;
                    var meta = diff.kind ? DIFF_KIND_META[diff.kind] : null;
                    return (
                      <div key={d.id}>
                        {meta && (function(){
                          // Grouped by catalogue section, same as the no-package
                          // branch below, instead of two flat +added/−removed
                          // lists — a swap list of any real length used to read
                          // as an unordered pile with no sense of where each
                          // dish actually sits on the menu.
                          //
                          // menuDiffByDept's `added` entries are {name, catId}
                          // pairs in placements mode (this print's one real
                          // caller today) — catId pins the EXACT placement that
                          // was actually added, so each resolves to ONE specific
                          // section via dishPrintPlacements, not every CURRENT
                          // placement for that dish name in this dept.
                          // Re-expanding to every placement (the old
                          // expandPlacements-for-added-dishes approach) used to
                          // also catch an untouched, pre-existing placement of
                          // the same dish and wrongly mark it "+" too —
                          // reported: Ambala Golgappe (native to Chaat Station,
                          // manually also added under Assembly Menu) printed "+"
                          // under BOTH, even though Chaat Station was never
                          // touched. Add-to-a-new-section must never read as
                          // remove-from-the-old one. The older, pre-rebuild
                          // branch (not reachable from this print's one caller
                          // today, kept only so this doesn't assume a shape it
                          // can't get) emits plain dish-name strings instead —
                          // those still go through the old full-expansion path.
                          var addedPairs = (diff.added || []).filter(function(a){ return a && typeof a === 'object' && a.catId; });
                          var legacyAddedNames = (diff.added || []).filter(function(a){ return !(a && typeof a === 'object' && a.catId); }).map(function(a){ return (a && typeof a === 'object') ? a.name : a; });
                          var combined = []
                            .concat(legacyAddedNames.map(function(n){ return { name: n, sign: '+' }; }))
                            .concat((diff.removed || []).map(function(n){ return { name: n, sign: '-' }; }));
                          // A dish dropped from just ONE of its own 2+ native
                          // package-section placements (menuDiffByDept's
                          // "excluded" — e.g. a dish listed in both "Assembly
                          // Menu" and "Phera Menu", deselected from only one,
                          // still on the menu via the other) — see that
                          // memo's own comment in EventMenuBuilderView.jsx.
                          var excludedEntries = (diff.excluded || []);
                          // Options dishes (Kitchen/Beverage/Bakery alt_group swaps)
                          // print once in the consolidated block above instead.
                          if (OPTIONS_DEPT_IDS.indexOf(d.id) !== -1) {
                            addedPairs = addedPairs.filter(function(a){ return !altGroupOf[a.name]; });
                            combined = combined.filter(function(x){ return !altGroupOf[x.name]; });
                            excludedEntries = excludedEntries.filter(function(x){ return !altGroupOf[x.name]; });
                          }
                          if (addedPairs.length === 0 && combined.length === 0 && excludedEntries.length === 0) return null;
                          var signByName = {};
                          combined.forEach(function(x){ signByName[x.name] = x.sign; });
                          var flatEntries = expandPlacements(sortedByVeg(combined.map(function(x){ return x.name; }), dishSectionOrder), d.id);
                          // Each genuinely-pinned addition resolves to its OWN
                          // one placement — never the dish's other, untouched
                          // ones.
                          addedPairs.forEach(function(a){
                            var placementsForDish = (dishPrintPlacements && dishPrintPlacements[a.name]) || [];
                            var match = null;
                            for (var pi = 0; pi < placementsForDish.length; pi++) { if (placementsForDish[pi].catId === a.catId) { match = placementsForDish[pi]; break; } }
                            flatEntries.push({ name: a.name, sectionName: (match && match.name) || 'Extras', order: altGroupOf[a.name] ? -1 : ((match && match.order != null) ? match.order : Infinity), forcedSign: '+' });
                          });
                          // These carry their own already-resolved section name
                          // (the package section menuDiffByDept actually found
                          // the exclusion marker on) instead of going through
                          // dishPrintPlacements — that resolver only knows a
                          // dish's catalogue section_id and any sectionOverrides
                          // TAG, neither of which exists for a plain native
                          // package-section placement, so it would otherwise
                          // fall back to "Extras" for these. Pushed to the end
                          // (order: Infinity) of this dept's list, same as any
                          // section this dish doesn't already have a real sort
                          // position resolved for.
                          excludedEntries.forEach(function(e){
                            flatEntries.push({ name: e.name, sectionName: e.sectionName, order: Infinity, forcedSign: '-' });
                          });
                          flatEntries.sort(function(a, b){ return a.order - b.order; });
                          var groups = groupFlatEntriesBySection(flatEntries);
                          return (
                            <>
                              <SubHead>{d.name} <span style={{ fontWeight: 400, fontStyle: "italic" }}>({T2(meta.label)})</span></SubHead>
                              {groups.map(function(g){
                                return (
                                  <React.Fragment key={g.sec}>
                                    <SectionSubHead>{g.sec === 'Extras' ? T2('Extras') : g.sec}</SectionSubHead>
                                    {g.entries.map(function(entry, ei){
                                      var n = entry.name;
                                      var sign = entry.forcedSign || signByName[n];
                                      return (
                                        <Bullet key={n + '::' + ei} dot={false} changed={dishChanged(n)}>
                                          {sign === '+'
                                            ? <span style={{ color: "#1C7A3D", fontWeight: 700 }}>+ {n}{outTag(n)}</span>
                                            : <span style={{ color: "#B3281F", fontWeight: 700 }}>− {n}</span>}
                                        </Bullet>
                                      );
                                    })}
                                  </React.Fragment>
                                );
                              })}
                            </>
                          );
                        })()}
                        {/* A whole catalogue section added just for this event — never
                            part of the package, so it's its own block, not a "Swap"/
                            "Add-on" diff line: the kitchen needs to know a NEW SECTION
                            exists, not just that some extra dishes got added somewhere. */}
                        {(diff.newSections || []).map(function(sec){
                          return (
                            <div key={sec.id || sec.name}>
                              <SubHead>{d.name} <span style={{ fontWeight: 400, fontStyle: "italic" }}>({T2("New")} {sec.name})</span></SubHead>
                              {sortedByVeg(sec.dishes, dishSectionOrder).map(function(n){ return <Bullet key={'n' + n} dot={false} changed={dishChanged(n)}><span style={{ color: "#1C7A3D", fontWeight: 700 }}>+ {n}{outTag(n)}</span></Bullet>; })}
                            </div>
                          );
                        })}
                        {/* A whole package-default section with every one of its
                            dishes gone — one line, not a pile of individual
                            "− dish" bullets. Caught by a Fable audit ("the
                            removed-section highlight is weak"): this used to
                            set fontWeight: 400 on the span, DOWN-weighting it
                            relative to SubHead's own bold (700) dept heading
                            right next to it — the one thing on the sheet most
                            needing emphasis (a whole section, several dishes,
                            gone) read as LESS prominent than the heading
                            around it, and far less prominent than an ordinary
                            per-dish "− dish" removal bullet elsewhere on this
                            same sheet (bold, line 650/658). Bold now matches
                            that same visual weight. */}
                        {(diff.removedSections || []).map(function(sec){
                          // Whole-section removals have no per-dish bullet to
                          // flag individually -- new since ack when at least
                          // one of its dishes was still selected at ack time.
                          var changed = ackSnap && sec.dishes.some(function(dn){ return ackSnapDishes.has(dn); });
                          return (
                            <div key={'rs-' + (sec.id || sec.name)}>
                              <SubHead>{d.name} <span style={{ fontWeight: 700, fontStyle: "italic", color: "#B3281F", ...(changed ? CHANGED_HILITE : {}) }}>({T2("Section removed")}: {sec.name} — {sec.dishes.length} {T2("dishes")})</span></SubHead>
                            </div>
                          );
                        })}
                      </div>
                    );
                    })}
                  </>
                )}
                {outsourcedBlock}
              </div>
            ) : (
              <div>
                {optionsBlock}
                {orderedDepts.map(function(d){
                  var names = (itemsByDept && itemsByDept[d.id]) || [];
                  if (OPTIONS_DEPT_IDS.indexOf(d.id) !== -1) names = names.filter(function(n){ return !altGroupOf[n]; });
                  if (names.length === 0) return null;
                  var flatEntries = expandPlacements(sortedByVeg(names, dishSectionOrder), d.id);
                  var groups = groupFlatEntriesBySection(flatEntries);
                  return (
                    <div key={d.id}>
                      <SubHead>{d.name}</SubHead>
                      {groups.map(function(g){
                        return (
                          <React.Fragment key={g.sec}>
                            <SectionSubHead>{g.sec === 'Extras' ? T2('Extras') : g.sec}</SectionSubHead>
                            {g.entries.map(function(entry, ei){
                              var n = entry.name;
                              return <Bullet key={n + '::' + ei} changed={dishChanged(n)}>{n}{outTag(n)}</Bullet>;
                            })}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  );
                })}
                {SALES_DEPTS.every(function(d){ return !(itemsByDept && itemsByDept[d.id] && itemsByDept[d.id].length); }) && (
                  <div style={{ fontSize: 10.5, fontStyle: "italic", color: "#555" }}>{T2("No items selected yet.")}</div>
                )}
              </div>
            )}
          </div>

          <div className="fp-print-col-right" style={{ padding: "14px 16px" }}>
            {/* Only the "F&B and Banquet Informations" HEADING was removed
                by request — the content underneath (Food Preference,
                Timings, Room Info, etc.) still prints, same as before. */}
            {bulletGroups.length === 0 ? (
              <div style={{ fontSize: 10.5, fontStyle: "italic", color: "#555" }}>{T2("Nothing recorded yet.")}</div>
            ) : (
              bulletGroups.map(function(g, gi){
                return (
                  <div key={gi}>
                    <SubHead tight>{T2(g.heading)}</SubHead>
                    {g.items.map(function(b, i){ return <Bullet key={i} dot={false} changed={b.changed}>{b.node}</Bullet>; })}
                  </div>
                );
              })
            )}
            {/* ── Layout information — stage/mandap placement, entry & exit,
                seating plan, decor zones, parking. Moved in next to the rest
                of the F&B/banquet info instead of its own full-width block
                at the very bottom, where it used to read as an afterthought
                disconnected from everything else about the function. ── */}
            {layoutHasData && (
              <div>
                <SubHead tight>{T2("Layout and Crockery Information")}</SubHead>
                {fp.layout_info && fp.layout_info.trim() && <Bullet dot={false} changed={layoutChanged}><span style={{ whiteSpace: "pre-wrap" }}>{fp.layout_info}</span></Bullet>}
                {fp.layout_image_url && (
                  <img src={fp.layout_image_url} alt={T2("Layout reference")}
                    style={{ display: "block", marginTop: 6, maxWidth: "100%", maxHeight: 260, objectFit: "contain" }} />
                )}
              </div>
            )}
          </div>
        </div>

        {/* ── Guest signature, when captured — FunctionPlanTab.jsx's own
            closing-confirmation block, never shown on the print before. ── */}
        {fp.guest_signature && (
          <div style={{ border: "2px solid #000", borderTop: "none", padding: "10px 16px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".5px", color: "#555" }}>
              {T2("GUEST SIGNATURE")}{fp.guest_signature_name ? (' — ' + fp.guest_signature_name) : ''}
            </div>
            <img src={fp.guest_signature} alt={T2("Guest signature")}
              style={{ height: 50, maxWidth: 220, objectFit: "contain", border: "1px solid #ccc", background: "#fff" }} />
          </div>
        )}

        {/* ── Sign-off strip — Attn Chef / Checked-Approved-Circulated ── */}
        <div style={{ border: "2px solid #000", borderTop: "none" }}>
          <div style={{ padding: "10px 16px", borderBottom: "1px solid #000", minHeight: 54 }}>
            <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".5px", color: "#D2691E", marginBottom: 4 }}>{T2("Service Style Notes")}</div>
            {attnChefLines.length > 1 ? (
              attnChefLines.map(function(line, i){ return <Bullet key={i}><span style={{ color: "#D2691E", fontWeight: 600 }}>{line}</span></Bullet>; })
            ) : attnChefLines.length === 1 ? (
              <div style={{ fontSize: 10.5, color: "#D2691E", fontWeight: 600 }}>{attnChefLines[0]}</div>
            ) : null}
          </div>
          <div style={{ display: "flex", alignItems: "flex-end", padding: "10px 16px", gap: 16, flexWrap: "wrap" }}>
            <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".5px", color: "#555", flex: "1 1 220px" }}>{T2("PROSPECTUS CHECKED / APPROVED / CIRCULATED")}</div>
            <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".5px", color: "#555" }}>{T2("MGR")}: {mgrName || '_______________'}</div>
            <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: ".5px", color: "#555" }}>{T2("Date")}: {prettyDate(localDateStr(new Date()))}</div>
          </div>
        </div>

        {/* ── Flat Items-by-Section page — forced onto its own printed page
            (breakBefore, same fragmentation-property family SubHead/Bullet
            already use elsewhere in this file) right after the FP sheet
            above. Dense multi-column layout (not the two-column
            diff/F&B-info grid above it) so a full multi-section menu still
            fits on one physical page. */}
        <div style={{ breakBefore: "page", paddingTop: 14 }}>
          <div style={{ textAlign: "center", marginBottom: 8 }}>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{T2("Menu — All Items by Section")}</div>
          </div>
          {/* Condensed one-row version of the FP sheet's own top-of-page
              header grid (FRow/FCell, same source values) — by request, so
              this page still identifies its own function if it's ever
              separated from the sheet above it. One row, not the full
              3-row grid up top, to leave the item list itself most of the
              page's room. */}
          <div style={{ border: "2px solid #000", marginBottom: 10 }}>
            <FRow>
              <FCell value={prettyDate(event.date)} label="DATE" />
              <FCell value={functionTypeLabel} label="FUNCTION" />
              <FCell value={event.guest || ''} label="GUEST NAME" />
              <FCell value={addressValue} label="VENUE" />
              <FCell value={event.pax != null ? event.pax : ''} label="PAX" last />
            </FRow>
          </div>
          {allMenuGroups.length === 0 ? (
            <div style={{ fontSize: 10.5, fontStyle: "italic", color: "#555", textAlign: "center" }}>{T2("No items selected yet.")}</div>
          ) : (
            <div style={{ columnCount: 4, columnGap: 16 }}>
              {allMenuGroups.map(function(g){
                return (
                  <div key={g.sec} style={{ breakInside: "avoid", marginBottom: 6 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: .2, borderBottom: "1px solid #000", paddingBottom: 1, marginBottom: 2 }}>
                      {g.sec === 'Extras' ? T2('Extras') : g.sec}
                    </div>
                    {g.entries.map(function(entry, ei){
                      return <div key={entry.name + '::' + ei} style={{ fontSize: 9.5, lineHeight: 1.22 }}>{entry.name}{outTag(entry.name)}</div>;
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default FunctionPlanPrintView;
