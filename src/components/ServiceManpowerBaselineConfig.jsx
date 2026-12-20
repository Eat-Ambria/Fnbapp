// Ambria FnB — Service Manpower Plan baseline editor (admin only), Phase 1
// of the Service Manpower Plan feature (see src/lib/serviceManpowerPlan.js
// for the field list/profile-resolution rule, and
// supabase/migrations/20261211000000_service_manpower_baselines.sql for the
// table this reads/writes).
//
// Two profiles ("Multi-Cuisine" — also the fallback for every other
// package — and "Luxury"), each with its own admin-editable list of pax
// breakpoints and, per "particular" (Snacks Pick-up, Soft Drink, ...), a
// Waiter and a Captain headcount at each breakpoint. Modeled on
// ManpowerRulesConfig.jsx's modal shell/edit pattern (same C tokens, same
// load-once-per-open, no live realtime subscription — a single admin edits
// this at a time, same as that screen).
//
// Phase 2 (pick a date -> pick an event -> compute/override its own
// manpower from these baselines) is separate, later work — this modal is
// only the master-control/baseline-building UI the user asked for first.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { SERVICE_MANPOWER_FIELDS, SERVICE_MANPOWER_ROLES, SERVICE_MANPOWER_PROFILES } from "../lib/serviceManpowerPlan.js";

var fld = { width: "100%", padding: "7px 8px", borderRadius: 8, border: "1px solid " + C.border, fontSize: 12, color: C.text, background: C.bg, boxSizing: "border-box", textAlign: "center" };

function emptyRoleValues(n) {
  var out = { waiter: [], captain: [] };
  for (var i = 0; i < n; i++) { out.waiter.push(0); out.captain.push(0); }
  return out;
}

// Pads/trims every field's waiter/captain arrays to match the current
// breakpoint count — covers rows added to SERVICE_MANPOWER_FIELDS after a
// profile was first saved, or a breakpoint add/remove that hasn't been
// reflected into `values` yet.
function normalizeValues(values, breakpointCount) {
  var out = {};
  SERVICE_MANPOWER_FIELDS.forEach(function (f) {
    var v = (values && values[f.key]) || {};
    var waiter = Array.isArray(v.waiter) ? v.waiter.slice() : [];
    var captain = Array.isArray(v.captain) ? v.captain.slice() : [];
    while (waiter.length < breakpointCount) waiter.push(0);
    while (captain.length < breakpointCount) captain.push(0);
    out[f.key] = { waiter: waiter.slice(0, breakpointCount), captain: captain.slice(0, breakpointCount) };
  });
  return out;
}

export function ServiceManpowerBaselineConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [view, setView] = React.useState("baselines"); // 'baselines' | 'vendors'
  var [loading, setLoading] = React.useState(true);
  var [err, setErr] = React.useState("");
  var [rowsByProfile, setRowsByProfile] = React.useState({}); // profile_key -> { pax_breakpoints, values }
  var [activeProfile, setActiveProfile] = React.useState(SERVICE_MANPOWER_PROFILES[0].key);
  var [saving, setSaving] = React.useState(false);

  // Outside-vendor roster (name + contact number) who supply Waiters/
  // Captains on function days. Own load/CRUD, independent of the pax-tier
  // baselines above -- same "edit locally, commit on blur" convention as
  // the rest of this screen, no realtime (single admin edits this at a
  // time, matching every other master editor in this app).
  var [vendors, setVendors] = React.useState([]);
  var [vendorsLoading, setVendorsLoading] = React.useState(true);
  var [vendorsErr, setVendorsErr] = React.useState("");
  var [newVendorName, setNewVendorName] = React.useState("");
  var [newVendorContact, setNewVendorContact] = React.useState("");
  var [editingVendorId, setEditingVendorId] = React.useState(null);

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    supabase.from("service_manpower_baselines").select("*").then(function (res) {
      if (cancelled) return;
      if (res.error) throw res.error;
      var byProfile = {};
      (res.data || []).forEach(function (r) {
        var bp = Array.isArray(r.pax_breakpoints) ? r.pax_breakpoints.slice() : [];
        byProfile[r.profile_key] = { pax_breakpoints: bp, values: normalizeValues(r.values, bp.length) };
      });
      // Any profile with no row yet (migration not run / row deleted) still
      // renders editable, empty — saveActive() upserts it on first edit.
      SERVICE_MANPOWER_PROFILES.forEach(function (p) {
        if (!byProfile[p.key]) byProfile[p.key] = { pax_breakpoints: [200, 400, 600], values: normalizeValues(null, 3) };
      });
      setRowsByProfile(byProfile);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[ServiceManpowerBaselineConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setVendorsLoading(true);
    setVendorsErr("");
    supabase.from("service_vendors").select("*").order("name").then(function (res) {
      if (cancelled) return;
      if (res.error) throw res.error;
      setVendors(res.data || []);
      setVendorsLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[ServiceManpowerBaselineConfig] failed to load vendors", e);
      setVendorsErr((e && e.message) || String(e));
      setVendorsLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  function setVendorField(id, field, value) {
    setVendors(function (cur) { return cur.map(function (v) { return v.id === id ? Object.assign({}, v, { [field]: value }) : v; }); });
  }

  function commitVendor(id) {
    var v = vendors.filter(function (x) { return x.id === id; })[0];
    if (!v) return;
    supabase.from("service_vendors").update({ name: v.name, contact_number: v.contact_number, updated_at: new Date().toISOString() }).eq("id", id).then(function (res) {
      if (res.error) alert(PT("Could not save: ") + res.error.message);
    });
  }

  function addVendor() {
    var name = newVendorName.trim();
    if (!name) return;
    var contact = newVendorContact.trim();
    supabase.from("service_vendors").insert({ name: name, contact_number: contact || null }).select().then(function (res) {
      if (res.error) { alert(PT("Could not add vendor: ") + res.error.message); return; }
      var row = (res.data && res.data[0]) || null;
      if (row) {
        setVendors(function (cur) {
          return cur.concat([row]).sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });
        });
      }
      setNewVendorName("");
      setNewVendorContact("");
    });
  }

  // Returns whether the user actually confirmed the delete (not whether it
  // succeeded — that part is async) so callers can tell a real delete apart
  // from a cancelled confirm, e.g. to avoid exiting edit mode on cancel.
  function deleteVendor(id) {
    var v = vendors.filter(function (x) { return x.id === id; })[0];
    if (!v) return false;
    if (!window.confirm(PT("Delete vendor \"") + v.name + "\"?")) return false;
    supabase.from("service_vendors").delete().eq("id", id).then(function (res) {
      if (res.error) { alert(PT("Could not delete: ") + res.error.message); return; }
      setVendors(function (cur) { return cur.filter(function (x) { return x.id !== id; }); });
    });
    return true;
  }

  var active = rowsByProfile[activeProfile];

  // Only ever called as a plain statement in an event handler — NEVER from
  // inside a setState updater function — so React StrictMode's dev-mode
  // double-invoke of updater functions can't double-fire this network call
  // (bit this project before in EventMenuBuilderView.jsx's boot effect).
  async function persist(profileKey, nextRow) {
    setSaving(true);
    try {
      var profileMeta = SERVICE_MANPOWER_PROFILES.filter(function (p) { return p.key === profileKey; })[0];
      var res = await supabase.from("service_manpower_baselines").upsert({
        profile_key: profileKey,
        label: (profileMeta && profileMeta.label) || profileKey,
        pax_breakpoints: nextRow.pax_breakpoints,
        values: nextRow.values,
        updated_at: new Date().toISOString(),
      }, { onConflict: "profile_key" });
      if (res.error) throw res.error;
    } catch (e) {
      alert(PT("Save failed: ") + e.message);
    }
    setSaving(false);
  }

  // Pure local state update, computed from the CURRENT render's `active`
  // snapshot rather than from inside a setRowsByProfile functional updater —
  // deliberately keeps every setState call here side-effect-free (see
  // `persist`'s own comment). Returns the computed row so callers that need
  // to persist immediately (add/remove breakpoint) don't have to re-read
  // state right after scheduling it.
  function localUpdate(mutator) {
    var next = mutator(active);
    setRowsByProfile(function (byProfile) {
      return Object.assign({}, byProfile, { [activeProfile]: next });
    });
    return next;
  }

  function setCell(fieldKey, roleKey, idx, v) {
    var n = Math.max(0, Math.round(+v) || 0);
    localUpdate(function (cur) {
      var values = Object.assign({}, cur.values);
      var fieldVal = Object.assign({}, values[fieldKey]);
      var arr = fieldVal[roleKey].slice();
      arr[idx] = n;
      fieldVal[roleKey] = arr;
      values[fieldKey] = fieldVal;
      return Object.assign({}, cur, { values: values });
    });
  }

  function setBreakpointPax(idx, v) {
    var n = Math.max(0, Math.round(+v) || 0);
    localUpdate(function (cur) {
      var bp = cur.pax_breakpoints.slice();
      bp[idx] = n;
      return Object.assign({}, cur, { pax_breakpoints: bp });
    });
  }

  // Cell/breakpoint edits only update local state on every keystroke
  // (setCell/setBreakpointPax above) — this is the one place that actually
  // saves, called onBlur, same "edit locally, commit on blur" convention as
  // the rest of this app (e.g. FunctionPlanTab.jsx's commitText/commitNumber)
  // rather than an upsert per keystroke.
  function commitActive() {
    var seen = {};
    for (var i = 0; i < active.pax_breakpoints.length; i++) {
      var p = active.pax_breakpoints[i];
      if (seen[p]) {
        alert(PT("Two pax tiers have the same value (") + p + PT(") — fix that before it saves."));
        return;
      }
      seen[p] = true;
    }
    persist(activeProfile, active);
  }

  function addBreakpoint() {
    var next = localUpdate(function (cur) {
      var bp = cur.pax_breakpoints.slice();
      var nextPax = bp.length > 0 ? (bp[bp.length - 1] + 100) : 100;
      bp.push(nextPax);
      var values = {};
      Object.keys(cur.values).forEach(function (k) {
        values[k] = { waiter: cur.values[k].waiter.concat([0]), captain: cur.values[k].captain.concat([0]) };
      });
      return { pax_breakpoints: bp, values: values };
    });
    persist(activeProfile, next);
  }

  function removeBreakpoint(idx) {
    var next = localUpdate(function (cur) {
      var bp = cur.pax_breakpoints.slice();
      bp.splice(idx, 1);
      var values = {};
      Object.keys(cur.values).forEach(function (k) {
        var w = cur.values[k].waiter.slice(); w.splice(idx, 1);
        var c = cur.values[k].captain.slice(); c.splice(idx, 1);
        values[k] = { waiter: w, captain: c };
      });
      return { pax_breakpoints: bp, values: values };
    });
    persist(activeProfile, next);
  }

  if (!open) return null;

  var shellStyle = embedded ? {} : { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(12,20,16,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" };
  var panelStyle = embedded
    ? { background: C.surface, borderRadius: 16, width: "100%", border: "1px solid " + C.border }
    : { background: C.surface, borderRadius: 16, width: "100%", maxWidth: 1180, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(0,0,0,.25)" };

  return (
    <div onClick={embedded ? undefined : onClose} style={shellStyle}>
      <div onClick={embedded ? undefined : function (e) { e.stopPropagation(); }} style={panelStyle}>
        <div style={{ padding: "20px 24px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>🍽 {PT("Service Manpower Baselines")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
              {PT("Per-pax Waiter/Captain headcount for each service task — the baseline every function's manpower plan starts from. Multi-Cuisine is also the fallback for every package that isn't Luxury.")}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            {saving && <span style={{ fontSize: 11, color: C.muted, fontStyle: "italic" }}>{PT("Saving…")}</span>}
            {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer" }}>{PT("Close")}</button>}
          </div>
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "76vh", overflowY: embedded ? "visible" : "auto" }}>
          <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
            {[{ key: "baselines", icon: "📊", label: "Baselines" }, { key: "vendors", icon: "🚚", label: "Vendors" }].map(function (v) {
              var isActive = v.key === view;
              return (
                <button key={v.key} onClick={function () { setView(v.key); }}
                  style={{ padding: "9px 16px", borderRadius: 10, border: "1px solid " + (isActive ? C.gold : C.border),
                    background: isActive ? C.goldBg : C.darkCard, color: isActive ? C.gold : C.muted,
                    fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  {v.icon} {PT(v.label)}
                </button>
              );
            })}
          </div>

          {view === "vendors" && (
            <div>
              <div style={{ fontSize: 12, color: C.muted, marginBottom: 14 }}>
                {PT("Outside vendors who supply Waiters/Captains on function days — name and a contact number to reach them.")}
              </div>
              {vendorsLoading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
              {!vendorsLoading && vendorsErr && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{vendorsErr}</div>}
              {!vendorsLoading && !vendorsErr && (
                <div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
                    {vendors.map(function (v) {
                      var isEditing = editingVendorId === v.id;
                      return (
                        <div key={v.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, background: C.bg, border: "1px solid " + C.border, borderRadius: 10, padding: "8px 10px" }}>
                          {isEditing ? (
                            <React.Fragment>
                              <div style={{ display: "flex", flexDirection: "column", gap: 1, flex: 1, minWidth: 160 }}>
                                <span style={{ fontSize: 9, color: C.faint, textTransform: "uppercase", letterSpacing: .3 }}>{PT("Vendor name")}</span>
                                <input value={v.name || ""} autoFocus onChange={function (e) { setVendorField(v.id, "name", e.target.value); }} onBlur={function () { commitVendor(v.id); }}
                                  style={{ border: "1px solid " + C.border, borderRadius: 6, background: C.surface, fontSize: 12, color: C.text, padding: "5px 6px", width: "100%", boxSizing: "border-box" }} />
                              </div>
                              <div style={{ display: "flex", flexDirection: "column", gap: 1, width: 170 }}>
                                <span style={{ fontSize: 9, color: C.faint, textTransform: "uppercase", letterSpacing: .3 }}>{PT("Contact number")}</span>
                                <input value={v.contact_number || ""} onChange={function (e) { setVendorField(v.id, "contact_number", e.target.value); }} onBlur={function () { commitVendor(v.id); }}
                                  style={{ border: "1px solid " + C.border, borderRadius: 6, background: C.surface, fontSize: 12, color: C.text, padding: "5px 6px", width: "100%", boxSizing: "border-box" }} />
                              </div>
                              <button onClick={function () { setEditingVendorId(null); }}
                                style={{ marginLeft: "auto", padding: "6px 12px", borderRadius: 8, background: C.goldBg, border: "1px solid " + C.goldBorder, color: C.gold, fontSize: 11, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>✓ {PT("Done")}</button>
                            </React.Fragment>
                          ) : (
                            <React.Fragment>
                              <div style={{ flex: 1, minWidth: 160 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600, color: C.text }}>{v.name || PT("(unnamed vendor)")}</div>
                                {v.contact_number && <div style={{ fontSize: 11, color: C.muted }}>📞 {v.contact_number}</div>}
                              </div>
                              <button onClick={function () { setEditingVendorId(v.id); }}
                                style={{ marginLeft: "auto", padding: "6px 12px", borderRadius: 8, background: C.goldBg, border: "1px solid " + C.goldBorder, color: C.gold, fontSize: 11, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>✏️ {PT("Edit")}</button>
                            </React.Fragment>
                          )}
                          <button onClick={function () { if (deleteVendor(v.id) && isEditing) setEditingVendorId(null); }} title={PT("Delete vendor")} style={{ border: "none", background: "transparent", color: C.faint, cursor: "pointer", fontSize: 13, padding: "6px 8px" }}>✕</button>
                        </div>
                      );
                    })}
                    {vendors.length === 0 && <span style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No vendors yet")}</span>}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input value={newVendorName} onChange={function (e) { setNewVendorName(e.target.value); }}
                      onKeyDown={function (e) { if (e.key === "Enter") addVendor(); }}
                      placeholder={PT("Vendor name") + "…"} style={{ flex: 1, minWidth: 160, padding: "9px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }} />
                    <input value={newVendorContact} onChange={function (e) { setNewVendorContact(e.target.value); }}
                      onKeyDown={function (e) { if (e.key === "Enter") addVendor(); }}
                      placeholder={PT("Contact number") + "…"} style={{ width: 170, padding: "9px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }} />
                    <button onClick={addVendor} style={{ padding: "9px 16px", borderRadius: 8, background: C.gold, color: "#fff", border: "none", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}>+ {PT("Add Vendor")}</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {view === "baselines" && loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {view === "baselines" && !loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {view === "baselines" && !loading && !err && active && (
            <div>
              <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
                {SERVICE_MANPOWER_PROFILES.map(function (p) {
                  var isActive = p.key === activeProfile;
                  return (
                    <button key={p.key} onClick={function () { setActiveProfile(p.key); }}
                      style={{ padding: "9px 16px", borderRadius: 10, border: "1px solid " + (isActive ? C.gold : C.border),
                        background: isActive ? C.goldBg : C.darkCard, color: isActive ? C.gold : C.muted,
                        fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                      {PT(p.label)}
                    </button>
                  );
                })}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4 }}>{PT("Pax Tiers")}</span>
                {active.pax_breakpoints.map(function (pax, i) {
                  return (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <input type="number" value={pax} onChange={function (e) { setBreakpointPax(i, e.target.value); }}
                        onBlur={commitActive}
                        style={Object.assign({}, fld, { width: 70 })} />
                      {active.pax_breakpoints.length > 1 && (
                        <button onClick={function () { removeBreakpoint(i); }} title={PT("Remove this pax tier")}
                          style={{ padding: "4px 7px", borderRadius: 6, border: "1px solid " + C.redBorder, background: C.redBg, color: C.red, fontSize: 10, cursor: "pointer" }}>✕</button>
                      )}
                    </div>
                  );
                })}
                <button onClick={addBreakpoint} style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid " + C.border, background: C.bg, color: C.muted, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>+ {PT("Add pax tier")}</button>
              </div>

              <div style={{ overflowX: "auto", border: "1px solid " + C.border, borderRadius: 10 }}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 480 + active.pax_breakpoints.length * 160 }}>
                  <thead>
                    <tr>
                      <th style={{ position: "sticky", left: 0, background: C.darkCard, padding: "10px 12px", textAlign: "left", fontSize: 11, fontWeight: 700, color: C.muted, borderBottom: "1px solid " + C.border, borderRight: "1px solid " + C.border, zIndex: 1 }}>
                        {PT("Particular")}
                      </th>
                      {active.pax_breakpoints.map(function (pax, i) {
                        return (
                          <th key={i} colSpan={2} style={{ padding: "10px 12px", textAlign: "center", fontSize: 11, fontWeight: 700, color: C.gold, borderBottom: "1px solid " + C.border, borderLeft: "1px solid " + C.border, background: C.goldBg }}>
                            {pax} {PT("pax")}
                          </th>
                        );
                      })}
                    </tr>
                    <tr>
                      <th style={{ position: "sticky", left: 0, background: C.darkCard, borderRight: "1px solid " + C.border, zIndex: 1 }}></th>
                      {active.pax_breakpoints.map(function (_, i) {
                        return SERVICE_MANPOWER_ROLES.map(function (r) {
                          return (
                            <th key={i + "-" + r.key} style={{ padding: "6px 10px", textAlign: "center", fontSize: 10, fontWeight: 600, color: C.muted, borderBottom: "1px solid " + C.border, borderLeft: r.key === "waiter" ? "1px solid " + C.border : "none" }}>
                              {PT(r.label)}
                            </th>
                          );
                        });
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {SERVICE_MANPOWER_FIELDS.map(function (field, rowIdx) {
                      var fieldVal = active.values[field.key] || emptyRoleValues(active.pax_breakpoints.length);
                      return (
                        <tr key={field.key} style={{ background: rowIdx % 2 === 1 ? C.bg : C.surface }}>
                          <td style={{ position: "sticky", left: 0, background: rowIdx % 2 === 1 ? C.bg : C.surface, padding: "8px 12px", fontSize: 12, fontWeight: 600, color: C.text, borderRight: "1px solid " + C.border, whiteSpace: "nowrap" }}>
                            {PT(field.label)}
                          </td>
                          {active.pax_breakpoints.map(function (_, i) {
                            return SERVICE_MANPOWER_ROLES.map(function (r) {
                              return (
                                <td key={i + "-" + r.key} style={{ padding: "6px 8px", borderLeft: r.key === "waiter" ? "1px solid " + C.border : "none" }}>
                                  <input type="number" min="0" value={fieldVal[r.key][i]}
                                    onChange={function (e) { setCell(field.key, r.key, i, e.target.value); }}
                                    onBlur={commitActive}
                                    style={fld} />
                                </td>
                              );
                            });
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ position: "sticky", left: 0, background: C.darkCard, padding: "8px 12px", fontSize: 12, fontWeight: 700, color: C.text, borderRight: "1px solid " + C.border, borderTop: "2px solid " + C.border, whiteSpace: "nowrap" }}>
                        {PT("Total")}
                      </td>
                      {active.pax_breakpoints.map(function (_, i) {
                        return SERVICE_MANPOWER_ROLES.map(function (r) {
                          var total = SERVICE_MANPOWER_FIELDS.reduce(function (sum, field) {
                            var fieldVal = active.values[field.key] || emptyRoleValues(active.pax_breakpoints.length);
                            return sum + (+fieldVal[r.key][i] || 0);
                          }, 0);
                          return (
                            <td key={i + "-" + r.key} style={{ padding: "8px 8px", textAlign: "center", fontSize: 13, fontWeight: 700, color: C.gold, background: C.darkCard, borderTop: "2px solid " + C.border, borderLeft: r.key === "waiter" ? "1px solid " + C.border : "none" }}>
                              {total}
                            </td>
                          );
                        });
                      })}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
