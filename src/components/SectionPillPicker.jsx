// Ambria FnB — two-level section picker (expandable checklist)
// Place in: src/components/SectionPillPicker.jsx
//
// A vertical, collapsible checklist: top-level sections only, by default.
// A section's subsections are never shown until that section is deliberately
// expanded — replaces an earlier flat wall of pills where every catalogue
// subsection not already active in the current menu fell back to a same-row
// "— Name" pill, indistinguishable from a real top-level section. Reported
// confusing by a sales user picking which section to tag a dish into.
//
// Clicking a row (its name/body, or its checkbox) always picks that row —
// a section with subsections can still be tagged directly in one click, same
// as before this rewrite. Its chevron is a DIFFERENT, independent click
// target that only expands/collapses the row to browse its subsections —
// clicking it never changes what's picked, so looking inside a section
// never accidentally tags that section too.
//
// multiSelect (tagging a dish to show under MORE THAN ONE section): `value`
// is an array of ids instead of a single id, every click TOGGLES that one
// id's membership (never replaces or collapses the rest). Selected ids show
// as removable chips above the list, so the full current tag set is always
// visible without having to scroll/expand to find it again.
//
// searchable: a text filter above the list — typing narrows top rows to
// ones whose own name matches, OR that have at least one matching
// subsection (kept, filtered down to just the matches, parent auto-opened
// so the match is visible with no extra click).
import React, { useState } from "react";
import { C } from '../data/constants.js';

// groups: [{ id, name, count?, subs: [{ id, name, count? }] }]
export function SectionPillPicker({ groups, value, onChange, T2, accent, allowClear = true, clearLabel, multiSelect = false, searchable = false }) {
  var color = accent || C.wine;
  var ownerOf = {};
  (groups || []).forEach(function (g) {
    (g.subs || []).forEach(function (s) { ownerOf[s.id] = g.id; });
  });

  var [openIds, setOpenIds] = useState(function () {
    var owners = multiSelect
      ? (value || []).map(function (id) { return ownerOf[id]; }).filter(Boolean)
      : (ownerOf[value] ? [ownerOf[value]] : []);
    var m = {};
    owners.forEach(function (o) { m[o] = true; });
    return m;
  });
  function toggleOpen(id) {
    setOpenIds(function (m) { var next = { ...m }; if (next[id]) delete next[id]; else next[id] = true; return next; });
  }
  function forceOpenRow(id) {
    setOpenIds(function (m) { if (m[id]) return m; return { ...m, [id]: true }; });
  }

  var [query, setQuery] = useState('');
  var qLower = query.trim().toLowerCase();
  function filterGroup(g) {
    if (!qLower) return g;
    var selfMatch = (g.name || '').toLowerCase().includes(qLower);
    if (selfMatch) return g; // parent itself matched — keep every one of its subs too
    var matchedSubs = (g.subs || []).filter(function (s) { return (s.name || '').toLowerCase().includes(qLower); });
    return matchedSubs.length > 0 ? { ...g, subs: matchedSubs } : null;
  }
  var visibleGroups = qLower ? (groups || []).map(filterGroup).filter(Boolean) : (groups || []);

  function isChecked(id) { return multiSelect ? (value || []).indexOf(id) !== -1 : value === id; }
  function pick(id) { onChange(id); }

  function labelFor(id) {
    var found = null;
    (groups || []).forEach(function (g) {
      if (g.id === id) found = g.name;
      (g.subs || []).forEach(function (s) { if (s.id === id) found = { parent: g.name, name: s.name }; });
    });
    return found;
  }

  var searchBox = searchable && (
    <input value={query} onChange={function (e) { setQuery(e.target.value); }}
      placeholder={T2('Search sections…')} className="spp-search"
      style={{ display: "block", width: "100%", padding: "8px 11px", marginBottom: 10,
        borderRadius: 8, border: "1px solid " + C.border, fontSize: 12.5, color: C.text, background: C.bg, boxSizing: "border-box" }} />
  );

  var chips = multiSelect && (value || []).length > 0 && (
    <div className="spp-chips" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
      {(value || []).map(function (id) {
        var l = labelFor(id);
        var text = l && l.parent ? l.parent + ' › ' + l.name : (l || id);
        return (
          <span key={id} className="spp-chip" style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 600,
            padding: "4px 5px 4px 10px", borderRadius: 999, background: color + "18", color: color, border: "1px solid " + color + "55" }}>
            {text}
            <button type="button" onClick={function () { onChange(id); }} className="spp-chip-x"
              style={{ appearance: "none", border: "none", background: "rgba(0,0,0,.08)", color: "inherit", width: 15, height: 15,
                borderRadius: "50%", fontSize: 10, lineHeight: 1, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}>
              ✕
            </button>
          </span>
        );
      })}
    </div>
  );

  function Indicator({ checked }) {
    return (
      <span className="spp-ind" style={{ width: 17, height: 17, borderRadius: multiSelect ? 5 : "50%", flexShrink: 0,
        border: "1.5px solid " + (checked ? color : C.border), background: checked ? color : C.surface,
        display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 10, fontWeight: 900 }}>
        {checked ? '✓' : ''}
      </span>
    );
  }

  function Chevron({ open }) {
    return (
      <span className="spp-chev-i" style={{ width: 16, height: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
        color: C.faint, fontSize: 11, transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease" }}>
        ▸
      </span>
    );
  }

  function Row({ item, depth, forceOpen }) {
    var hasSubs = !!(item.subs && item.subs.length > 0);
    var open = !!openIds[item.id] || forceOpen;
    var checked = isChecked(item.id);
    return (
      <div>
        <div
          role="checkbox" aria-checked={checked} tabIndex={0} className={'spp-row' + (depth ? ' is-sub' : '')}
          onClick={function () { pick(item.id); if (hasSubs) forceOpenRow(item.id); }}
          onKeyDown={function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(item.id); if (hasSubs) forceOpenRow(item.id); } }}
          style={{ display: "flex", alignItems: "center", gap: 9, padding: depth ? "8px 10px 8px " + (10 + depth * 22) + "px" : "9px 10px",
            cursor: "pointer", background: checked ? color + "10" : "transparent", borderTop: depth ? "1px solid " + C.borderLight : "none", outline: "none" }}
          onMouseEnter={function (e) { if (!checked) e.currentTarget.style.background = C.surfaceHover; }}
          onMouseLeave={function (e) { e.currentTarget.style.background = checked ? color + "10" : "transparent"; }}>
          <Indicator checked={checked} />
          <span className="spp-name" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: depth ? 12.5 : 13, fontWeight: checked ? 700 : 500, color: checked ? color : C.text }}>
            {item.name}{item.count != null ? <span style={{ color: C.faint, fontWeight: 500 }}> ({item.count})</span> : null}
            {hasSubs && (
              <span onClick={function (e) { e.stopPropagation(); toggleOpen(item.id); }}
                title={open ? T2('Hide subsections') : T2('Show subsections')} className="spp-chev"
                style={{ padding: 6, margin: -6 }}>
                <Chevron open={open} />
              </span>
            )}
          </span>
        </div>
        {hasSubs && open && (
          <div>
            {item.subs.map(function (s) {
              return <Row key={s.id} item={s} depth={(depth || 0) + 1} forceOpen={false} />;
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {searchBox}
      {!multiSelect && allowClear && value && (
        <button type="button" onClick={function () { onChange(''); }}
          style={{ display: "inline-block", marginBottom: 10, padding: 0, border: "none", background: "transparent",
            color: C.muted, fontSize: 12, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
          ✕ {clearLabel || T2('Clear selection')}
        </button>
      )}
      {chips}
      {qLower && visibleGroups.length === 0 ? (
        <div style={{ fontSize: 12, color: C.muted, padding: "10px 2px" }}>{T2('No sections match')} "{query}"</div>
      ) : (
        <div className="spp-list" style={{ border: "1px solid " + C.border, borderRadius: 10, overflow: "hidden", maxHeight: 320, overflowY: "auto" }}>
          {visibleGroups.map(function (g) {
            var forceOpen = !!qLower && !(g.name || '').toLowerCase().includes(qLower) && (g.subs || []).length > 0;
            return <Row key={g.id} item={g} depth={0} forceOpen={forceOpen} />;
          })}
        </div>
      )}
    </div>
  );
}
