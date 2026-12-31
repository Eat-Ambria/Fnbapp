// Ambria FnB — admin "master" editor for the Service Manpower Plan's "Menu
// by Section" print (MenuSectionChecklistPrint.jsx).
//
// Two independent masters, both admin-editable (see
// supabase/migrations/20261213040000_service_menu_section_categories.sql):
//  - Which of the 6 fixed buckets (src/lib/serviceMenuCategories.js) each
//    real top-level catalogue section rolls up into. Only top-level
//    sections are listed — a subsection inherits its parent's bucket at
//    read time (serviceMenuCategories.js's topSectionIdFor), so there's
//    nothing to assign it here.
//  - The standing "keep in mind" reminder text per bucket, reference-only
//    (no per-function tick-off — see MenuSectionChecklistPrint.jsx's own
//    comment for why).
//
// Deliberately its own file/tab rather than folded into the existing
// "Service Checklist" master (AccessManager.jsx's checklist items are a
// flat, non-categorized list for a different screen, ODCModule.jsx's phase
// checklists) — same reasoning ManpowerRulesConfig.jsx gives for staying
// separate from "Manage Sections & Venues".
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { MENU_CATEGORIES } from "../lib/serviceMenuCategories.js";

var fld = { width: "100%", padding: "7px 9px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box" };

export function MenuSectionCategoryConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [err, setErr] = React.useState("");
  var [sections, setSections] = React.useState([]);
  var [sectionMap, setSectionMap] = React.useState({}); // section_id -> category_key
  var [reminders, setReminders] = React.useState({}); // category_key -> [{id,label,multi_check}]
  var [newReminderText, setNewReminderText] = React.useState({}); // category_key -> draft text
  var [newReminderMultiCheck, setNewReminderMultiCheck] = React.useState({}); // category_key -> draft "check 3x" flag
  var [savingSection, setSavingSection] = React.useState(null);
  var [editingKey, setEditingKey] = React.useState(null); // "categoryKey:id" of the reminder row being edited, or null
  var [editText, setEditText] = React.useState("");

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      fetchAllRows(function () { return supabase.from("dish_catalogue_sections").select("id, name, parent_section_id").order("sort_order"); }),
      supabase.from("service_menu_category_map").select("section_id, category_key"),
      supabase.from("service_menu_category_checklist").select("id, category_key, label, sort_order, multi_check").order("sort_order"),
    ]).then(function (res) {
      if (cancelled) return;
      var topSections = (res[0] || []).filter(function (s) { return !s.parent_section_id; });
      var mapErr = res[1] && res[1].error;
      var remErr = res[2] && res[2].error;
      if (mapErr) throw mapErr;
      if (remErr) throw remErr;
      var m = {};
      (res[1].data || []).forEach(function (r) { m[r.section_id] = r.category_key; });
      var rem = {};
      MENU_CATEGORIES.forEach(function (c) { rem[c.key] = []; });
      (res[2].data || []).forEach(function (r) { if (rem[r.category_key]) rem[r.category_key].push(r); });
      setSections(topSections.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }));
      setSectionMap(m);
      setReminders(rem);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[MenuSectionCategoryConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  async function setSectionCategory(section, categoryKey) {
    setSavingSection(section.id);
    try {
      if (!categoryKey) {
        var delRes = await supabase.from("service_menu_category_map").delete().eq("section_id", section.id);
        if (delRes.error) throw delRes.error;
        setSectionMap(function (m) { var next = Object.assign({}, m); delete next[section.id]; return next; });
      } else {
        var upRes = await supabase.from("service_menu_category_map").upsert({ section_id: section.id, category_key: categoryKey, updated_at: new Date().toISOString() }, { onConflict: "section_id" });
        if (upRes.error) throw upRes.error;
        setSectionMap(function (m) { return Object.assign({}, m, { [section.id]: categoryKey }); });
      }
    } catch (e) { alert(PT("Save failed: ") + e.message); }
    setSavingSection(null);
  }

  async function addReminder(categoryKey) {
    var text = (newReminderText[categoryKey] || "").trim();
    if (!text) return;
    var nextSort = (reminders[categoryKey] || []).reduce(function (m, r) { return Math.max(m, +r.sort_order || 0); }, 0) + 10;
    try {
      var res = await supabase.from("service_menu_category_checklist").insert({ category_key: categoryKey, label: text, sort_order: nextSort, multi_check: !!newReminderMultiCheck[categoryKey] }).select();
      if (res.error) throw res.error;
      setReminders(function (r) { return Object.assign({}, r, { [categoryKey]: (r[categoryKey] || []).concat(res.data || []) }); });
      setNewReminderText(function (t) { return Object.assign({}, t, { [categoryKey]: "" }); });
      setNewReminderMultiCheck(function (t) { return Object.assign({}, t, { [categoryKey]: false }); });
    } catch (e) { alert(PT("Add failed: ") + e.message); }
  }

  async function toggleMultiCheck(categoryKey, row) {
    var next = !row.multi_check;
    try {
      var res = await supabase.from("service_menu_category_checklist").update({ multi_check: next }).eq("id", row.id).select();
      if (res.error) throw res.error;
      setReminders(function (r) {
        return Object.assign({}, r, {
          [categoryKey]: (r[categoryKey] || []).map(function (x) { return x.id === row.id ? Object.assign({}, x, { multi_check: next }) : x; })
        });
      });
    } catch (e) { alert(PT("Save failed: ") + e.message); }
  }

  async function deleteReminder(categoryKey, row) {
    try {
      var res = await supabase.from("service_menu_category_checklist").delete().eq("id", row.id);
      if (res.error) throw res.error;
      setReminders(function (r) { return Object.assign({}, r, { [categoryKey]: (r[categoryKey] || []).filter(function (x) { return x.id !== row.id; }) }); });
    } catch (e) { alert(PT("Delete failed: ") + e.message); }
  }

  function startEditReminder(categoryKey, row) {
    setEditingKey(categoryKey + ":" + row.id);
    setEditText(row.label);
  }

  function cancelEditReminder() {
    setEditingKey(null);
    setEditText("");
  }

  async function saveEditReminder(categoryKey, row) {
    var text = editText.trim();
    if (!text || text === row.label) { cancelEditReminder(); return; }
    try {
      var res = await supabase.from("service_menu_category_checklist").update({ label: text }).eq("id", row.id).select();
      if (res.error) throw res.error;
      setReminders(function (r) {
        return Object.assign({}, r, {
          [categoryKey]: (r[categoryKey] || []).map(function (x) { return x.id === row.id ? Object.assign({}, x, { label: text }) : x; })
        });
      });
      cancelEditReminder();
    } catch (e) { alert(PT("Save failed: ") + e.message); }
  }

  if (!open) return null;

  var shellStyle = embedded ? {} : { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(12,20,16,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" };
  var panelStyle = embedded
    ? { background: C.surface, borderRadius: 16, width: "100%", border: "1px solid " + C.border }
    : { background: C.surface, borderRadius: 16, width: "100%", maxWidth: 760, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(0,0,0,.25)" };

  return (
    <div onClick={embedded ? undefined : onClose} style={shellStyle}>
      <div onClick={embedded ? undefined : function (e) { e.stopPropagation(); }} style={panelStyle}>
        <div style={{ padding: "20px 24px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>🗒 {PT("Menu Section Categories")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Which real menu section rolls into each of the 6 buckets on the Service Manpower Plan's \"Menu by Section\" view, and the standing reminders shown under each.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflowY: embedded ? "visible" : "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4, marginBottom: 8 }}>{PT("Section → Category Mapping")}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 24 }}>
                {sections.map(function (sec) {
                  return (
                    <div key={sec.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.darkCard }}>
                      <span style={{ flex: 1, fontSize: 12.5, color: C.text }}>{sec.name}</span>
                      <select value={sectionMap[sec.id] || ""} disabled={savingSection === sec.id}
                        onChange={function (e) { setSectionCategory(sec, e.target.value || null); }}
                        style={Object.assign({}, fld, { width: 220 })}>
                        <option value="">{PT("— none —")}</option>
                        {MENU_CATEGORIES.map(function (c) { return <option key={c.key} value={c.key}>{PT(c.label)}</option>; })}
                      </select>
                    </div>
                  );
                })}
                {sections.length === 0 && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("No top-level menu sections found.")}</div>}
              </div>

              <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4, marginBottom: 8 }}>{PT("Standing Reminders Per Bucket")}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                {MENU_CATEGORIES.map(function (cat) {
                  var rows = reminders[cat.key] || [];
                  return (
                    <div key={cat.key} style={{ border: "1px solid " + C.border, borderRadius: 10, padding: 10, background: C.darkCard }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: C.text, marginBottom: 6 }}>{PT(cat.label)}</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 6 }}>
                        {rows.map(function (r) {
                          var rowKey = cat.key + ":" + r.id;
                          if (editingKey === rowKey) {
                            return (
                              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <input type="text" autoFocus value={editText}
                                  onChange={function (e) { setEditText(e.target.value); }}
                                  onKeyDown={function (e) { if (e.key === "Enter") saveEditReminder(cat.key, r); if (e.key === "Escape") cancelEditReminder(); }}
                                  style={Object.assign({}, fld, { flex: 1, padding: "5px 7px" })} />
                                <button onClick={function () { saveEditReminder(cat.key, r); }}
                                  style={{ border: "none", background: "transparent", color: C.gold, cursor: "pointer", fontSize: 13 }}>✓</button>
                                <button onClick={cancelEditReminder}
                                  style={{ border: "none", background: "transparent", color: C.muted, cursor: "pointer", fontSize: 13 }}>✕</button>
                              </div>
                            );
                          }
                          return (
                            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ flex: 1, fontSize: 12, color: C.text }}>{r.label}</span>
                              <button onClick={function () { toggleMultiCheck(cat.key, r); }}
                                title={PT("Check this item 3 times — Before, During and After Service — instead of once")}
                                style={{
                                  border: "1px solid " + (r.multi_check ? C.gold : C.border),
                                  background: r.multi_check ? C.goldBg : "transparent",
                                  color: r.multi_check ? C.gold : C.muted,
                                  borderRadius: 20, padding: "2px 8px", fontSize: 10.5, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap"
                                }}>3×</button>
                              <button onClick={function () { startEditReminder(cat.key, r); }}
                                style={{ border: "none", background: "transparent", color: C.muted, cursor: "pointer", fontSize: 12 }}>✎</button>
                              <button onClick={function () { deleteReminder(cat.key, r); }}
                                style={{ border: "none", background: "transparent", color: C.muted, cursor: "pointer", fontSize: 13 }}>✕</button>
                            </div>
                          );
                        })}
                        {rows.length === 0 && <div style={{ fontSize: 11.5, color: C.muted, fontStyle: "italic" }}>{PT("No reminders yet.")}</div>}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                        <input type="text" placeholder={PT("Add a reminder…")} value={newReminderText[cat.key] || ""}
                          onChange={function (e) { setNewReminderText(function (t) { return Object.assign({}, t, { [cat.key]: e.target.value }); }); }}
                          onKeyDown={function (e) { if (e.key === "Enter") addReminder(cat.key); }}
                          style={Object.assign({}, fld, { flex: 1 })} />
                        <button onClick={function () { addReminder(cat.key); }}
                          style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid " + C.gold, background: C.goldBg, color: C.gold, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>{PT("Add")}</button>
                      </div>
                      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: C.muted, cursor: "pointer" }}>
                        <input type="checkbox" checked={!!newReminderMultiCheck[cat.key]}
                          onChange={function (e) { var checked = e.target.checked; setNewReminderMultiCheck(function (t) { return Object.assign({}, t, { [cat.key]: checked }); }); }} />
                        {PT("Check this new item 3 times — Before, During and After Service")}
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
