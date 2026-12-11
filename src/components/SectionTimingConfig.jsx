// Ambria FnB — Day Sheet "section → timing" mapping editor (admin only)
//
// Lets each Day Sheet subsection heading (a menu-package section, or its
// catalogue-section fallback — see DayDishSheetPrint.jsx) show the Function
// Plan Timings-panel time the kitchen should have those dishes ready by. Not
// guessable from the section's own name (confirmed live with the user:
// "Soup Station" dishes go out during the "Live" counter's slot, not some
// section-specific "soup" time) — this editor is the only place that
// mapping is set. An unmapped section just shows no time, never a guessed
// one. Modeled on ManpowerRulesConfig.jsx's trigger-rule list (same modal
// chrome, same row/edit-modal shape), its own direct precedent for "a small
// admin-editable mapping table behind a Kitchen Hub print view."
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { TIMING_FIELD_GROUPS, normSectionLabel } from "../lib/sectionTimingMap.js";

var fld = { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box" };

function timingLabel(fieldId) {
  var hit = TIMING_FIELD_GROUPS.filter(function (g) { return g.id === fieldId; })[0];
  return hit ? hit.label : fieldId;
}

export function SectionTimingConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [rows, setRows] = React.useState([]);
  var [sections, setSections] = React.useState([]); // raw dish_catalogue_sections rows (id/name/sort_order/parent_section_id)
  var [edit, setEdit] = React.useState(null); // {id, section_label, timing_field}, id null for new
  var [saving, setSaving] = React.useState(false);
  var [err, setErr] = React.useState("");

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      supabase.from("section_timing_map").select("*").order("section_label"),
      // Suggestion source only (typing aid via <datalist>, not an enforced
      // picker — a section name can also come from a menu PACKAGE's own
      // section list, which has no single live table to query here) — a
      // failure here shouldn't make the actual editor unusable.
      fetchAllRows(function () { return supabase.from("dish_catalogue_sections").select("id, name, sort_order, parent_section_id"); }).catch(function (e) { console.error("[SectionTimingConfig] section-name suggestions failed to load", e); return []; }),
    ]).then(function (res) {
      if (cancelled) return;
      if (res[0].error) throw res[0].error;
      setRows(res[0].data || []);
      setSections(res[1] || []);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[SectionTimingConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  // TOP-LEVEL sections only, in the same order DishSectionsEditor.jsx's own
  // catalogue view shows them (by their own sort_order). Subsections are
  // deliberately NOT offered here — a mapped parent section's timing is
  // inherited by every one of its subsections automatically (see
  // DayDishSheetPrint.jsx's lookup), so re-mapping each subsection one by
  // one is no longer the normal path. The field still accepts free text
  // (this is a <datalist> hint, not an enforced picker), so a subsection CAN
  // still be given its own direct mapping later to override its parent's —
  // just not by picking it from this suggestion list.
  var topSectionNames = React.useMemo(function () {
    return sections.filter(function (s) { return !s.parent_section_id; })
      .slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
      .map(function (s) { return s.name; });
  }, [sections]);

  // Hides any section that ALREADY has a mapping — once you've mapped it,
  // seeing it again in the "add another" list just invites a dupe the save
  // check would reject anyway. The row currently being edited is exempted
  // from its own exclusion, so re-opening a mapping still offers its own
  // current name back.
  var sectionNameOptions = React.useMemo(function () {
    var mapped = new Set(rows.filter(function (r) { return !edit || r.id !== edit.id; }).map(function (r) { return normSectionLabel(r.section_label); }));
    return topSectionNames.filter(function (n) { return !mapped.has(normSectionLabel(n)); });
  }, [topSectionNames, rows, edit]);

  function openNew() { setEdit({ id: null, section_label: "", timing_field: TIMING_FIELD_GROUPS[0].id }); }
  function openEdit(row) { setEdit({ id: row.id, section_label: row.section_label, timing_field: row.timing_field }); }

  async function save() {
    if (!edit || !edit.section_label.trim()) { alert(PT("Section name is required.")); return; }
    var dupe = rows.filter(function (r) { return r.id !== edit.id && normSectionLabel(r.section_label) === normSectionLabel(edit.section_label); })[0];
    if (dupe) { alert(PT("That section already has a mapping (\"") + dupe.section_label + PT("\") — edit it instead of adding a second one.")); return; }
    setSaving(true);
    try {
      var payload = { section_label: edit.section_label.trim(), timing_field: edit.timing_field, updated_at: new Date().toISOString() };
      if (edit.id) {
        var updRes = await supabase.from("section_timing_map").update(payload).eq("id", edit.id);
        if (updRes.error) throw updRes.error;
        var savedId = edit.id;
        setRows(function (r) { return r.map(function (row) { return row.id === savedId ? Object.assign({}, row, payload) : row; }); });
      } else {
        var insRes = await supabase.from("section_timing_map").insert(payload).select();
        if (insRes.error) throw insRes.error;
        setRows(function (r) { return r.concat(insRes.data || []); });
      }
      setEdit(null);
    } catch (e) { alert(PT("Save failed: ") + e.message); }
    setSaving(false);
  }

  async function del(row) {
    if (!window.confirm(PT("Remove this mapping?") + " “" + row.section_label + "”")) return;
    try {
      var res = await supabase.from("section_timing_map").delete().eq("id", row.id);
      if (res.error) throw res.error;
      setRows(function (r) { return r.filter(function (x) { return x.id !== row.id; }); });
    } catch (e) { alert(PT("Delete failed: ") + e.message); }
  }

  if (!open) return null;

  var shellStyle = embedded ? {} : { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(12,20,16,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" };
  var panelStyle = embedded
    ? { background: C.surface, borderRadius: 16, width: "100%", border: "1px solid " + C.border }
    : { background: C.surface, borderRadius: 16, width: "100%", maxWidth: 560, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(0,0,0,.25)" };

  return (
    <div onClick={embedded ? undefined : onClose} style={shellStyle}>
      <div onClick={embedded ? undefined : function (e) { e.stopPropagation(); }} style={panelStyle}>
        <div style={{ padding: "20px 24px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>⏱ {PT("Day Sheet Section Timings")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Which Function Plan Timings field each Day Sheet section heading shows. Map a top-level section and every one of its sub-sections shows that same time automatically — a section with no mapping of its own and no mapped parent shows no time.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflowY: embedded ? "visible" : "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4 }}>{PT("Section Mappings")}</div>
                <button onClick={openNew} style={{ padding: "6px 12px", borderRadius: 8, background: C.gold, color: "#fff", border: "none", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>+ {PT("Add mapping")}</button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {rows.map(function (row) {
                  return (
                    <div key={row.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }}>
                      <div style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: C.text }}>{row.section_label}</div>
                      <span style={{ fontSize: 10, fontWeight: 700, color: C.gold, background: C.goldBg, border: "1px solid " + C.goldBorder, borderRadius: 6, padding: "3px 7px", flexShrink: 0 }}>{timingLabel(row.timing_field)}</span>
                      <button onClick={function () { openEdit(row); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>✎</button>
                      <button onClick={function () { del(row); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.redBorder, background: C.redBg, color: C.red, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>🗑</button>
                    </div>
                  );
                })}
                {rows.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No section mappings yet — every Day Sheet heading shows no time until you add one.")}</div>}
              </div>
            </div>
          )}
        </div>
      </div>

      {edit && (
        <div onClick={function (e) { e.stopPropagation(); if (!saving) setEdit(null); }} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function (e) { e.stopPropagation(); }} style={{ background: C.surface, borderRadius: 16, padding: 20, maxWidth: 420, width: "100%", border: "2px solid " + C.goldBorder, boxShadow: "0 16px 48px rgba(0,0,0,.3)" }}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Section name (pick a top-level section — its sub-sections inherit this automatically; case/whitespace don't matter)")}</div>
              <input value={edit.section_label} list="section-timing-suggestions"
                onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { section_label: v }); }); }}
                style={fld} />
              <datalist id="section-timing-suggestions">
                {sectionNameOptions.map(function (n) { return <option key={n} value={n} />; })}
              </datalist>
            </div>
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Shows this Timings field")}</div>
              <select value={edit.timing_field}
                onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { timing_field: v }); }); }}
                style={fld}>
                {TIMING_FIELD_GROUPS.map(function (g) { return <option key={g.id} value={g.id}>{g.label}{g.end ? " (start–end)" : ""}</option>; })}
              </select>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={save} disabled={saving} style={{ flex: 1, padding: "10px", borderRadius: 10, background: C.gold, color: "#fff", border: "none", fontSize: 13, fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? .6 : 1 }}>{saving ? PT("Saving…") : PT("Save")}</button>
              <button onClick={function () { if (!saving) setEdit(null); }} style={{ padding: "10px 16px", borderRadius: 10, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 13, cursor: "pointer" }}>{PT("Cancel")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
