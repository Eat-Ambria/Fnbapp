// Ambria FnB — Function Type bucket mapping (admin only)
//
// events.type is NOT reliable on its own — lms-sync falls back to the
// literal string "Function" whenever it can't resolve a readable name for
// the raw LMS occasion code (see supabase/functions/lms-sync/index.ts:304,
// 378 — the masters.functions cache has been silently empty since that
// code was written, so this hits the large majority of synced events,
// ~874 of them live as of 2026-12-24). The real occasion type is still
// recoverable per-event from event.lms_raw.fiscd_function_type through
// resolveEffectiveFunctionType() (src/lib/eventItems.js) — the same
// resolution FunctionPlanPrintView's own header already uses — so this
// screen groups/maps by THAT resolved type, not the raw events.type
// column, or "Function" would swallow most real occasion types into one
// bucket. A manually-created, non-LMS event with no lms_raw still falls
// back to its own events.type.
// A consumption model needs a small, fixed set of canonical occasion-type
// buckets (Reception/Sangeet-Cocktail/Corporate/etc.) to apply a
// per-bucket multiplier, so this maps every distinct resolved type
// actually seen on a live event to one of those buckets.
// Auto-saves per row, same pattern as ManpowerRulesConfig's saveCatCounter.
import React from "react";
import { C } from "../data/constants.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { fetchAllRows } from "../lib/db.js";
import { resolveEffectiveFunctionType } from "../lib/eventItems.js";

export var FUNCTION_TYPE_BUCKETS = [
  "Reception", "Sangeet / Cocktail", "Corporate", "Birthday",
  "Religious", "Mehndi / Haldi", "Other",
];

export function FunctionTypeBucketsConfig({ open, onClose, lang, embedded = false }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = React.useState(true);
  var [err, setErr] = React.useState("");
  var [rows, setRows] = React.useState([]); // [{raw_type, count, bucket}]
  var [savingKey, setSavingKey] = React.useState(null);
  var saveTokensRef = React.useRef({});

  React.useEffect(function () {
    if (!open) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      fetchAllRows(function () { return supabase.from("events").select("type, lms_raw"); }),
      supabase.from("function_type_buckets").select("*"),
    ]).then(function (res) {
      if (cancelled) return;
      var eventsRows = res[0] || [];
      var bucketsRes = res[1];
      if (bucketsRes.error) throw bucketsRes.error;
      var bucketMap = {};
      (bucketsRes.data || []).forEach(function (r) { bucketMap[r.raw_type] = r.bucket; });
      var counts = {};
      eventsRows.forEach(function (e) {
        var t = (resolveEffectiveFunctionType(e) || "").trim();
        if (!t) return;
        counts[t] = (counts[t] || 0) + 1;
      });
      // Union of every raw type seen on a live event AND every raw type
      // already mapped — a mapping for a now-rare/historical type isn't
      // silently dropped from view just because no recent event uses it.
      var allTypes = Object.keys(counts);
      Object.keys(bucketMap).forEach(function (t) { if (allTypes.indexOf(t) === -1) allTypes.push(t); });
      allTypes.sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0); });
      setRows(allTypes.map(function (t) { return { raw_type: t, count: counts[t] || 0, bucket: bucketMap[t] || "" }; }));
      setLoading(false);
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[FunctionTypeBucketsConfig] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open]);

  async function saveBucket(rawType, bucket) {
    var myToken = (saveTokensRef.current[rawType] || 0) + 1;
    saveTokensRef.current[rawType] = myToken;
    setSavingKey(rawType);
    var prevRows = rows;
    setRows(function (rs) { return rs.map(function (r) { return r.raw_type === rawType ? Object.assign({}, r, { bucket: bucket }) : r; }); });
    try {
      var res = await supabase.from("function_type_buckets").upsert({
        raw_type: rawType, bucket: bucket || null, updated_at: new Date().toISOString(),
      }, { onConflict: "raw_type" });
      if (res.error) throw res.error;
    } catch (e) {
      if (saveTokensRef.current[rawType] !== myToken) return;
      setRows(prevRows);
      alert(PT("Save failed: ") + e.message);
    }
    if (saveTokensRef.current[rawType] === myToken) setSavingKey(null);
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
            <div style={{ fontSize: 17, fontWeight: 600, color: C.text, fontFamily: "var(--font-display)" }}>🎫 {PT("Function Type Mapping")}</div>
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{PT("Every distinct resolved occasion type seen on a booked event (from LMS's raw function code, not the events.type column, which often just says \"Function\"), mapped to a fixed bucket a consumption model can apply a multiplier to.")}</div>
          </div>
          {!embedded && <button onClick={onClose} style={{ padding: "8px 14px", borderRadius: 8, background: C.darkCard, border: "1px solid " + C.border, color: C.muted, fontSize: 12, cursor: "pointer", flexShrink: 0 }}>{PT("Close")}</button>}
        </div>

        <div style={{ padding: "18px 24px", maxHeight: embedded ? "none" : "72vh", overflowY: embedded ? "visible" : "auto" }}>
          {loading && <div style={{ fontSize: 12, color: C.muted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: C.red, background: C.redBg, border: "1px solid " + C.redBorder, borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}

          {!loading && !err && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 70px 200px", gap: 8, padding: "0 10px 4px", fontSize: 10, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .4 }}>
                <div>{PT("Occasion type (resolved)")}</div>
                <div>{PT("Events")}</div>
                <div>{PT("Bucket")}</div>
              </div>
              {rows.map(function (row) {
                return (
                  <div key={row.raw_type} style={{ display: "grid", gridTemplateColumns: "1fr 70px 200px", gap: 8, alignItems: "center", padding: "8px 10px", borderRadius: 8, border: "1px solid " + C.border, background: C.surface }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.raw_type}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>{row.count}</div>
                    <select value={row.bucket} disabled={savingKey === row.raw_type}
                      onChange={function (e) { saveBucket(row.raw_type, e.target.value); }}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid " + C.border, fontSize: 11, color: C.text, background: C.bg }}>
                      <option value="">{PT("— Unmapped —")}</option>
                      {FUNCTION_TYPE_BUCKETS.map(function (b) { return <option key={b} value={b}>{PT(b)}</option>; })}
                    </select>
                  </div>
                );
              })}
              {rows.length === 0 && <div style={{ fontSize: 11, color: C.faint, fontStyle: "italic" }}>{PT("No function types found yet.")}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
