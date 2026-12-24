// Ambria FnB — Per-dish Consumption Profile (admin only)
//
// % consumption / role / non-veg-menu offset / base_rate per dish — the
// per-dish inputs behind the veg/non-veg crossover math discussed this
// session (a veg dish's real audience shrinks in a mixed veg+non-veg
// function; role picks which crossover tier applies by default). Schema +
// admin UI only — no yield/production-plan code reads these yet.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";

export var DISH_ROLES = [
  { value: "staple", label: "Staple / filler (dal, rice, roti, raita — eaten regardless of diet mix)" },
  { value: "specialty", label: "Specialty / hero (a standalone veg main — displaced by the non-veg equivalent)" },
  { value: "starter", label: "Starter / snack (competes hardest with non-veg starters)" },
];

// Suggested starting point when a role is first picked — an admin can still
// override the number directly; this only auto-fills while the field is
// still at its untouched default.
var ROLE_DEFAULT_OFFSET = { staple: 0.9, specialty: 0.5, starter: 0.4 };

var fld = { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box" };

export function DishConsumptionProfileConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [err, setErr] = React.useState("");
  var [dishNames, setDishNames] = React.useState([]);
  var [profiles, setProfiles] = React.useState([]); // dish_consumption_profiles rows
  var [search, setSearch] = React.useState("");
  var [edit, setEdit] = React.useState(null); // {dish_name, pct_consumption, role, nonveg_menu_offset, base_rate, base_rate_unit}
  var [saving, setSaving] = React.useState(false);

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      fetchAllRows(function () { return supabase.from("dishes_master").select("dish_name").eq("is_active", true).order("dish_name"); }),
      fetchAllRows(function () { return supabase.from("dish_consumption_profiles").select("*").order("dish_name"); }),
    ]).then(function (res) {
      if (cancelled) return;
      setDishNames((res[0] || []).map(function (d) { return d.dish_name; }));
      setProfiles(res[1] || []);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[DishConsumptionProfileConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  function openDish(dishName) {
    var existing = profiles.filter(function (p) { return p.dish_name === dishName; })[0];
    setEdit(existing
      ? { dish_name: existing.dish_name, pct_consumption: existing.pct_consumption == null ? "" : String(existing.pct_consumption), role: existing.role || "", nonveg_menu_offset: String(existing.nonveg_menu_offset == null ? 1 : existing.nonveg_menu_offset), base_rate: existing.base_rate == null ? "" : String(existing.base_rate), base_rate_unit: existing.base_rate_unit || "g" }
      : { dish_name: dishName, pct_consumption: "", role: "", nonveg_menu_offset: "1", base_rate: "", base_rate_unit: "g" });
    setSearch("");
  }
  function applyRoleDefault(role) {
    setEdit(function (f) {
      var next = Object.assign({}, f, { role: role });
      if (ROLE_DEFAULT_OFFSET[role] != null && (f.nonveg_menu_offset === "" || f.nonveg_menu_offset === "1")) {
        next.nonveg_menu_offset = String(ROLE_DEFAULT_OFFSET[role]);
      }
      return next;
    });
  }

  async function save() {
    if (!edit) return;
    setSaving(true);
    try {
      var payload = {
        dish_name: edit.dish_name,
        pct_consumption: edit.pct_consumption === "" ? null : Math.max(0, Math.min(100, parseFloat(edit.pct_consumption) || 0)),
        role: edit.role || null,
        nonveg_menu_offset: edit.nonveg_menu_offset === "" ? 1 : Math.max(0, parseFloat(edit.nonveg_menu_offset) || 1),
        base_rate: edit.base_rate === "" ? null : (parseFloat(edit.base_rate) || null),
        base_rate_unit: edit.base_rate_unit || "g",
        updated_at: new Date().toISOString(),
      };
      var res = await supabase.from("dish_consumption_profiles").upsert(payload, { onConflict: "dish_name" });
      if (res.error) throw res.error;
      setProfiles(function (rows) {
        var exists = rows.some(function (r) { return r.dish_name === payload.dish_name; });
        return exists
          ? rows.map(function (r) { return r.dish_name === payload.dish_name ? Object.assign({}, r, payload) : r; })
          : rows.concat([payload]).sort(function (a, b) { return a.dish_name < b.dish_name ? -1 : 1; });
      });
      setEdit(null);
    } catch (e) { alert(PT("Save failed: ") + e.message); }
    setSaving(false);
  }
  async function removeProfile(dishName) {
    if (!window.confirm(PT("Remove this dish's consumption profile?") + " \u201c" + dishName + "\u201d")) return;
    try {
      var res = await supabase.from("dish_consumption_profiles").delete().eq("dish_name", dishName);
      if (res.error) throw res.error;
      setProfiles(function (rows) { return rows.filter(function (r) { return r.dish_name !== dishName; }); });
    } catch (e) { alert(PT("Delete failed: ") + e.message); }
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
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>🍽 {PT("Dish Consumption Profiles")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Per-dish inputs for a future consumption model: estimated % of guests who take it, its role (drives the veg/non-veg crossover default), the crossover offset itself, and a calibrated per-guest base rate once known.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflowY: embedded ? "visible" : "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div>
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Search a dish to add or edit its profile")}</div>
                <input value={search} onChange={function (e) { setSearch(e.target.value); }} list="dcp-dishes" placeholder={PT("Start typing a dish name…")} style={fld} />
                <datalist id="dcp-dishes">{dishNames.map(function (n) { return <option key={n} value={n} />; })}</datalist>
                {search && dishNames.indexOf(search) !== -1 && (
                  <button onClick={function () { openDish(search); }} style={{ marginTop: 8, padding: "6px 12px", borderRadius: 8, background: C.gold, color: "#fff", border: "none", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{PT("Edit \u201c") + search + "\u201d"}</button>
                )}
              </div>

              <div style={{ fontSize: 12, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4, marginBottom: 8 }}>{PT("Profiled Dishes")} ({profiles.length})</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {profiles.map(function (p) {
                  return (
                    <div key={p.dish_name} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: C.text }}>{p.dish_name}</div>
                        <div style={{ fontSize: 10, color: C.muted, marginTop: 1 }}>
                          {p.role ? PT(p.role) : PT("no role")} · {PT("offset")} {p.nonveg_menu_offset == null ? 1 : p.nonveg_menu_offset}
                          {p.pct_consumption != null ? " · " + p.pct_consumption + "% " + PT("consumption") : ""}
                          {p.base_rate != null ? " · " + p.base_rate + p.base_rate_unit + "/" + PT("guest") : ""}
                        </div>
                      </div>
                      <button onClick={function () { openDish(p.dish_name); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>✎</button>
                      <button onClick={function () { removeProfile(p.dish_name); }} style={{ padding: "5px 9px", borderRadius: 6, border: "1px solid " + C.redBorder, background: C.redBg, color: C.red, fontSize: 11, cursor: "pointer", flexShrink: 0 }}>🗑</button>
                    </div>
                  );
                })}
                {profiles.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No dishes profiled yet — search one above to start.")}</div>}
              </div>
            </div>
          )}
        </div>
      </div>

      {edit && (
        <div onClick={function (e) { e.stopPropagation(); if (!saving) setEdit(null); }} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div onClick={function (e) { e.stopPropagation(); }} style={{ background: C.surface, borderRadius: 16, padding: 20, maxWidth: 460, width: "100%", border: "2px solid " + C.goldBorder, boxShadow: "0 16px 48px rgba(0,0,0,.3)" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.gold, marginBottom: 12 }}>{edit.dish_name}</div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Role")}</div>
              <select value={edit.role} onChange={function (e) { applyRoleDefault(e.target.value); }} style={fld}>
                <option value="">{PT("— None —")}</option>
                {DISH_ROLES.map(function (r) { return <option key={r.value} value={r.value}>{PT(r.label)}</option>; })}
              </select>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("% consumption (guests who take it)")}</div>
                <input type="number" min="0" max="100" value={edit.pct_consumption} onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { pct_consumption: v }); }); }} style={fld} placeholder="e.g. 65" />
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Non-veg menu offset (β)")}</div>
                <input type="number" min="0" step="0.05" value={edit.nonveg_menu_offset} onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { nonveg_menu_offset: v }); }); }} style={fld} placeholder="1.0" />
              </div>
            </div>
            <div style={{ fontSize: 10, color: C.faint, marginBottom: 12, marginTop: -6 }}>{PT("Applied to non-veg guests' consumption of this dish when the function also serves non-veg. 1.0 = no reduction (e.g. a staple); lower = more displaced by non-veg alternatives.")}</div>

            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10, marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Base rate (per guest)")}</div>
                <input type="number" min="0" step="0.1" value={edit.base_rate} onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { base_rate: v }); }); }} style={fld} placeholder={PT("not yet calibrated")} />
              </div>
              <div>
                <div style={{ fontSize: 11, color: C.muted, marginBottom: 4 }}>{PT("Unit")}</div>
                <select value={edit.base_rate_unit} onChange={function (e) { var v = e.target.value; setEdit(function (f) { return Object.assign({}, f, { base_rate_unit: v }); }); }} style={fld}>
                  <option value="g">{PT("grams")}</option>
                  <option value="pieces">{PT("pieces")}</option>
                  <option value="ml">{PT("ml")}</option>
                </select>
              </div>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={save} disabled={saving} style={{ flex: 1, padding: 12, borderRadius: 10, background: C.green, color: "#fff", border: "none", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: saving ? .6 : 1 }}>{saving ? PT("Saving…") : "💾 " + PT("Save")}</button>
              <button onClick={function () { setEdit(null); }} disabled={saving} style={{ padding: "12px 16px", borderRadius: 10, background: C.bg, border: "1px solid " + C.border, color: C.muted, fontSize: 13, cursor: "pointer" }}>{PT("Cancel")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
