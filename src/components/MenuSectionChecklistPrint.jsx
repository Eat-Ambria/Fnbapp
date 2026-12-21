// Ambria FnB — printable "Menu by Section" sheet: one of the 6 fixed
// buckets (src/lib/serviceMenuCategories.js) per page, each page showing
// that function's actual menu items in the bucket plus its standing
// reminders — the print counterpart of MenuSectionChecklistModal.jsx's
// on-screen view, sharing its data/compute via
// useMenuSectionCategoryData.js rather than re-fetching separately.
// Overlay + @page CSS modeled directly on ManpowerPlanPrint.jsx.
import React from "react";
import { createPortal } from "react-dom";
import { T } from "../data/translations.js";
import { MENU_CATEGORIES } from "../lib/serviceMenuCategories.js";
import { useMenuSectionCategoryData } from "../utils/useMenuSectionCategoryData.js";

export function MenuSectionChecklistPrint({ event, onClose, lang }) {
  var PT = function (s) { return T(s, lang || "en"); };
  var { loading, err, byCategory, reminders } = useMenuSectionCategoryData(event);

  if (!event) return null;

  return createPortal(
    <div className="mscp-print-root" style={{ position: "fixed", inset: 0, zIndex: 200, background: "#fff", overflowY: "auto" }}>
      <style>{"@page { size: A4 portrait; margin: 14mm; } @media print { body * { visibility: hidden !important; } .mscp-print-root, .mscp-print-root * { visibility: visible !important; } .mscp-print-root { position: absolute !important; inset: auto !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; } .mscp-no-print { display: none !important; } .mscp-page + .mscp-page { page-break-before: always; } }"}</style>
      <div className="mscp-no-print" style={{ position: "sticky", top: 0, zIndex: 1, background: "#FAF9F4", borderBottom: "1px solid #E8E3D6", padding: "12px 20px", display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end" }}>
        <div style={{ marginRight: "auto", fontSize: 12, color: "#374867", fontWeight: 600 }}>{PT("Menu by Section")} — {event.guest || event.name}</div>
        <button onClick={onClose} style={{ padding: "8px 16px", borderRadius: 8, background: "#FFFFFF", border: "1px solid #E8E3D6", color: "#374867", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{PT("Close")}</button>
        <button onClick={function () { window.print(); }} disabled={loading || !!err}
          style={{ padding: "8px 16px", borderRadius: 8, background: (loading || err) ? "#C9BEDD" : "#8A70C8", border: "none", color: "#fff", fontSize: 11, fontWeight: 700, cursor: (loading || err) ? "not-allowed" : "pointer" }}>
          🖨 {PT("Print")}
        </button>
      </div>

      {loading && <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#555", fontStyle: "italic" }}>{PT("Loading…")}</div>}
      {!loading && err && <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#B42318" }}>{PT("Could not load: ")}{err}</div>}

      {/* A category with nothing on the menu AND no standing reminders has
          nothing to print — skip its page entirely rather than hand over a
          page that's just the two "Nothing..."/"No reminders..." fallback
          lines. A category with reminders but no menu items still prints
          (it's not blank, just menu-less), same the other way round. */}
      {!loading && !err && (function () {
        var printable = MENU_CATEGORIES.filter(function (cat) {
          return (byCategory[cat.key] || []).length > 0 || (reminders[cat.key] || []).length > 0;
        });
        if (printable.length === 0) {
          return <div className="mscp-no-print" style={{ padding: 24, fontSize: 13, color: "#777", fontStyle: "italic" }}>{PT("Nothing to print yet — no menu items or reminders for any section.")}</div>;
        }
        return printable.map(function (cat) {
          var groups = byCategory[cat.key] || [];
          var rem = reminders[cat.key] || [];
          return (
          <div key={cat.key} className="mscp-page" style={{ padding: "16px 20px 24px", color: "#000", fontFamily: "Georgia, 'Times New Roman', serif", minHeight: "70vh" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", borderBottom: "2px solid #000", paddingBottom: 8, marginBottom: 16 }}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{PT(cat.label)}</div>
              <div style={{ textAlign: "right", fontSize: 11.5, color: "#444" }}>
                <div style={{ fontWeight: 700 }}>{event.guest || event.name}</div>
                <div>{event.venue}{event.time ? " · " + event.time : ""}{event.pax ? " · " + event.pax + " " + PT("pax") : ""}</div>
              </div>
            </div>

            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 6 }}>{PT("On the menu")}</div>
              {groups.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic" }}>{PT("Nothing on this function's menu for this section.")}</div>
              ) : (
                <div style={{ columnCount: 2, columnGap: 24, WebkitColumnCount: 2, WebkitColumnGap: 24 }}>
                  {groups.map(function (g) {
                    return (
                      <div key={g.sectionId} style={{ breakInside: "avoid", WebkitColumnBreakInside: "avoid", marginBottom: 12 }}>
                        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: .4, color: "#333", borderBottom: "1px solid #999", paddingBottom: 2, marginBottom: 4 }}>{PT(g.label)}</div>
                        <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, lineHeight: 1.5 }}>
                          {g.dishes.map(function (d) { return <li key={d}>{d}</li>; })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: .5, color: "#555", marginBottom: 6 }}>{PT("Keep in mind")}</div>
              {rem.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "#777", fontStyle: "italic" }}>{PT("No reminders set for this section yet.")}</div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13.5, lineHeight: 1.8 }}>
                  {rem.map(function (r, i) { return <li key={i}>{"☐"} {r}</li>; })}
                </ul>
              )}
            </div>
          </div>
          );
        });
      })()}
    </div>,
    document.body
  );
}
