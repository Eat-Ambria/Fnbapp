// Ambria FnB — Consumption Rules (admin only)
//
// Groups the "shape the per-dish/per-function consumption model" admin
// screens under one Masters tab instead of several separate top-level
// pills — Function Type Mapping and Consumption Coefficients are distinct
// inputs but belong to one feature area. Per-dish Consumption Profile
// (role/% consumption/non-veg offset/base_rate) used to live here as a
// third sub-tab too, but moved into the Recipe SOP modal itself
// (KitchenHub.jsx's sopModal) — editing it here meant searching for and
// adding each of 800+ dishes one at a time; it's now filled in naturally
// while already editing that dish's own SOP.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { FunctionTypeBucketsConfig } from "./FunctionTypeBucketsConfig.jsx";
import { ConsumptionCoefficientsConfig } from "./ConsumptionCoefficientsConfig.jsx";

var SUBTABS = [
  { key: "functionType", icon: "🎫", label: "Function Type Mapping" },
  { key: "coefficients", icon: "⚖️", label: "Consumption Coefficients" },
];

export function ConsumptionRulesConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [subTab, setSubTab] = React.useState("functionType");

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
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>📊 {PT("Consumption Rules")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("The factors a per-dish consumption model multiplies by — which raw LMS occasion types count as which bucket, and the community/alcohol coefficients each bucket applies. A dish's own role/% consumption/base rate is set on its Recipe SOP instead.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "14px 24px 0" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {SUBTABS.map(function (t) {
              return (
                <button key={t.key} onClick={function () { setSubTab(t.key); }}
                  style={{ padding: "7px 13px", borderRadius: 20, border: "1px solid " + (subTab === t.key ? C.gold : C.border), background: subTab === t.key ? C.goldBg : C.darkCard, color: subTab === t.key ? C.gold : C.muted, fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}>
                  {t.icon} {PT(t.label)}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ paddingBottom: 18 }}>
          <FunctionTypeBucketsConfig open={subTab === "functionType"} onClose={function () {}} lang={lang} embedded />
          <ConsumptionCoefficientsConfig open={subTab === "coefficients"} onClose={function () {}} lang={lang} embedded />
        </div>
      </div>
    </div>
  );
}
