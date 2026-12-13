// Ambria FnB — Service Manpower Plan's "Menu by Section" view (read-only).
//
// Opened per function from DeptView.jsx's Service Manpower detail panel.
// Groups the function's actual built menu (its event_items dish names —
// the same reliable "is this dish selected" source Day Sheet uses, NOT
// event_item_placements, which has a known coverage gap) into the 6 fixed
// operational buckets src/lib/serviceMenuCategories.js defines, alongside
// each bucket's admin-maintained list of standing reminders
// (service_menu_category_checklist) — reference-only, no per-function
// tick-off state (the user explicitly asked for reminders, not a per-dish
// checklist: "its for things that are to be kept in mind for each
// section"). The section→category mapping itself
// (service_menu_category_map) is maintained in MenuSectionCategoryConfig.jsx
// (Access Manager ▸ Masters).
import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { K } from "../utils/theme.js";
import { T } from "../data/translations.js";
import { supabase } from "../lib/supabase.js";
import { MENU_CATEGORIES, computeMenuByCategory } from "../lib/serviceMenuCategories.js";

export function MenuSectionChecklistModal({ open, onClose, event, lang }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var [loading, setLoading] = useState(true);
  var [err, setErr] = useState("");
  var [byCategory, setByCategory] = useState({});
  var [reminders, setReminders] = useState({});

  useEffect(function () {
    if (!open || !event || !event.id) return;
    var cancelled = false;
    setLoading(true);
    setErr("");
    Promise.all([
      supabase.from("event_items").select("dish_name").eq("event_id", event.id),
      supabase.from("dish_catalogue_sections").select("id, parent_section_id"),
      supabase.from("service_menu_category_map").select("section_id, category_key"),
      supabase.from("service_menu_category_checklist").select("category_key, label, sort_order").order("sort_order"),
    ]).then(function (res) {
      if (cancelled) return;
      var firstError = res.map(function (r) { return r && r.error; }).filter(Boolean)[0];
      if (firstError) throw firstError;
      var dishNames = (res[0].data || []).map(function (r) { return r.dish_name; }).filter(Boolean);
      var sectionsById = {};
      (res[1].data || []).forEach(function (s) { sectionsById[s.id] = s; });
      var categoryMapBySection = {};
      (res[2].data || []).forEach(function (r) { categoryMapBySection[r.section_id] = r.category_key; });

      var uniqueDishNames = Array.from(new Set(dishNames));
      return supabase.from("dish_section_links").select("dish_name, section_id").in("dish_name", uniqueDishNames.length ? uniqueDishNames : ['']).then(function (linkRes) {
        if (cancelled) return;
        if (linkRes.error) throw linkRes.error;
        var dishSectionsMap = {};
        (linkRes.data || []).forEach(function (r) {
          if (!r.dish_name || !r.section_id) return;
          (dishSectionsMap[r.dish_name] = dishSectionsMap[r.dish_name] || []).push({ section_id: r.section_id });
        });
        setByCategory(computeMenuByCategory(uniqueDishNames, dishSectionsMap, sectionsById, categoryMapBySection));
        var rem = {};
        MENU_CATEGORIES.forEach(function (c) { rem[c.key] = []; });
        (res[3].data || []).forEach(function (r) { if (rem[r.category_key]) rem[r.category_key].push(r.label); });
        setReminders(rem);
        setLoading(false);
      });
    }).catch(function (e) {
      if (cancelled) return;
      console.error("[MenuSectionChecklistModal] failed to load", e);
      setErr((e && e.message) || String(e));
      setLoading(false);
    });
    return function () { cancelled = true; };
  }, [open, event && event.id]);

  if (!open) return null;

  return createPortal(
    <div onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(20,20,20,.45)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" }}>
      <div onClick={function (e) { e.stopPropagation(); }}
        style={{ background: K.surface, borderRadius: K.rLg, width: "100%", maxWidth: 640, boxShadow: "0 20px 60px rgba(0,0,0,.3)" }}>
        <div style={{ padding: "18px 22px", borderBottom: "1px solid " + K.lineSoft, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontFamily: K.fontDisplay, fontSize: 17, fontWeight: 700, color: K.text }}>{PT("Menu by Section")}</div>
            <div style={{ fontSize: 11.5, color: K.textMuted, marginTop: 2 }}>{event && (event.guest || event.name)}{event && event.venue ? " · " + event.venue : ""}</div>
          </div>
          <button onClick={onClose} style={{ border: "1px solid " + K.lineSoft, background: "transparent", color: K.textMuted, borderRadius: K.rPill, padding: "7px 16px", fontSize: 12.5, cursor: "pointer" }}>{PT("Close")}</button>
        </div>

        <div style={{ padding: "18px 22px", maxHeight: "70vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
          {loading && <div style={{ fontSize: 12, color: K.textMuted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: "#B42318", background: "#FEF3F2", border: "1px solid #FDA29B", borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}
          {!loading && !err && MENU_CATEGORIES.map(function (cat) {
            var dishes = byCategory[cat.key] || [];
            var rem = reminders[cat.key] || [];
            return (
              <div key={cat.key} style={{ border: "1px solid " + K.accentBorder, borderRadius: K.rLg, background: K.accentSoft + "40", overflow: "hidden" }}>
                <div style={{ padding: "8px 14px", background: K.surface, borderBottom: "1px solid " + K.lineSoft, fontFamily: K.fontBody, fontSize: 12.5, fontWeight: 700, color: K.text }}>
                  {PT(cat.label)}
                </div>
                <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: K.textFaint, textTransform: "uppercase", letterSpacing: .4, marginBottom: 4 }}>{PT("On the menu")}</div>
                    {dishes.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: K.textFaint, fontStyle: "italic" }}>{PT("Nothing on this function's menu for this section.")}</div>
                    ) : (
                      <div style={{ fontSize: 12, color: K.text, lineHeight: 1.6 }}>{dishes.join(" · ")}</div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: K.textFaint, textTransform: "uppercase", letterSpacing: .4, marginBottom: 4 }}>{PT("Keep in mind")}</div>
                    {rem.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: K.textFaint, fontStyle: "italic" }}>{PT("No reminders set for this section yet.")}</div>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: K.textMuted, lineHeight: 1.6 }}>
                        {rem.map(function (r, i) { return <li key={i}>{r}</li>; })}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
