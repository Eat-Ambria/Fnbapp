// Ambria FnB — Community / Alcohol consumption coefficients (admin only)
//
// Per-SOP-section multipliers a future consumption model reads to scale a
// dish's base_rate — one column per guest_community option (see
// FunctionPlanTab.jsx's COMMUNITY_OPTIONS, already captured per event on
// the Function Plan) plus one "Alcohol Served" column (corkage_liquor's
// own boolean, same source). 1.0 = no effect; every cell starts blank
// (saves as 1.0) until an admin tunes it. Schema + admin UI only — no
// yield/production-plan code reads these yet.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { COMMUNITY_OPTIONS } from "./FunctionPlanTab.jsx";

var ALCOHOL_COL = { factor_type: "alcohol", factor_value: "served", label: "Alcohol Served" };

function cellKey(factorType, factorValue, categoryId) { return factorType + "::" + factorValue + "::" + categoryId; }

export function ConsumptionCoefficientsConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [err, setErr] = React.useState("");
  var [categories, setCategories] = React.useState([]);
  var [values, setValues] = React.useState({}); // cellKey -> string (input text)
  var [savingCell, setSavingCell] = React.useState(null);

  var columns = COMMUNITY_OPTIONS.map(function (c) { return { factor_type: "community", factor_value: c, label: c }; }).concat([ALCOHOL_COL]);

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      supabase.from("recipe_categories").select("id, name, icon, sort_order").order("sort_order"),
      supabase.from("consumption_coefficients").select("*"),
    ]).then(function (res) {
      if (cancelled) return;
      var catsRes = res[0], coefRes = res[1];
      if (catsRes.error) throw catsRes.error;
      if (coefRes.error) throw coefRes.error;
      var v = {};
      (coefRes.data || []).forEach(function (r) {
        v[cellKey(r.factor_type, r.factor_value, r.category_id)] = String(r.multiplier);
      });
      setCategories(catsRes.data || []);
      setValues(v);
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[ConsumptionCoefficientsConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  function cellValue(col, catId) {
    var k = cellKey(col.factor_type, col.factor_value, catId);
    return values.hasOwnProperty(k) ? values[k] : "";
  }
  function onCellChange(col, catId, text) {
    var k = cellKey(col.factor_type, col.factor_value, catId);
    setValues(function (v) { return Object.assign({}, v, { [k]: text }); });
  }
  async function onCellBlur(col, catId) {
    var k = cellKey(col.factor_type, col.factor_value, catId);
    var raw = values[k];
    var n = raw === "" || raw == null ? 1 : parseFloat(raw);
    if (!isFinite(n) || n < 0) n = 1;
    setSavingCell(k);
    try {
      var res = await supabase.from("consumption_coefficients").upsert({
        factor_type: col.factor_type, factor_value: col.factor_value, category_id: catId,
        multiplier: n, updated_at: new Date().toISOString(),
      }, { onConflict: "factor_type,factor_value,category_id" });
      if (res.error) throw res.error;
      setValues(function (v) { return Object.assign({}, v, { [k]: String(n) }); });
    } catch (e) {
      alert(PT("Save failed: ") + e.message);
    }
    setSavingCell(null);
  }

  if (!open) return null;

  var shellStyle = embedded ? {} : { position: "fixed", inset: 0, zIndex: 9999, background: "rgba(12,20,16,.5)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" };
  var panelStyle = embedded
    ? { background: C.surface, borderRadius: 16, width: "100%", border: "1px solid " + C.border }
    : { background: C.surface, borderRadius: 16, width: "100%", maxWidth: 1100, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(0,0,0,.25)" };

  var cellInputStyle = { width: 52, padding: "4px 5px", borderRadius: 5, border: "1px solid " + C.border, fontSize: 11, color: C.text, background: C.bg, textAlign: "center" };

  return (
    <div onClick={embedded ? undefined : onClose} style={shellStyle}>
      <div onClick={embedded ? undefined : function (e) { e.stopPropagation(); }} style={panelStyle}>
        <div style={{ padding: "20px 24px", borderBottom: "1px solid " + C.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>⚖️ {PT("Consumption Coefficients")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Per-SOP-section multiplier a future consumption model applies when a function's guest community (Function Plan) or alcohol service (corkage \u201cLiquor being served\u201d) matches. 1.0 = no effect. Blank saves as 1.0.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflow: "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr>
                    <th style={{ position: "sticky", left: 0, background: C.surface, textAlign: "left", padding: "6px 10px", borderBottom: "1px solid " + C.border, fontSize: 10, fontWeight: 700, color: C.muted, textTransform: "uppercase" }}>{PT("SOP Section")}</th>
                    {columns.map(function (col) {
                      return <th key={col.factor_type + col.factor_value} style={{ padding: "6px 6px", borderBottom: "1px solid " + C.border, fontSize: 10, fontWeight: 700, color: col.factor_type === "alcohol" ? C.gold : C.muted, whiteSpace: "nowrap" }}>{PT(col.label)}</th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {categories.map(function (cat) {
                    return (
                      <tr key={cat.id}>
                        <td style={{ position: "sticky", left: 0, background: C.surface, padding: "6px 10px", borderBottom: "1px solid " + C.border, fontSize: 12, fontWeight: 600, color: C.text, whiteSpace: "nowrap" }}>{cat.icon} {cat.name}</td>
                        {columns.map(function (col) {
                          var k = cellKey(col.factor_type, col.factor_value, cat.id);
                          return (
                            <td key={k} style={{ padding: "4px 6px", borderBottom: "1px solid " + C.border, textAlign: "center" }}>
                              <input
                                type="number" step="0.05" min="0" placeholder="1.0"
                                value={cellValue(col, cat.id)}
                                disabled={savingCell === k}
                                onChange={function (e) { onCellChange(col, cat.id, e.target.value); }}
                                onBlur={function () { onCellBlur(col, cat.id); }}
                                style={cellInputStyle}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {categories.length === 0 && (
                    <tr><td colSpan={columns.length + 1} style={{ padding: 10, fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No SOP sections found.")}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
