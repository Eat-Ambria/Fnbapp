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
import React from "react";
import { createPortal } from "react-dom";
import { K } from "../utils/theme.js";
import { T } from "../data/translations.js";
import { MENU_CATEGORIES } from "../lib/serviceMenuCategories.js";
import { useMenuSectionCategoryData } from "../utils/useMenuSectionCategoryData.js";

export function MenuSectionChecklistModal({ open, onClose, event, onPrint, lang }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var { loading, err, byCategory, reminders } = useMenuSectionCategoryData(open ? event : null);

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
          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            {onPrint && <button onClick={onPrint} style={{ border: "none", background: K.accent, color: "#fff", borderRadius: K.rPill, padding: "7px 16px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>🖨 {PT("Print")}</button>}
            <button onClick={onClose} style={{ border: "1px solid " + K.lineSoft, background: "transparent", color: K.textMuted, borderRadius: K.rPill, padding: "7px 16px", fontSize: 12.5, cursor: "pointer" }}>{PT("Close")}</button>
          </div>
        </div>

        <div style={{ padding: "18px 22px", maxHeight: "70vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
          {loading && <div style={{ fontSize: 12, color: K.textMuted, fontStyle: "italic" }}>{PT("Loading…")}</div>}
          {!loading && err && <div style={{ fontSize: 12, color: "#B42318", background: "#FEF3F2", border: "1px solid #FDA29B", borderRadius: 8, padding: "10px 12px" }}>{PT("Could not load: ")}{err}</div>}
          {!loading && !err && MENU_CATEGORIES.map(function (cat) {
            var groups = byCategory[cat.key] || [];
            var rem = reminders[cat.key] || [];
            return (
              // flexShrink:0 — the parent column (below) is flex +
              // overflow:auto with a fixed maxHeight, so without this a
              // flex child defaults to shrinking to fit; combined with this
              // card's own overflow:hidden, that silently clipped content
              // (including the "Keep in mind" reminders block, which sits
              // below "On the menu" inside the same card) at every width,
              // not just narrow ones.
              <div key={cat.key} style={{ border: "1px solid " + K.accentBorder, borderRadius: K.rLg, background: K.accentSoft + "40", overflow: "hidden", flexShrink: 0 }}>
                <div style={{ padding: "8px 14px", background: K.surface, borderBottom: "1px solid " + K.lineSoft, fontFamily: K.fontBody, fontSize: 12.5, fontWeight: 700, color: K.text }}>
                  {PT(cat.label)}
                </div>
                <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: K.textFaint, textTransform: "uppercase", letterSpacing: .4, marginBottom: 4 }}>{PT("On the menu")}</div>
                    {groups.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: K.textFaint, fontStyle: "italic" }}>{PT("Nothing on this function's menu for this section.")}</div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {groups.map(function (g) {
                          return (
                            <div key={g.sectionId}>
                              <div style={{ fontSize: 10, fontWeight: 700, color: K.textMuted, textTransform: "uppercase", letterSpacing: .3, marginBottom: 2 }}>{PT(g.label)}</div>
                              <div style={{ fontSize: 12, color: K.text, lineHeight: 1.6 }}>{g.dishes.join(" · ")}</div>
                            </div>
                          );
                        })}
                      </div>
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
