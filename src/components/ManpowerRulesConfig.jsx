// Ambria FnB — Kitchen Manpower Plan rule editor (admin only)
//
// Phase 4 of the Manpower Plan feature: an in-app editor for the two rule
// tables behind the Kitchen Manpower Plan report (kitchen_manpower_base_rules,
// kitchen_manpower_trigger_rules — see src/lib/manpowerPlan.js for how they're
// consumed). Until this existed, correcting a placeholder pax tier (Snacks,
// Tandoor-Fulka) or a dish/section name that doesn't match the live catalogue
// needed a direct SQL edit. Modeled on DeptView.jsx's Service "Staff
// Allocation" rule-editor UI (ref-point rows + per100/per50 fields).
//
// Deliberately its own file/modal rather than folded into AccessManager.jsx's
// existing "Manage Sections & Venues" modal — that one is already a big,
// unrelated master-data editor (departments/sections/venues); this is a
// narrower, separate concern wired in as a sibling admin button instead.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { MANPOWER_COUNTERS } from "../lib/manpowerPlan.js";
import { RECIPE_DB } from "../data/recipeData.js";

var MATCH_TYPES = [
  { value: "dish", label: "Exact dish" },
  { value: "dish_pattern", label: "Dish contains…" },
  { value: "section", label: "Any dish in section" },
];

var fld = { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box" };

function counterLabel(key) {
  var found = MANPOWER_COUNTERS.filter(function (c) { return c.key === key; })[0];
  return found ? found.label : key;
}

// Matches manpowerPlan.js's own dishMatchesRule normalization — matching is
// already case/whitespace-insensitive, so two rules differing only by case
// (e.g. "halwa" vs "Halwa") would both fire and silently double the
// headcount. Catch that here rather than relying on the DB's
// case-SENSITIVE unique constraint to reject it.
function norm(s) { return String(s || "").trim().toLowerCase(); }

export function ManpowerRulesConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [baseRules, setBaseRules] = React.useState([]);
  var [triggerRules, setTriggerRules] = React.useState([]);
  var [sectionNames, setSectionNames] = React.useState([]);
  var [dishNames, setDishNames] = React.useState([]);
  var [dayDishCats, setDayDishCats] = React.useState([]); // recipe_categories rows — drives the Day Sheet's own section pages
  var [catCounterSaving, setCatCounterSaving] = React.useState(null); // catId currently being saved, or null
  var catCounterTokensRef = React.useRef({}); // catId -> latest request's own sequence number, see saveCatCounter
  var [editBase, setEditBase] = React.useState(null); // {counter_key,label,ref,per100,per50}
  var [baseSaving, setBaseSaving] = React.useState(false);
  var [editTrigger, setEditTrigger] = React.useState(null); // full row form, id null for new
  var [triggerSaving, setTriggerSaving] = React.useState(false);
  var [err, setErr] = React.useState("");

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      supabase.from("kitchen_manpower_base_rules").select("*"),
      supabase.from("kitchen_manpower_trigger_rules").select("*").order("counter_key").order("sort_order"),
      // Suggestion sources only (typing aids, not an enforced picker) — a
      // failure here shouldn't make the two actual rule editors unusable.
      fetchAllRows(function () { return supabase.from("dish_catalogue_sections").select("name").order("name"); }).catch(function (e) { console.error("[ManpowerRulesConfig] section-name suggestions failed to load", e); return []; }),
      fetchAllRows(function () { return supabase.from("dishes_master").select("dish_name").eq("is_active", true).order("dish_name"); }).catch(function (e) { console.error("[ManpowerRulesConfig] dish-name suggestions failed to load", e); return []; }),
      fetchAllRows(function () { return supabase.from("recipe_categories").select("id, name, icon, sort_order, manpower_counter").order("sort_order"); }).catch(function (e) { console.error("[ManpowerRulesConfig] recipe_categories load failed", e); return []; }),
    ]).then(function (res) {
      if (cancelled) return;
      var firstError = [res[0], res[1]].map(function (r) { return r && r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;
      setBaseRules((res[0].data || []).slice().sort(function (a, b) { return a.counter_key < b.counter_key ? -1 : 1; }));
      setTriggerRules(res[1].data || []);
      setSectionNames((res[2] || []).map(function (s) { return s.name; }));
      setDishNames((res[3] || []).map(function (d) { return d.dish_name; }));
      setDayDishCats(res[4] || []);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[ManpowerRulesConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  function openBase(rule) {
    var ref = Array.isArray(rule.ref_data) ? rule.ref_data : [];
    setEditBase({
      counter_key: rule.counter_key, label: rule.label,
      ref: ref.map(function (r) { return Object.assign({}, r); }),
      per100: +rule.per_100 || 0, per50: +rule.per_50 || 0,
    });
  }
  function addRefRow() { setEditBase(function (f) { return Object.assign({}, f, { ref: f.ref.concat([{ pax: 0, staff: 0 }]) }); }); }
  function removeRefRow(i) { setEditBase(function (f) { return Object.assign({}, f, { ref: f.ref.filter(function (_, j) { return j !== i; }) }); }); }
  function updateRef(i, k, v) {
    setEditBase(function (f) {
      var ref = f.ref.slice();
      ref[i] = Object.assign({}, ref[i], { [k]: +v || 0 });
      return Object.assign({}, f, { ref: ref });
    });
  }

  async function saveBase() {
    if (!editBase) return;
    if (editBase.ref.length === 0) { alert(PT("Add at least one reference point.")); return; }
    var sortedRef = editBase.ref.slice().sort(function (a, b) { return a.pax - b.pax; });
    var paxSeen = {};
    for (var i = 0; i < sortedRef.length; i++) {
      if (paxSeen[sortedRef[i].pax]) { alert(PT("Two reference points have the same pax value (") + sortedRef[i].pax + PT(") — remove one before saving.")); return; }
      paxSeen[sortedRef[i].pax] = true;
    }
    setBaseSaving(true);
    try {
      var res = await supabase.from("kitchen_manpower_base_rules").upsert({
        counter_key: editBase.counter_key, label: editBase.label,
        ref_data: sortedRef, per_100: editBase.per100, per_50: editBase.per50,
        updated_at: new Date().toISOString(),
      }, { onConflict: "counter_key" });
      if (res.error) throw res.error;
      setBaseRules(function (rows) {
        return rows.map(function (r) {
          return r.counter_key === editBase.counter_key
            ? Object.assign({}, r, { label: editBase.label, ref_data: sortedRef, per_100: editBase.per100, per_50: editBase.per50 })
            : r;
        });
      });
      setEditBase(null);
    } catch (e) { alert(PT("Save failed: ") + e.message); }
    setBaseSaving(false);
  }

  function openNewTrigger() {
    var nextSort = (triggerRules.reduce(function (m, r) { return Math.max(m, +r.sort_order || 0); }, 0)) + 10;
    setEditTrigger({ id: null, counter_key: MANPOWER_COUNTERS[0].key, label: "", match_type: "dish_pattern", match_value: "", headcount: 1, share_group: "", sort_order: nextSort, is_active: true });
  }
  function openEditTrigger(row) {
    setEditTrigger({
      id: row.id, counter_key: row.counter_key, label: row.label, match_type: row.match_type,
      match_value: row.match_value, headcount: +row.headcount || 0, share_group: row.share_group || "",
      sort_order: +row.sort_order || 0, is_active: row.is_active !== false,
    });
  }
  async function saveTrigger() {
    if (!editTrigger || !editTrigger.label.trim() || !editTrigger.match_value.trim()) {
      alert(PT("Label and match value are required."));
      return;
    }
    var dupe = triggerRules.filter(function (r) {
      return r.id !== editTrigger.id
        && r.counter_key === editTrigger.counter_key
        && r.match_type === editTrigger.match_type
        && norm(r.match_value) === norm(editTrigger.match_value);
    })[0];
    if (dupe) {
      alert(PT("Another rule for this counter already matches the same text (\"") + dupe.match_value + PT("\") — matching is case-insensitive, so both would fire and double the headcount. Edit that rule instead, or pick different text."));
      return;
    }
    setTriggerSaving(true);
    try {
      var payload = {
        counter_key: editTrigger.counter_key, label: editTrigger.label.trim(),
        match_type: editTrigger.match_type, match_value: editTrigger.match_value.trim(),
        headcount: +editTrigger.headcount || 0,
        share_group: editTrigger.share_group.trim() || null,
        sort_order: +editTrigger.sort_order || 0,
        is_active: !!editTrigger.is_active,
        updated_at: new Date().toISOString(),
      };
      if (editTrigger.id) {
        var updRes = await supabase.from("kitchen_manpower_trigger_rules").update(payload).eq("id", editTrigger.id);
        if (updRes.error) throw updRes.error;
        var savedId = editTrigger.id;
        setTriggerRules(function (rows) { return rows.map(function (r) { return r.id === savedId ? Object.assign({}, r, payload) : r; }); });
      } else {
        var insRes = await supabase.from("kitchen_manpower_trigger_rules").insert(payload).select();
        if (insRes.error) throw insRes.error;
        setTriggerRules(function (rows) { return rows.concat(insRes.data || []); });
      }
      setEditTrigger(null);
    } catch (e) { alert(PT("Save failed: ") + e.message); }
    setTriggerSaving(false);
  }
  async function deleteTrigger(row) {
    if (!window.confirm(PT("Delete this trigger rule?") + " “" + row.label + "”")) return;
    try {
      var res = await supabase.from("kitchen_manpower_trigger_rules").delete().eq("id", row.id);
      if (res.error) throw res.error;
      setTriggerRules(function (rows) { return rows.filter(function (r) { return r.id !== row.id; }); });
    } catch (e) { alert(PT("Delete failed: ") + e.message); }
  }
  // A Day Sheet section page (recipe_categories row) -> which Manpower Plan
  // counter its functions' headcount should be read from, shown above each
  // function on that section's own printed page. NOT guessable from the
  // section's own name (confirmed against the real production category list:
  // "Main Course", "Add-On Counters", "APC", "Salads", "European Desserts"
  // have no obvious counter) — same "admin maps it, or it shows nothing"
  // philosophy as section_timing_map. Auto-saves on change (a plain select
  // per fixed row, not an add/edit/delete list like the rules above) since
  // every recipe_categories row already exists and is managed elsewhere.
  async function saveCatCounter(catId, counterKey) {
    // Guards against an out-of-order response: the select is disabled while
    // ITS OWN save is in flight, but nothing stops a second edit landing in
    // the tiny window before that disable actually paints — if the earlier
    // request's response then arrives after the later one's, it must not
    // clobber the later (already-successful) value back to the stale one,
    // in either the DB row or the in-memory RECIPE_DB.cats mirror. Caught by
    // adversarial review.
    var myToken = (catCounterTokensRef.current[catId] || 0) + 1;
    catCounterTokensRef.current[catId] = myToken;
    setCatCounterSaving(catId);
    var prev = dayDishCats;
    setDayDishCats(function (rows) { return rows.map(function (r) { return r.id === catId ? Object.assign({}, r, { manpower_counter: counterKey || null }) : r; }); });
    try {
      var res = await supabase.from("recipe_categories").update({ manpower_counter: counterKey || null }).eq("id", catId);
      if (res.error) throw res.error;
      if (catCounterTokensRef.current[catId] !== myToken) return; // superseded by a later edit — leave its own result alone
      // Also patch the in-memory copy Day Sheet pages actually read from
      // (RECIPE_DB.cats, hydrated once at boot — see recipeData.js) so this
      // same open session's next Day Sheet print reflects the change with no
      // reload, same as KitchenHub.jsx's own rename/icon edits do.
      var liveCat = RECIPE_DB.cats.find(function (c) { return c.id === catId; });
      if (liveCat) liveCat.manpowerCounter = counterKey || null;
    } catch (e) {
      if (catCounterTokensRef.current[catId] !== myToken) return;
      setDayDishCats(prev);
      alert(PT("Save failed: ") + e.message);
    }
    if (catCounterTokensRef.current[catId] === myToken) setCatCounterSaving(null);
  }
  async function toggleTriggerActive(row) {
    var next = row.is_active === false;
    try {
      var res = await supabase.from("kitchen_manpower_trigger_rules").update({ is_active: next, updated_at: new Date().toISOString() }).eq("id", row.id);
      if (res.error) throw res.error;
      setTriggerRules(function (rows) { return rows.map(function (r) { return r.id === row.id ? Object.assign({}, r, { is_active: next }) : r; }); });
    } catch (e) { alert(PT("Update failed: ") + e.message); }
  }

  if (!open) return null;

  var shellStyle = embedded ? {} : { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(12,20,16,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" };
  var panelStyle = embedded
    ? { background: C.surface, borderRadius: 16, width: "100%", border: "1px solid " + C.border }
    : { background: C.surface, borderRadius: 16, width: "100%", maxWidth: 720, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(0,0,0,.25)" };

  return (
    <div onClick={embedded ? undefined : onClose} style={shellStyle}>
      <div onClick={embedded ? undefined : function (e) { e.stopPropagation(); }} style={panelStyle}>
        <div style={{ padding: "20px 24px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>🍽 {PT("Manpower Plan Rules")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Pax-tier base crew and dish/section add-ons behind the Kitchen Manpower Plan report. Changes apply the next time the report is opened.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflowY: embedded ? "visible" : "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4, marginBottom: 8 }}>{PT("Pax-Tier Base Crew")}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 22 }}>
                {baseRules.map(function (rule) {
                  var ref = Array.isArray(rule.ref_data) ? rule.ref_data : [];
                  return (
                    <button key={rule.counter_key} onClick={function () { openBase(rule); }}
                      style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg, cursor: "pointer", textAlign: "left" }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.text }}>{rule.label}</div>
                      <div style={{ fontSize: 10, color: C.muted, marginTop: 2 }}>
                        {ref.map(function (r) { return r.pax + "→" + r.staff; }).join(" · ") || PT("no reference points")}
                        {(rule.per_100 || rule.per_50) ? (" · +" + rule.per_100 + "/100 +" + rule.per_50 + "/50") : ""}
                      </div>
                    </button>
                  );
                })}
                {baseRules.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No base rules yet — run the Manpower Plan migration first.")}</div>}
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4 }}>{PT("Dish / Section Add-ons")}</div>
                <button onClick={openNewTrigger} style={{ padding: "6px 12px", borderRadius: 8, background: C.gold, color: "#fff", border: "none", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>+ {PT("Add rule")}</button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {triggerRules.map(function (row) {
                  var isOff = row.is_active === false;
                  return (
                    <div key={row.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, background: isOff ? C.bg : C.surface, opacity: isOff ? .55 : 1 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: C.gold, background: C.goldBg, border: "1px solid " + C.goldBorder, borderRadius: 6, padding: "3px 7px", flexShrink: 0 }}>{counterLabel(row.counter_key)}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.text }}>{row.label} <span style={{ fontWeight: 400, color: C.muted }}>+{row.headcount}</span></div>
                        <div style={{ fontSize: 10, color: C.muted, marginTop: 1 }}>
                          {row.match_type === "section" ? PT("any dish in section") : row.match_type === "dish" ? PT("exact dish") : PT("dish contains")}: "{row.match_value}"
                          {row.share_group && <span> · {PT("shared group")}: {row.share_group}</span>}
                        </div>
                      </div>
                      <button onClick={function () { toggleTriggerActive(row); }} title={isOff ? PT("Enable") : PT("Disable")}
                        style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>{isOff ? "⏸" : "✓"}</button>
                      <button onClick={function () { openEditTrigger(row); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>✎</button>
                      <button onClick={function () { deleteTrigger(row); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.redBorder, background: C.redBg, color: C.red, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>🗑</button>
                    </div>
                  );
                })}
                {triggerRules.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No trigger rules yet.")}</div>}
              </div>

              <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4, marginTop: 22, marginBottom: 2 }}>{PT("Day Sheet Section → Counter")}</div>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 8 }}>{PT("Which counter's headcount shows above each function on that Day Sheet section's own page. Leave as \"— None —\" to show nothing for that section.")}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {dayDishCats.map(function (cat) {
                  return (
                    <div key={cat.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }}>
                      <div style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: C.text }}>{cat.icon} {cat.name}</div>
                      <select value={cat.manpower_counter || ""} disabled={catCounterSaving === cat.id}
                        onChange={function (e) { saveCatCounter(cat.id, e.target.value); }}
                        style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid " + C.border, fontSize: 11, color: C.text, background: C.bg }}>
                        <option value="">{PT("— None —")}</option>
                        {MANPOWER_COUNTERS.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
                      </select>
                    </div>
                  );
                })}
                {dayDishCats.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No Day Sheet sections found.")}</div>}
              </div>
            </div>
          )}
        </div>
      </div>

      {editBase && (
        <div onClick={function (e) { e.stopPropagation(); if (!baseSaving) setEditBase(null); }} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function (e) { e.stopPropagation(); }} style={{ background: C.surface, borderRadius: 16, padding: 20, maxWidth: 420, width: "100%", border: "2px solid " + C.goldBorder, boxShadow: "0 16px 48px rgba(0,0,0,.3)" }}>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Label")}</div>
              <input value={editBase.label} onChange={function (e) { var v = e.target.value; setEditBase(function (f) { return Object.assign({}, f, { label: v }); }); }} style={fld} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Staff per +100 pax")}</div>
                <input type="number" value={editBase.per100} onChange={function (e) { var v = +e.target.value || 0; setEditBase(function (f) { return Object.assign({}, f, { per100: v }); }); }} style={fld} />
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Staff per +50 pax")}</div>
                <input type="number" value={editBase.per50} onChange={function (e) { var v = +e.target.value || 0; setEditBase(function (f) { return Object.assign({}, f, { per50: v }); }); }} style={fld} />
              </div>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.text, marginBottom: 6 }}>{PT("Reference Points (pax → staff)")}</div>
            {editBase.ref.map(function (r, i) {
              return (
                <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                  <input type="number" value={r.pax} onChange={function (e) { updateRef(i, "pax", e.target.value); }} placeholder={PT("Pax")} style={Object.assign({}, fld, { flex: 1 })} />
                  <input type="number" value={r.staff} onChange={function (e) { updateRef(i, "staff", e.target.value); }} placeholder={PT("Staff")} style={Object.assign({}, fld, { flex: 1 })} />
                  <button onClick={function () { removeRefRow(i); }} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid " + C.redBorder, background: C.redBg, color: C.red, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>✕</button>
                </div>
              );
            })}
            <button onClick={addRefRow} style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, cursor: "pointer", marginBottom: 14 }}>+ {PT("Add Reference Point")}</button>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={saveBase} disabled={baseSaving} style={{ flex: 1, padding: 12, borderRadius: 10, background: C.green, color: "#fff", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: baseSaving ? .6 : 1 }}>{baseSaving ? PT("Saving…") : "💾 " + PT("Save")}</button>
              <button onClick={function () { setEditBase(null); }} disabled={baseSaving} style={{ padding: "12px 16px", borderRadius: 10, background: C.bg, border: "1px solid " + C.border, color: C.muted, fontSize: 13, cursor: "pointer" }}>{PT("Cancel")}</button>
            </div>
          </div>
        </div>
      )}

      {editTrigger && (
        <div onClick={function (e) { e.stopPropagation(); if (!triggerSaving) setEditTrigger(null); }} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function (e) { e.stopPropagation(); }} style={{ background: C.surface, borderRadius: 16, padding: 20, maxWidth: 440, width: "100%", border: "2px solid " + C.goldBorder, boxShadow: "0 16px 48px rgba(0,0,0,.3)" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.gold, marginBottom: 12 }}>{editTrigger.id ? PT("Edit Rule") : PT("New Rule")}</div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Counter")}</div>
                <select value={editTrigger.counter_key} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { counter_key: v }); }); }} style={fld}>
                  {MANPOWER_COUNTERS.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Match type")}</div>
                <select value={editTrigger.match_type} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { match_type: v }); }); }} style={fld}>
                  {MATCH_TYPES.map(function (m) { return <option key={m.value} value={m.value}>{PT(m.label)}</option>; })}
                </select>
              </div>
            </div>

            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT('Label (shown on the report, e.g. "Dimsum station")')}</div>
              <input value={editTrigger.label} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { label: v }); }); }} style={fld} />
            </div>

            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>
                {editTrigger.match_type === "section" ? PT("Catalogue section") : PT("Dish name / text to match")}
              </div>
              {editTrigger.match_type === "section" ? (
                <React.Fragment>
                  <input value={editTrigger.match_value} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { match_value: v }); }); }} list="mpr-sections" style={fld} placeholder={PT("Start typing a section name…")} />
                  <datalist id="mpr-sections">{sectionNames.map(function (n) { return <option key={n} value={n} />; })}</datalist>
                </React.Fragment>
              ) : (
                <React.Fragment>
                  <input value={editTrigger.match_value} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { match_value: v }); }); }} list="mpr-dishes" style={fld} placeholder={PT("Start typing a dish name…")} />
                  <datalist id="mpr-dishes">{dishNames.map(function (n) { return <option key={n} value={n} />; })}</datalist>
                </React.Fragment>
              )}
              {editTrigger.match_type === "dish_pattern" && <div style={{ fontSize: 10, color: C.faint, marginTop: 3 }}>{PT('Matches any dish whose name contains this text (case-insensitive) — pick a real dish above, or type a shorter fragment like "halwa" to catch every variant.')}</div>}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Headcount")}</div>
                <input type="number" value={editTrigger.headcount} onChange={function (e) { var v = +e.target.value || 0; setEditTrigger(function (f) { return Object.assign({}, f, { headcount: v }); }); }} style={fld} />
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Sort order")}</div>
                <input type="number" value={editTrigger.sort_order} onChange={function (e) { var v = +e.target.value || 0; setEditTrigger(function (f) { return Object.assign({}, f, { sort_order: v }); }); }} style={fld} />
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Shared group")}</div>
                <input value={editTrigger.share_group} onChange={function (e) { var v = e.target.value; setEditTrigger(function (f) { return Object.assign({}, f, { share_group: v }); }); }} placeholder={PT("optional")} style={fld} />
              </div>
            </div>
            <div style={{ fontSize: 10, color: C.faint, marginBottom: 12 }}>{PT("Rules sharing the same group fire at most once between them (e.g. Vol-au-vent + Bruschetta both present still only adds the headcount once).")}</div>

            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: C.muted, marginBottom: 14, cursor: "pointer" }}>
              <input type="checkbox" checked={editTrigger.is_active} onChange={function (e) { var v = e.target.checked; setEditTrigger(function (f) { return Object.assign({}, f, { is_active: v }); }); }} /> {PT("Active")}
            </label>

            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={saveTrigger} disabled={triggerSaving} style={{ flex: 1, padding: 12, borderRadius: 10, background: C.green, color: "#fff", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: triggerSaving ? .6 : 1 }}>{triggerSaving ? PT("Saving…") : "💾 " + PT("Save")}</button>
              <button onClick={function () { setEditTrigger(null); }} disabled={triggerSaving} style={{ padding: "12px 16px", borderRadius: 10, background: C.bg, border: "1px solid " + C.border, color: C.muted, fontSize: 13, cursor: "pointer" }}>{PT("Cancel")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
